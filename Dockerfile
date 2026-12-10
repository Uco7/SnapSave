# ---- Build the React frontend ----
FROM node:20-slim AS client
WORKDIR /app/client
COPY client/package*.json ./
RUN npm install
COPY client/ ./
RUN npm run build

# ---- Runtime: Node + ffmpeg + yt-dlp ----
FROM node:20-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 curl ca-certificates \
 && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
 && chmod a+rx /usr/local/bin/yt-dlp \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app/server
COPY server/package*.json ./
RUN npm install --omit=dev
COPY server/ ./
COPY --from=client /app/client/dist /app/client/dist

ENV NODE_ENV=production PORT=5000 MAX_FILESIZE=500M MAX_JOBS=3
EXPOSE 5000
# yt-dlp breaks often as sites change, so update it on every start
CMD ["sh", "-c", "yt-dlp -U || true; node index.js"]
