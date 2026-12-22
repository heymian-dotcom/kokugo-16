# Google 的 Docker Hub 鏡像：Cloud Build 共用出口，直接向 Docker Hub 拉取有機會撞到匿名限額
FROM mirror.gcr.io/library/node:24-slim
# ffmpeg 用來把朗讀轉成 mp3；另外要有根憑證才可以連到 Google 和 OpenAI
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY main.mjs ./
COPY lib ./lib
USER node
EXPOSE 8080
# 直接執行 node，SIGTERM 才會送到程式
CMD ["node", "main.mjs"]
