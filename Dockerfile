# syntax=docker/dockerfile:1
# ---------- 构建阶段 ----------
# 说明：构建阶段需要联网拉取固定版本的开源脚本/卡牌数据库（scripts/fetch-vendor.sh）与 npm 依赖。
# 若处于需要代理的网络环境，可通过 `docker compose build --build-arg HTTPS_PROXY=http://proxy:3128` 传入 proxy。
FROM node:24-bookworm-slim AS build
WORKDIR /app

# fetch-vendor.sh 需要 curl / tar / git / ca-certificates
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git tar gzip python3 python3-pil \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# 1) 拉取并固定上游数据（CardScripts / BabelCDB / LFLists / mycard 文本 / 引擎参考源码）
# 2) 生成紧凑二进制卡牌数据、脚本包与禁限卡表
# 3) 下载并压缩卡图（第三方社区图源，简体中文卡面 → WebP）；如无使用授权可删除该行，站点将使用占位卡面
# 4) 构建静态站点（含 Service Worker）
RUN bash scripts/fetch-vendor.sh \
    && node scripts/build-data.mjs \
    && python3 scripts/fetch-card-images.py --concurrency 32 \
    && npm run build

# ---------- 运行阶段 ----------
FROM nginx:1.27-alpine AS runtime
LABEL org.opencontainers.image.title="card-training-simulator" \
      org.opencontainers.image.description="移动端竖屏卡组展开训练模拟器（OCGCore WASM）" \
      org.opencontainers.image.licenses="MIT / AGPL-3.0 (third-party)"
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/manifest.webmanifest || exit 1
