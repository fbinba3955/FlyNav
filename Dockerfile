# 在目标架构编译原生模块，运行层复用同一套 Node 和 musl。
FROM node:22-alpine AS builder
WORKDIR /app

RUN apk add --no-cache python3 make g++

ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY package.json package-lock.json ./
# 直接使用镜像自带的 Node 头文件，避免下载预编译包和头文件。
RUN --mount=type=cache,target=/root/.npm \
    npm_config_nodedir=/usr/local npm_config_build_from_source=true \
    npm ci --registry="${NPM_REGISTRY}" --replace-registry-host=always --no-audit --no-fund

RUN npm prune --omit=dev --ignore-scripts --offline --no-audit --no-fund

# esbuild 在构建机原生架构运行，避免在 QEMU 中执行 Go 二进制文件。
FROM --platform=$BUILDPLATFORM node:22-alpine AS assets
WORKDIR /app
ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --registry="${NPM_REGISTRY}" --replace-registry-host=always --ignore-scripts --no-audit --no-fund
COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run build

# 运行层仅保留生产依赖和构建产物。
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data

COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=assets /app/dist ./dist
COPY seed ./seed

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/ping || exit 1

CMD ["node", "dist/server/server/src/index.js"]
