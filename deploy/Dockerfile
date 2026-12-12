# 海斗帮手官网镜像：多阶段构建
#   builder  编译 Astro 静态站（site/ → site/dist，页面会 import shared/data/catalog.json）
#   runtime  零依赖 Node 服务（server/server.mjs）：托管 dist + 只读 API + Bug 反馈上传
#
# 构建（上下文必须是仓库根目录）：
#   docker build -f deploy/Dockerfile -t aramhex-web:latest .
# 国内机器加镜像源：--build-arg NPM_REGISTRY=https://registry.npmmirror.com
#
# 不写 `# syntax=docker/dockerfile:1`：BuildKit 会去拉 docker/dockerfile 前端镜像，
# NAS 上配置的镜像源 docker.fnnas.com 对它返回 401。下面的指令都是普通 Dockerfile 语法。

ARG NODE_IMAGE=node:24-alpine

# ---------------------------------------------------------------- builder
FROM ${NODE_IMAGE} AS builder

ARG NPM_REGISTRY=https://registry.npmjs.org
WORKDIR /build/site

# 先只拷依赖清单，node_modules 这一层可以一直命中缓存
COPY site/package.json site/package-lock.json ./
RUN npm ci --no-audit --no-fund --registry="${NPM_REGISTRY}"

# 再拷源码与共享数据（.dockerignore 已排除 node_modules / dist / .astro）
COPY site/ ./
COPY shared/data/ /build/shared/data/
COPY shared/contracts/ /build/shared/contracts/
RUN npm run build

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime

LABEL org.opencontainers.image.title="aramhex-web" \
      org.opencontainers.image.description="好哥们布隆官网 + 只读数据 API" \
      org.opencontainers.image.source="https://github.com/WUYUPENGG/bulong-web"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    LOG_LEVEL=info \
    SITE_DIR=/app/site/dist \
    DATA_FILE=/app/shared/data/catalog.json \
    BUG_REPORTS_DIR=/app/data/bug-reports \
    RELEASES_DIR=/app/data/releases

WORKDIR /app

COPY --from=builder --chown=node:node /build/site/dist ./site/dist
COPY --chown=node:node server/server.mjs server/package.json ./server/
COPY --chown=node:node shared/data/catalog.json ./shared/data/catalog.json

# Bug 反馈与截图落盘目录、安装包目录：镜像里先建好并交给 node 用户，
# 这样 compose 的命名卷首次创建时会继承这份属主，容器以非 root 也能写
RUN mkdir -p /app/data/bug-reports /app/data/releases && chown -R node:node /app/data

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/server.mjs"]
