import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
app.set("trust proxy", 1); // real client IPs behind Render/Caddy/Nginx, so rate limits work per visitor

const PORT = process.env.PORT || 5000;
const MAX_FILESIZE = process.env.MAX_FILESIZE || "500M";
const MAX_JOBS = Number(process.env.MAX_JOBS || 3);
const JOB_TIMEOUT = 10 * 60 * 1000;

// ---------- Tools: set up automatically ----------
const HERE = fileURLToPath(new URL(".", import.meta.url));
const BIN_DIR = join(HERE, "bin");
const assetName = () => {
  if (process.platform === "win32") return "yt-dlp.exe";
  if (process.platform === "darwin") return "yt-dlp_macos";
  return process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
};
const LOCAL_YTDLP = join(BIN_DIR, assetName());

let YTDLP = null;
let FFMPEG_LOCATION = null;
let HAS_FFMPEG = false;
let setupError = "";
let activeJobs = 0;

const probe = (cmd, args) =>
  new Promise((resolve) => execFile(cmd, args, { timeout: 120_000 }, (err, out) => resolve(err ? null : String(out).trim())));

async function setupTools() {
  // ffmpeg: env var -> ffmpeg-static package -> system ffmpeg
  let packaged = null;
  try {
    packaged = (await import("ffmpeg-static")).default;
  } catch {}
  const candidate = process.env.FFMPEG_PATH || packaged;
  if (candidate && existsSync(candidate)) {
    FFMPEG_LOCATION = candidate;
    HAS_FFMPEG = true;
  } else if (await probe("ffmpeg", ["-version"])) {
    HAS_FFMPEG = true;
  }
  console.log(`ffmpeg: ${HAS_FFMPEG ? "ready" : "not found (HD merging and MP3 disabled; run: npm install ffmpeg-static)"}`);

  // yt-dlp: env var -> already installed on the system -> downloaded copy in ./bin
  if (process.env.YTDLP_PATH) {
    YTDLP = process.env.YTDLP_PATH;
  } else if (await probe("yt-dlp", ["--version"])) {
    YTDLP = "yt-dlp";
  } else {
    if (!existsSync(LOCAL_YTDLP)) {
      console.log("Downloading yt-dlp (first start only)...");
      await mkdir(BIN_DIR, { recursive: true });
      const res = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName()}`, { redirect: "follow" });
      if (!res.ok) throw new Error(`download failed (HTTP ${res.status})`);
      const tmp = `${LOCAL_YTDLP}.tmp`;
      await writeFile(tmp, Buffer.from(await res.arrayBuffer()));
      await chmod(tmp, 0o755);
      await rename(tmp, LOCAL_YTDLP);
    } else {
      probe(LOCAL_YTDLP, ["-U"]); // update in the background on start
    }
    YTDLP = LOCAL_YTDLP;
    // sites change often, so refresh yt-dlp every 12 hours when nothing is downloading
    setInterval(() => {
      if (activeJobs === 0) probe(LOCAL_YTDLP, ["-U"]);
    }, 12 * 60 * 60 * 1000).unref();
  }
  console.log(`yt-dlp: ${YTDLP}`);
}

const toolsReady = setupTools().catch((e) => {
  setupError = e.message;
  console.error("Tool setup failed:", e.message);
});

async function toolsOk(res) {
  await toolsReady;
  if (YTDLP) return true;
  res.status(503).json({ error: `yt-dlp could not be set up${setupError ? ` (${setupError})` : ""}. Check the server's internet connection and restart it.` });
  return false;
}

// Optional: ffmpeg location, plus a proxy and/or cookies file (helps when sites block datacenter IPs)
const base = () => [
  ...(FFMPEG_LOCATION ? ["--ffmpeg-location", FFMPEG_LOCATION] : []),
  ...(process.env.YTDLP_PROXY ? ["--proxy", process.env.YTDLP_PROXY] : []),
  ...(process.env.YTDLP_COOKIES ? ["--cookies", process.env.YTDLP_COOKIES] : []),
];

app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use("/api", rateLimit({ windowMs: 60_000, max: 30 }));

const isHttpUrl = (s) => {
  try {
    return ["http:", "https:"].includes(new URL(s).protocol);
  } catch {
    return false;
  }
};
const sizeOf = (f) => f?.filesize || f?.filesize_approx || null;
const hasVideo = (f) => f.vcodec && f.vcodec !== "none" && f.height;

function setDownloadHeaders(res, name, ext) {
  const safeName = String(name || "video").replace(/[^\w\s.\-]/g, "").trim().slice(0, 80) || "video";
  const safeExt = /^[a-z0-9]{2,5}$/i.test(String(ext)) ? ext : "mp4";
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${safeName}.${safeExt}`)}`);
  res.setHeader("Content-Type", "application/octet-stream");
}

// ---------- Video details + available formats ----------
app.post("/api/info", async (req, res) => {
  const { url } = req.body || {};
  if (!isHttpUrl(url)) return res.status(400).json({ error: "Enter a valid link starting with http or https." });
  if (!(await toolsOk(res))) return;

  execFile(
    YTDLP,
    [...base(), "-J", "--no-playlist", "--no-warnings", "--", url],
    { maxBuffer: 50 * 1024 * 1024, timeout: 60_000 },
    (err, stdout) => {
      if (err) {
        return res.status(422).json({
          error: "Could not read this link. It may be private, removed, or not supported.",
        });
      }
      try {
        const d = JSON.parse(stdout);
        const all = d.formats || [];
        const progressive = all.filter((f) => hasVideo(f) && f.acodec !== "none");
        const audioBest = all
          .filter((f) => f.vcodec === "none" && f.acodec !== "none")
          .sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];
        const formats = [];

        const bestProgressive = (h) =>
          progressive.filter((f) => f.height === h).sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];

        if (HAS_FFMPEG) {
          const heights = [...new Set(all.filter(hasVideo).map((f) => f.height))].sort((a, b) => b - a);
          for (const h of heights) {
            const prog = bestProgressive(h);
            if (prog) {
              formats.push({ id: prog.format_id, mode: "stream", type: "video", label: `${h}p`, ext: prog.ext, size: sizeOf(prog) });
            } else {
              const vSizes = all.filter((f) => hasVideo(f) && f.height === h).map(sizeOf).filter(Boolean);
              const v = vSizes.length ? Math.max(...vSizes) : null;
              const a = sizeOf(audioBest);
              formats.push({ id: `h${h}`, mode: "merge", type: "video", label: `${h}p`, height: h, ext: "mp4", size: v && a ? v + a : null });
            }
          }
        } else {
          const seen = new Set();
          for (const f of progressive) {
            const key = `${f.height}-${f.ext}`;
            if (seen.has(key)) continue;
            seen.add(key);
            formats.push({ id: f.format_id, mode: "stream", type: "video", label: `${f.height}p`, ext: f.ext, size: sizeOf(f) });
          }
          formats.sort((a, b) => parseInt(b.label) - parseInt(a.label));
        }

        if (audioBest) formats.push({ id: audioBest.format_id, mode: "stream", type: "audio", label: audioBest.abr ? String(Math.round(audioBest.abr)) : "Audio", ext: audioBest.ext, size: sizeOf(audioBest) });
        if (HAS_FFMPEG) formats.push({ id: "mp3", mode: "mp3", type: "audio", label: "320", ext: "mp3", size: null });
        if (!formats.length) formats.push({ id: "best", mode: "stream", type: "video", label: "Best available", ext: d.ext || "mp4", size: null });

        res.json({
          title: d.title || "video",
          thumbnail: d.thumbnail || null,
          duration: d.duration || null,
          uploader: d.uploader || d.channel || null,
          source: d.extractor_key || "Web",
          formats,
        });
      } catch {
        res.status(500).json({ error: "Unexpected response while reading this link." });
      }
    }
  );
});

// ---------- Download ----------
app.get("/api/download", async (req, res) => {
  const { url, format = "best", mode = "stream", height, name, ext = "mp4" } = req.query;
  if (!isHttpUrl(url)) return res.status(400).send("Bad request");
  if (!(await toolsOk(res))) return;
  const target = String(url);

  // Direct stream (single file that already has audio + video, or audio-only)
  if (mode === "stream") {
    if (!/^[\w.+\-]+$/.test(String(format))) return res.status(400).send("Bad request");
    setDownloadHeaders(res, name, ext);
    const p = spawn(YTDLP, [...base(), "-f", String(format), "--no-playlist", "--no-warnings", "--max-filesize", MAX_FILESIZE, "-o", "-", "--", target]);
    p.stdout.pipe(res);
    p.on("error", () => res.destroy());
    res.on("close", () => p.kill("SIGKILL"));
    return;
  }

  // Prepared download (HD merge or MP3): needs ffmpeg and a temp file
  if (!HAS_FFMPEG) return res.status(501).send("ffmpeg is not available on the server.");
  if (activeJobs >= MAX_JOBS) return res.status(503).send("Server is busy. Try again shortly.");

  let args;
  if (mode === "mp3") {
    args = ["-x", "--audio-format", "mp3", "--audio-quality", "320K"];
  } else if (mode === "merge") {
    const h = parseInt(height, 10);
    if (!(h >= 144 && h <= 4320)) return res.status(400).send("Bad request");
    args = [
      "-f",
      `bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/bv*[height<=${h}]+ba/b[height<=${h}]`,
      "--merge-output-format",
      "mp4",
    ];
  } else {
    return res.status(400).send("Bad request");
  }

  activeJobs++;
  const dir = await mkdtemp(join(tmpdir(), "snapsave-"));
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    activeJobs--;
    rm(dir, { recursive: true, force: true }).catch(() => {});
  };

  const p = spawn(YTDLP, [...base(), ...args, "--no-playlist", "--no-warnings", "--max-filesize", MAX_FILESIZE, "-o", join(dir, "out.%(ext)s"), "--", target]);
  const timer = setTimeout(() => p.kill("SIGKILL"), JOB_TIMEOUT);
  res.on("close", () => {
    if (!res.writableFinished) p.kill("SIGKILL");
    cleanup();
  });

  p.on("error", () => {
    clearTimeout(timer);
    cleanup();
    if (!res.headersSent) res.status(500).send("Could not start yt-dlp.");
  });

  p.on("close", async (code) => {
    clearTimeout(timer);
    try {
      const files = await readdir(dir);
      const file = files.find((f) => f.startsWith("out.") && !f.endsWith(".part") && !f.endsWith(".ytdl"));
      if (code !== 0 || !file || res.destroyed) {
        if (!res.headersSent && !res.destroyed) res.status(422).send("Could not prepare this download.");
        return cleanup();
      }
      const path = join(dir, file);
      const { size } = await stat(path);
      setDownloadHeaders(res, name, file.split(".").pop());
      res.setHeader("Content-Length", size);
      const rs = createReadStream(path);
      rs.on("error", () => res.destroy());
      rs.pipe(res);
    } catch {
      if (!res.headersSent && !res.destroyed) res.status(500).send("Download failed.");
      cleanup();
    }
  });
});

// ---------- Serve the built frontend (used by Docker / production) ----------
const dist = fileURLToPath(new URL("../client/dist", import.meta.url));
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => (req.path.startsWith("/api") ? next() : res.sendFile(join(dist, "index.html"))));
}

app.listen(PORT, () => console.log(`SnapSave running on port ${PORT}`));