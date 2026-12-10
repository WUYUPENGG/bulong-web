# 官网 Docker 部署（NAS 打包 + 公网机器转发）

## 整体流程

```text
GitHub  WUYUPENGG/bulong-web（主仓）
   │  ① scripts/sync_gitlab.sh：Mac 上把 main + 标签推到 NAS GitLab
   ▼
NAS GitLab  wuyupeng/aramhex-web（192.168.31.159:9980，内网镜像仓）
   │  ② Jenkins 作业 aramhex-web：GitLab webhook 推送触发（SCM 轮询兜底）
   ▼
NAS Docker  多阶段构建 aramhex-web:<BUILD_NUMBER>（node:24-alpine 编译 Astro → 运行时只带 dist + server.mjs）
   │  ③ docker compose up -d：web（官网 + /api/* + /download/*）+ frpc（内网穿透）
   ▼
NAS 容器  web:8080  ◀── frpc 主动出站 ──▶  公网 VPS 36.151.145.241  frps（7000，token + TLS）
                                              │  ④ 隧道出口 127.0.0.1:18080（iptables 只放行回环）
                                              ▼
                                          VPS Caddy（443，Let's Encrypt 自动续期）
                                              ▼
                                          https://www.haidouhub.cn   官网 + /api/* + /download/*
```

安装包不在这条链路里构建：桌面端的 Windows 包由它自己的 GitHub Actions 打好，
Mac 上用 `scripts/publish_release.sh` 拉到本地、校验后放进 NAS 容器的 `releases` 命名卷，
官网通过 `/download/<文件>` 直链发给用户（见第 5 节）。

为什么这么绕：

- **NAS 没有公网 IP**，所以由 NAS 上的 frpc 主动出站连 VPS 建隧道，VPS 只做入口。
- **NAS 到 github.com 极慢**（桌面端仓库实测 17KB/s），所以源码先进局域网 GitLab，Jenkins 从 GitLab 拉是秒级。GitHub 仍是主仓。
- **公网只暴露 80/443**：frp 隧道出口只允许 VPS 本机访问；NAS 上的 GitLab / Jenkins / 1Panel 都不经这条隧道出去。

## 文件

| 文件 | 跑在哪 | 作用 |
| --- | --- | --- |
| `deploy/Dockerfile` | NAS / 本机 | 官网镜像，多阶段构建（构建上下文是仓库根目录，`.dockerignore` 控制范围） |
| `deploy/frpc.Dockerfile` | NAS / 本机 | frpc 镜像，把 `frpc.toml` 烤进去，不依赖宿主机 bind mount |
| `deploy/docker-compose.yml` | NAS / 本机 | `web` 服务；`frpc` 服务放在 `tunnel` profile 里 |
| `deploy/.env.example` | NAS / 本机 | 环境变量模板；NAS 上实际用的那份在 Jenkins 家目录（见第 2 节） |
| `deploy/scripts/compose.sh` | NAS / 本机 | 统一的 compose 入口，用不用 `--env-file` 都走它 |
| `deploy/scripts/deploy.sh` | NAS / 本机 | 一键构建 + 启动 + 健康检查 |
| `deploy/scripts/healthcheck.sh` | NAS / 本机 | 容器内自检 `/api/health` |
| `deploy/frpc.toml` | NAS | frpc 配置，值用 `{{ .Envs.XXX }}` 从环境变量读 |
| `deploy/caddy/aramhex.caddyfile` | 公网 VPS | Caddy 站点块：80 跳转 + 443 反代到 `127.0.0.1:18080` |
| `Jenkinsfile` | NAS Jenkins | 拉源码 → 构建 → 滚动更新 → 健康检查 → 失败回滚 |
| `scripts/sync_gitlab.sh` | Mac | 把 main + 标签推到 NAS GitLab |
| `scripts/publish_release.sh` | Mac | 桌面端安装包下载 + 校验 + 放进 NAS 的 `releases` 卷，官网直链下载 |

## 1. 本机验证（Mac，arm64）

```bash
deploy/scripts/deploy.sh
# → http://127.0.0.1:18080/            官网
# → http://127.0.0.1:18080/api/health  数据接口
deploy/scripts/compose.sh down
```

没有密钥文件时 `COMPOSE_PROFILES` 为空，只有 `web` 会起，镜像在本机直接构建。

## 2. NAS（fnOS，x86_64）

NAS 上 Docker 28.5 + Compose v2.40，Jenkins 容器以 root 挂载了 `/var/run/docker.sock`，所以能在 Jenkins 里直接构建。

两件 NAS 上和本机不一样的事：

- **基础镜像走国内镜像站**。NAS 的 Docker 拉 `registry-1.docker.io` 超时（配的 `docker.fnnas.com` 只对 fnOS 自家镜像有效），所以环境变量里 `NODE_IMAGE=docker.m.daocloud.io/library/node:24-alpine`、`FRPC_BASE=docker.m.daocloud.io/snowdreamtech/frpc:0.64.0-alpine`。只是加前缀，tag 不变。
- **密钥文件放 Jenkins 家目录**：Git 插件每次构建前会 `git clean -fdx`，放工作区里的 `deploy/.env` 活不过一次构建。实际路径是 Jenkins 容器内的 `/var/jenkins_home/aramhex-web.env`（宿主机 `/vol2/@appdata/1Panel/1panel/apps/jenkins/jenkins/data/aramhex-web.env`，权限 600）。

Jenkins 容器里只有 docker CLI，没有 compose / buildx 插件。宿主机上的两个插件已经拷到 `/var/jenkins_home/.docker/cli-plugins/`，Jenkinsfile 里用 `DOCKER_CONFIG=/var/jenkins_home/.docker` 指过去。容器被重建导致插件丢了，就重新拷：

```bash
docker exec jenkins mkdir -p /var/jenkins_home/.docker/cli-plugins
docker cp /usr/libexec/docker/cli-plugins/docker-compose jenkins:/var/jenkins_home/.docker/cli-plugins/
docker cp /usr/libexec/docker/cli-plugins/docker-buildx jenkins:/var/jenkins_home/.docker/cli-plugins/
```

```bash
# ① GitLab 仓库 wuyupeng/aramhex-web（已建，public，与 aramhex 镜像仓一致）

# ② Mac 上推源码；首次推送会提示输入凭据：用户名 oauth2，密码填 GitLab 个人访问令牌
scripts/sync_gitlab.sh

# ③ Jenkins 作业 aramhex-web（已建）：Pipeline script from SCM → Git
#    仓库 http://192.168.31.159:9980/wuyupeng/aramhex-web.git，凭据 gitlab-http-creds
#    分支 main，脚本路径 Jenkinsfile
#    触发：GitLab webhook（主）→ http://192.168.31.159:8080/project/aramhex-web，推送即构建；
#          SCM 轮询 H/5 * * * * 兜底（第一次成功构建之后才会真正比对远端）
#    流程：构建 → 滚动部署 → 健康检查，失败回滚到上一个镜像 tag

# ④ 不等 Jenkins，手动跑一次（等价于 Jenkinsfile 里的三个 stage）
export ENV_FILE=/vol2/@appdata/1Panel/1panel/apps/jenkins/jenkins/data/aramhex-web.env
deploy/scripts/deploy.sh
```

GitLab webhook 的密钥存在两处，两边必须一致：GitLab 项目 `wuyupeng/aramhex-web` 的 Webhook 设置里，和 Jenkins 作业配置的 `GitLabPushTrigger.secretToken` 里（`jobs/aramhex-web/config.xml`）。改了要重启 Jenkins 才生效。

密钥文件内容（`deploy/.env.example` 的生产版）：

```dotenv
NPM_REGISTRY=https://registry.npmmirror.com          # NAS 到 npmjs 慢（0.4s vs 4.2s）
NODE_IMAGE=docker.m.daocloud.io/library/node:24-alpine
FRPC_BASE=docker.m.daocloud.io/snowdreamtech/frpc:0.64.0-alpine
BIND_ADDR=192.168.31.159                             # 调试端口只绑局域网 IP
HOST_PORT=18080
COMPOSE_PROFILES=tunnel                              # 带上 frpc
FRP_SERVER_ADDR=36.151.145.241
FRP_SERVER_PORT=7000
FRP_REMOTE_PORT=18080
FRP_TOKEN=<与 VPS 上 frps 的 token 一致>
```

公网流量走 `frpc → web:8080`（Docker 内网），宿主机 `18080` 只用于内网调试；不需要内网调试时把 `BIND_ADDR` 改成 `127.0.0.1`。

## 3. 公网 VPS（36.151.145.241）

这台机器上**已有** frps 和 Caddy，官网只是加一个隧道出口和一个站点块，不动现有服务。

- frps：Docker 容器 `frps-svr`（`snowdreamtech/frps:0.64.0`，host 网络），配置 `/home/frp_0.61.2_linux_amd64/frps.toml`（`bindPort = 7000`、token 鉴权）。NAS 侧 frpc 用同一个 token、同一个版本号。
- Caddy：v2.11.9，systemd 管理，配置 `/etc/caddy/Caddyfile`。

```bash
# ① 隧道出口只允许本机访问（frps 没设 proxyBindAddr，出口会绑在 0.0.0.0:18080）
iptables -I INPUT 1 -p tcp --dport 18080 ! -i lo -j DROP
#    开机自动恢复：systemd 单元 /etc/systemd/system/aramhex-frp-firewall.service（已 enable）

# ② Caddy：备份后追加 deploy/caddy/aramhex.caddyfile 的内容
cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%Y%m%d-%H%M%S)-before-aramhex
cat >> /etc/caddy/Caddyfile <<'EOF'
http://www.haidouhub.cn {
	redir https://{host}{uri} permanent
}

www.haidouhub.cn {
	encode zstd gzip
	header Strict-Transport-Security "max-age=31536000; includeSubDomains"

	reverse_proxy 127.0.0.1:18080 {
		header_up X-Forwarded-For {remote_host}
		header_up X-Real-IP {remote_host}
	}
}
EOF
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
# 证书由 Caddy 自动申请和续期（Let's Encrypt），不需要 certbot
```

验证顺序（从里往外）：

```bash
# NAS
docker logs aramhex-frpc                    # 看到 "login to server success" / "start proxy success"
# VPS
curl -s http://127.0.0.1:18080/api/health   # 隧道通
curl -sI https://www.haidouhub.cn/          # 公网通
```

## 4. 日常更新

```bash
git push origin main          # GitHub 主仓
scripts/sync_gitlab.sh       # 推到 NAS GitLab，webhook 立刻触发 Jenkins 打包 + 滚动更新
```

只改 `shared/data/catalog.json` 也走同一条链路（页面在构建期 import 它；服务端的热加载只对挂载进来的数据文件生效，镜像里是烤死的）。健康检查失败时 Jenkinsfile 会回滚到上一个镜像 tag。

## 5. 安装包直链下载（不走 GitHub）

官网的下载按钮指向同域的 `/download/AramHex-Portable-<版本>.zip`，文件由 NAS 上的 `web` 容器
从 `releases` 命名卷读出来发出去，用户下载时不需要连 GitHub。

```text
用户浏览器 ──HTTPS──▶ VPS Caddy ──▶ frp 隧道 ──▶ NAS 容器 web:8080 ──▶ /app/data/releases/<文件>
```

发新包（Mac 上跑，一条命令）：

```bash
scripts/publish_release.sh                 # 自动取 ../aramhex 最新的 test.* 标签
scripts/publish_release.sh test.34         # 指定标签
scripts/publish_release.sh test.34 --prune # 发布后清掉卷里的旧版本安装包
```

脚本做的事：

1. 从 GitHub Release 下载 `AramHex-Portable-<版本>.zip` 和 `SHA256SUMS.txt`（16 个连接分段下，
   GitHub 到国内单连接只有 ~50KB/s）；断点续传，中途失败直接重跑同一条命令即可。
2. 按 `SHA256SUMS.txt` 校验，不一致就删掉重下。
3. 生成 `releases.json`（版本、标签、大小、SHA-256），scp 到 NAS，`docker cp` 进
   `aramhex-web:/app/data/releases/`，再 `chown node:node`。
4. 校验内网 `/api/releases` 与 `/download/<文件>` 的响应头（`PUBLIC_URL=https://www.haidouhub.cn`
   时再验一次公网）。

发新包**不需要重新构建镜像**，但官网页面上的版本号是构建期写进去的（来自
`shared/data/catalog.json`）：页面加载后会向 `/api/releases` 取服务器上实际放着的包，版本号、
大小、SHA-256 和下载按钮会跟着服务器更新。只有想改页面文案时才需要重新走一遍第 4 节的流程
（先 `python3 scripts/sync_from_aramhex.py --source ../aramhex` 刷新 catalog）。

服务端行为（`server/server.mjs`）：

- 只允许 `.zip` / `.exe` / `.txt`，文件名白名单正则，防目录穿越；`releases.json` 不对外。
- 支持 `HEAD`、`Range` 断点续传（单段）、`ETag` / `If-None-Match`、`If-Range`。
- 单 IP 同时下载连接数上限 `DOWNLOAD_MAX_PER_IP`（默认 4），超了回 429。
- 单连接限速 `DOWNLOAD_RATE_KBPS`（KB/s，默认 0 不限速）。NAS 上行带宽紧张时在密钥文件里设，
  例如 `DOWNLOAD_RATE_KBPS=8192`（约 8 MB/s，一个 130 MB 的包 16 秒下完）。
- 服务器上还没有安装包时 `/download/<文件>` 回 404，页面会自动把主按钮换成 GitHub 备用地址。

速度上限取决于 NAS 的上行带宽：家宽 50Mbps 上行约 6 MB/s，一个 130 MB 的包要 20 秒左右。

## 6. 排查

| 现象 | 查哪里 |
| --- | --- |
| 官网 502 / 521 | VPS `curl http://127.0.0.1:18080/api/health`；不通就 `docker logs frps-svr` 和 NAS `docker logs aramhex-frpc` |
| frpc 一直重连 | `token mismatch` → 两边 token 不一致；`connect to server error` → VPS 7000 端口没放行 |
| 页面 404 / 503 | `docker logs aramhex-web`；503 说明镜像里没有 `site/dist`（构建失败） |
| 限流误伤 / 绕过 | Caddy 必须**覆盖**写 `X-Forwarded-For`（`header_up X-Forwarded-For {remote_host}`）；`TRUST_CF` 只在 Cloudflare 后面才设 1 |
| 上传截图 413 | 服务端 10 MB 上限；Caddy 默认不限请求体 |
| 公网能直连 18080 | `iptables -C INPUT -p tcp --dport 18080 ! -i lo -j DROP`，不在就补上并 `systemctl start aramhex-frp-firewall` |
| 下载按钮变成「前往 GitHub 下载」 | 页面取 `/api/releases` 发现卷里没有 zip：跑一次 `scripts/publish_release.sh`，或看 `docker logs aramhex-web` 里 `/api/releases` 的状态 |
| 下载 404 | 文件名和 `releases.json` 对不上：`docker exec aramhex-web ls -l /app/data/releases` 看实际文件名，页面用的是 catalog 里的 `meta.download.file` |
| 下载很慢 | 走的是 NAS 上行带宽，不是 VPS 带宽：`curl -o /dev/null -w '%{speed_download}' http://192.168.31.159:18080/download/<文件>` 在内网测一下 |
| 下载中途断 | 浏览器支持断点续传（服务端支持 Range）；重新点一次下载即可 |

## 7. 安全边界

- 容器以非 root（`node`，uid 1000）运行，只写 `/app/data/bug-reports`（命名卷）。
- 安装包在 `releases` 命名卷里，容器只读不写；发包靠 `docker cp`（宿主机 root 权限），不需要给容器额外权限。
- frp：token 鉴权 + `transport.tls.enable`；隧道出口 18080 在 VPS 上用 iptables 只放行回环。
- 限流按真实客户端 IP：Caddy 覆盖 `X-Forwarded-For`，服务端只在 `TRUST_CF=1` 时认 `cf-connecting-ip`（否则伪造该头即可绕过限流）。
- 截图上传：10 MB 上限、文件头魔数校验、每 IP 10 分钟 10 次。
- frp token 只存在于 NAS 的 Jenkins 家目录和 VPS 的 frps 配置里，仓库里只有 `deploy/.env.example`；`deploy/.env*` 已被 `.dockerignore` 挡在构建上下文之外。

### 这台 VPS 上与本次部署无关、但值得收紧的地方

都是现有配置，**不要在不了解依赖的情况下直接改**：

- frps 的 token 是固定字符串且偏弱，dashboard（7500）对公网开放；改 token 要同步改所有 frpc 客户端（fnos / webdev / ssh / vault / dify-docker 等）。
- frps 没设 `allowPorts` 和 `proxyBindAddr`，现有隧道出口（5666、5005、25808、18507）都直接对公网开放，相当于绕过 Caddy 直连后端。
- `:8443` 那个 basic_auth 站点反代到 25808，是直接对公网的。
