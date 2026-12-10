# SnapSave

React + Vite frontend, Node/Express backend powered by yt-dlp and ffmpeg.

## Run locally
1. Install yt-dlp and ffmpeg (both must work from the terminal: `yt-dlp --version`, `ffmpeg -version`).
2. Backend:  `cd server && npm install && npm start`   (http://localhost:5000)
3. Frontend: `cd client && npm install && npm run dev` (http://localhost:5173, proxies /api)

Without ffmpeg the app still works, but only offers the qualities that come as a single file and hides MP3.

## Run with Docker (frontend + backend + yt-dlp + ffmpeg in one container)
    docker build -t snapsave .
    docker run -p 5000:5000 snapsave
Open http://localhost:5000

## Public hosting checklist
- Use a VPS or paid container host (ffmpeg needs CPU/RAM; every download passes through your server's bandwidth).
- Put HTTPS in front (Caddy/Nginx/Render). `trust proxy` is already enabled so rate limits work per visitor.
- YouTube often blocks datacenter IPs. Options: set `YTDLP_PROXY` (e.g. a residential proxy URL) or `YTDLP_COOKIES` (path to a cookies.txt file; use a throwaway account).
- Env vars: MAX_FILESIZE (default 500M), MAX_JOBS (default 3 simultaneous HD/MP3 jobs), YTDLP_PROXY, YTDLP_COOKIES, YTDLP_PATH.
- yt-dlp is updated on every container start. If a site stops working, restart or redeploy.
- Only download content you own or have permission to save.
