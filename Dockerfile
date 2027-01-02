# 統一建置後端 API 與靜態網頁，直接由 Cloud Run（https://kokugo.cloud.run）提供完整網站
FROM mirror.gcr.io/library/node:24-slim
# ffmpeg 用來把朗讀轉成 mp3；另外要有根憑證才可以連到 Google 和 OpenAI
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production WEB_DIR=/app/web
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server/main.mjs ./
COPY server/lib ./lib
COPY index.html signin.html guide.html manifest.webmanifest NOTICE.md ./web/
COPY css ./web/css
COPY data ./web/data
COPY dict ./web/dict
COPY img ./web/img
COPY js ./web/js
COPY licenses ./web/licenses
USER node
EXPOSE 8080
# 直接執行 node，SIGTERM 才會送到程式
CMD ["node", "main.mjs"]
