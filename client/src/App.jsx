import { useEffect, useRef, useState } from "react";

const API = import.meta.env.VITE_API_URL || "";

// ---------- helpers ----------
const fmtDuration = (s) => {
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(sec).padStart(2, "0")}`;
};
const fmtSize = (b) => (b ? (b / 1048576 >= 1 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`) : "");

// Top 3 videos, then MP3, then everything else (shown under "Show more")
function orderFormats(formats) {
  const videos = formats.filter((f) => f.type === "video");
  const mp3 = formats.filter((f) => f.mode === "mp3");
  const otherAudio = formats.filter((f) => f.type === "audio" && f.mode !== "mp3");
  return [...videos.slice(0, 3), ...mp3, ...videos.slice(3), ...otherAudio];
}

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

function detectPlatform() {
  const ua = window.navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/android/i.test(ua)) return "android";
  return "desktop";
}

// ---------- content ----------
const SITES = ["YouTube", "TikTok", "Instagram", "Facebook", "X / Twitter", "Vimeo", "Reddit", "+1000 more"];

const STEPS = [
  { title: "Copy the link", text: "Open the video in its app or website, tap Share, then choose Copy link." },
  { title: "Paste it above", text: "Paste the link into the box at the top. The search starts by itself, or press Download." },
  { title: "Pick a format", text: "Choose a video quality, or MP3 for audio only. The file saves to your Downloads folder." },
];

const TIPS = [
  ["Bigger number, sharper video", "1080p looks better than 480p, but the file is larger. Pick a lower quality if you're on mobile data."],
  ["HD and MP3 take a moment", "These files are prepared first, so the download starts after a few seconds. Keep the page open."],
  ["Only public videos work", "Private, deleted or members-only videos can't be downloaded."],
  ["Link not working?", "Try again in a few minutes. Some sites block requests for a while."],
];

const PLATFORMS = [
  {
    id: "android",
    name: "Android",
    browser: "Chrome",
    steps: [
      "Open this site in Chrome.",
      "Tap Install app, or open the ⋮ menu and choose Install app.",
      "Open SnapSave from your home screen.",
    ],
    note: "Tip: after installing, share a video link from YouTube or TikTok and pick SnapSave to start straight away.",
  },
  {
    id: "ios",
    name: "iPhone & iPad",
    browser: "Safari",
    steps: [
      "Open this site in Safari.",
      "Tap the Share button at the bottom of the screen.",
      "Choose Add to Home Screen, then tap Add.",
    ],
    note: "On iPhone, paste the link inside the app to download.",
  },
  {
    id: "desktop",
    name: "Windows & Mac",
    browser: "Chrome or Edge",
    steps: [
      "Open this site in Chrome or Edge.",
      "Click the install icon at the right end of the address bar, or press Install app.",
      "SnapSave opens in its own window.",
    ],
    note: "You can pin it to your taskbar or dock.",
  },
];

const FAQ = [
  ["Is it free?", "Yes. There's nothing to pay and no account to create."],
  ["Which sites does it support?", "YouTube, TikTok, Instagram, Facebook, X, Vimeo, Reddit and over a thousand more. If a link isn't supported, you'll see a message."],
  ["Why don't I see HD for some videos?", "The list shows only the qualities that exist for that video. Not every video is available in 1080p or higher."],
  ["Why does HD or MP3 take longer?", "For these, the video and audio are combined or converted on our server first, then the download starts. Longer videos take longer."],
  ["Where do my downloads go?", "To your browser's usual download folder. On a phone, open the Files or Downloads app to find them."],
  ["Is downloading allowed?", "Only download content you own or have permission to save. You're responsible for following each platform's terms and copyright law."],
];

// Fade sections in as they scroll into view
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll(".reveal");
    if (!("IntersectionObserver" in window)) {
      els.forEach((e) => e.classList.add("in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            en.target.classList.add("in");
            io.unobserve(en.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

export default function App() {
  // downloader
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState(null);
  const [infoUrl, setInfoUrl] = useState("");
  const [showMore, setShowMore] = useState(false);
  const [preparing, setPreparing] = useState("");
  const resultRef = useRef(null);

  // layout + install
  const [menuOpen, setMenuOpen] = useState(false);
  const [installEvt, setInstallEvt] = useState(null);
  const [installed, setInstalled] = useState(false);
  const [standalone] = useState(() => isStandalone());
  const [platform] = useState(() => detectPlatform());
  const [showBanner, setShowBanner] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem("snapsave-banner") === "1";
    } catch {
      return false;
    }
  });

  useReveal();

  const fetchInfo = async (link) => {
    const target = link.trim();
    if (!target) return setError("Paste a video link first.");
    setLoading(true);
    setError("");
    setInfo(null);
    setShowMore(false);
    try {
      const res = await fetch(`${API}/api/info`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setInfo(data);
      setInfoUrl(target);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Scroll to the result when a video is found
  useEffect(() => {
    if (info) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [info]);

  // Install prompt (Chrome, Edge, Samsung Internet)
  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setInstallEvt(e);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvt(null);
      setShowBanner(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Slide the install banner in a few seconds after the browser says the app can be installed
  useEffect(() => {
    if (!installEvt || dismissed) return;
    const t = setTimeout(() => setShowBanner(true), 3000);
    return () => clearTimeout(t);
  }, [installEvt, dismissed]);

  // A link shared into the installed app (Android share menu) starts the search automatically
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const shared = [p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" ");
    const match = shared.match(/https?:\/\/[^\s]+/);
    if (match) {
      setUrl(match[0]);
      fetchInfo(match[0]);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const install = async () => {
    if (installEvt) {
      installEvt.prompt();
      await installEvt.userChoice;
      setInstallEvt(null);
      setShowBanner(false);
    } else {
      document.getElementById("install")?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const dismissBanner = () => {
    setDismissed(true);
    setShowBanner(false);
    try {
      localStorage.setItem("snapsave-banner", "1");
    } catch {}
  };

  const submit = (e) => {
    e.preventDefault();
    fetchInfo(url);
  };

  // Pasting a link starts the search straight away
  const onPaste = (e) => {
    const text = e.clipboardData.getData("text");
    if (/^https?:\/\//i.test(text.trim())) {
      e.preventDefault();
      setUrl(text.trim());
      fetchInfo(text);
    }
  };

  const clear = () => {
    setUrl("");
    setInfo(null);
    setError("");
  };

  const href = (f) => {
    const q = new URLSearchParams({ url: infoUrl, format: f.id, mode: f.mode, ext: f.ext, name: info.title });
    if (f.height) q.set("height", f.height);
    return `${API}/api/download?${q.toString()}`;
  };

  // Merged / MP3 files are prepared server-side, so show feedback after the click
  const onDownload = (f) => {
    if (f.mode === "stream") return;
    const key = `${f.mode}-${f.id}`;
    setPreparing(key);
    setTimeout(() => setPreparing((p) => (p === key ? "" : p)), 12000);
  };

  const rows = info ? orderFormats(info.formats) : [];
  const visible = showMore ? rows : rows.slice(0, 4);
  const canInstall = !installed && !standalone;
  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="page" id="top">
      {/* ---------- Header ---------- */}
      <header className="top">
        <div className="wrap top-in">
          <a className="logo" href="#top" onClick={closeMenu}>
            <span className="logo-mark" aria-hidden="true">↓</span>SnapSave
          </a>
          <button
            type="button"
            className={`burger${menuOpen ? " open" : ""}`}
            aria-label="Menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span /><span /><span />
          </button>
          <nav className={`nav${menuOpen ? " open" : ""}`} aria-label="Main">
            <a href="#download" onClick={closeMenu}>Download</a>
            <a href="#how" onClick={closeMenu}>How to use</a>
            <a href="#install" onClick={closeMenu}>Install app</a>
            <a href="#faq" onClick={closeMenu}>FAQ</a>
            {canInstall && (
              <button type="button" className="nav-cta" onClick={() => { closeMenu(); install(); }}>
                Get the app
              </button>
            )}
          </nav>
        </div>
      </header>

      <main>
        {/* ---------- Hero + downloader ---------- */}
        <section id="download" className="hero">
          <div className="wrap">
            <span className="pill">Free · No sign-up</span>
            <h1>Download videos from any link</h1>
            <p className="lead">Paste a link from YouTube, TikTok, Instagram and more, then pick the quality you want.</p>

            <form className="bar" onSubmit={submit}>
              <div className="field">
                <input
                  type="text"
                  inputMode="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onPaste={onPaste}
                  placeholder="Paste a video link here"
                  aria-label="Video link"
                />
                {url && (
                  <button type="button" className="clear" onClick={clear} aria-label="Clear">×</button>
                )}
              </div>
              <button type="submit" className="go" disabled={loading}>
                {loading ? "Please wait…" : "Download"}
              </button>
            </form>

            <ul className="chips" aria-label="Supported sites">
              {SITES.map((s) => <li key={s}>{s}</li>)}
            </ul>

            {error && <p className="msg error" role="alert">{error}</p>}
            {loading && <div className="msg loading"><span className="spinner" /> Reading link…</div>}
          </div>

          {info && (
            <div className="wrap">
              <section className="result" ref={resultRef}>
                <div className="left">
                  <div className="thumb">
                    {info.thumbnail ? <img src={info.thumbnail} alt="" referrerPolicy="no-referrer" /> : <div className="noimg" />}
                  </div>
                  <h2>{info.title}</h2>
                  {info.duration ? <p className="dur">{fmtDuration(info.duration)}</p> : null}
                </div>

                <div className="right">
                  <table>
                    <thead>
                      <tr><th>Format</th><th>Download</th></tr>
                    </thead>
                    <tbody>
                      {visible.map((f) => {
                        const key = `${f.mode}-${f.id}`;
                        const isAudio = f.type === "audio";
                        return (
                          <tr key={key}>
                            <td>
                              <div className="fmt">
                                <span className="ext">{f.ext.toUpperCase()}</span>
                                <span className="q">
                                  {f.label}
                                  {f.size ? <em>{f.mode === "merge" ? "~" : ""}{fmtSize(f.size)}</em> : null}
                                </span>
                              </div>
                            </td>
                            <td>
                              <a
                                className={`dl${preparing === key ? " busy" : ""}`}
                                href={href(f)}
                                download
                                onClick={() => onDownload(f)}
                              >
                                {preparing === key ? "Preparing file…" : isAudio ? "Download audio" : "Download video"}
                              </a>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {rows.length > 4 && (
                    <button type="button" className="more" onClick={() => setShowMore((v) => !v)}>
                      {showMore ? "Show less" : "Show more"}
                    </button>
                  )}
                </div>
              </section>
            </div>
          )}
        </section>

        {/* ---------- How to use ---------- */}
        <section id="how" className="section">
          <div className="wrap">
            <div className="section-head reveal">
              <span className="eyebrow">How to use</span>
              <h2>Three steps, about ten seconds</h2>
              <p>No account, no software. Everything happens on this page.</p>
            </div>

            <ol className="steps">
              {STEPS.map((s, i) => (
                <li key={s.title} className="step reveal" style={{ "--d": `${i * 90}ms` }}>
                  <span className="num">{i + 1}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>

            <div className="tips">
              {TIPS.map(([title, text], i) => (
                <div key={title} className="tip reveal" style={{ "--d": `${i * 70}ms` }}>
                  <span className="tick" aria-hidden="true">✓</span>
                  <div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Install ---------- */}
        <section id="install" className="section install-sec">
          <div className="wrap">
            <div className="section-head light reveal">
              <span className="eyebrow">Install the app</span>
              <h2>Put SnapSave on your home screen</h2>
              <p>It opens instantly, runs full screen and needs no app store. Installing takes about ten seconds.</p>
              {!canInstall ? (
                <p className="ok">✓ You're already using the installed app.</p>
              ) : installEvt ? (
                <button type="button" className="cta" onClick={install}>Install SnapSave</button>
              ) : (
                <p className="hint">Follow the steps for your device below.</p>
              )}
            </div>

            <div className="plats">
              {PLATFORMS.map((p, i) => (
                <article
                  key={p.id}
                  className={`plat reveal${platform === p.id ? " you" : ""}`}
                  style={{ "--d": `${i * 90}ms` }}
                >
                  <header>
                    <h3>{p.name}</h3>
                    {platform === p.id && <span className="badge">Your device</span>}
                  </header>
                  <p className="browser">Use {p.browser}</p>
                  <ol>
                    {p.steps.map((s) => <li key={s}>{s}</li>)}
                  </ol>
                  <p className="note">{p.note}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- FAQ ---------- */}
        <section id="faq" className="section">
          <div className="wrap narrow">
            <div className="section-head reveal">
              <span className="eyebrow">FAQ</span>
              <h2>Questions people ask</h2>
            </div>
            <div className="faq reveal">
              {FAQ.map(([q, a]) => (
                <details key={q}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* ---------- Footer ---------- */}
      <footer className="foot">
        <div className="wrap foot-in">
          <a className="logo" href="#top"><span className="logo-mark" aria-hidden="true">↓</span>SnapSave</a>
          <nav aria-label="Footer">
            <a href="#how">How to use</a>
            <a href="#install">Install app</a>
            <a href="#faq">FAQ</a>
          </nav>
          <p>
            Only download content you own or have permission to save. You are responsible for following each
            platform's terms and copyright law.
          </p>
        </div>
      </footer>

      {/* ---------- Install banner ---------- */}
      <div className={`banner${showBanner ? " show" : ""}`} role="dialog" aria-label="Install SnapSave" aria-hidden={!showBanner}>
        <span className="logo-mark" aria-hidden="true">↓</span>
        <div className="banner-text">
          <strong>Install SnapSave</strong>
          <span>Add it to your home screen</span>
        </div>
        <button type="button" className="banner-go" onClick={install} tabIndex={showBanner ? 0 : -1}>Install</button>
        <button type="button" className="banner-x" onClick={dismissBanner} aria-label="Dismiss" tabIndex={showBanner ? 0 : -1}>×</button>
      </div>
    </div>
  );
}