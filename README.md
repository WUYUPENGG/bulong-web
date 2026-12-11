# 海斗帮手 · 官网与小程序独立仓库 (`aramhex-web`)

本仓库独立承载 **好哥们布隆（AramHex）** 的苹果官网风 Astro 静态站点（`site/`）与只读查询型微信小程序（`miniprogram/`），与 PySide6 桌面端仓库（`../aramhex`）完全解耦，仅共享只读数据协议与内容模型。

## 目录结构

```text
aramhex-web/
├── shared/data/                  # 官网与小程序共享的只读数据快照（catalog.json / catalog.js）
├── scripts/
│   ├── sync_from_aramhex.py      # 从 ../aramhex 同步最新 16.23 统计、官方资料与出装知识库（版本号取 test.* 标签）
│   ├── publish_release.sh        # 桌面端安装包下载 + 校验 + 放进 NAS 的 releases 卷，官网直链下载
│   ├── make_brand_icons.py       # 从一张方形原图生成 favicon / apple-touch-icon / 各尺寸品牌图标
│   └── verify_miniprogram.mjs    # 离线自动化校验小程序 JSON / WXML 与 4 个页面交互逻辑
├── site/                         # 苹果官网风 Astro 静态站（GSAP ScrollTrigger + Lenis + 4K 实机图）
│   ├── astro.config.mjs
│   ├── package.json
│   ├── public/assets/            # 自绘布隆图标 + 隐私脱敏后的 4K 实机 WebP 截屏
│   ├── public/vendor/            # 离线内置 gsap / ScrollTrigger / lenis
│   └── src/{components,layouts,pages,styles}/
├── miniprogram/                  # 微信小程序第一期完整只读工程（可直接导入微信开发者工具）
│   ├── project.config.json / app.json / app.js / app.wxss
│   ├── utils/{catalog.js, format.js}
│   └── pages/{heroes,items,augments,guide}/
├── preview/                      # 零依赖本地可视化预览（与 site/dist 保持同步）
│   ├── index.html                # 双端并排总览（苹果风官网 + 小程序手机视口）
│   ├── site.html                 # 官网完整预览页
│   └── miniprogram.html          # 小程序 390×844 交互式预览
└── docs/
    └── DESIGN_CONTRACT.md        # 规划契约、数据协议与合规红线清单
```

## 常用命令

```bash
# 1. 从桌面端仓库同步最新只读快照（patch / 英雄胜率 / 核心出装 / 海克斯 / 出装知识库）
python3 scripts/sync_from_aramhex.py --source ../aramhex

# 2. 构建 Astro 静态官网
cd site && npm install && npm run build

# 3. 离线校验微信小程序 4 个页面
node scripts/verify_miniprogram.mjs

# 4. 启动本地静态预览（双端并排）
python3 -m http.server 8765
# 浏览器打开：
# - 双端总览：http://127.0.0.1:8765/preview/index.html
# - 官网预览：http://127.0.0.1:8765/preview/site.html
# - 小程序预览：http://127.0.0.1:8765/preview/miniprogram.html

# 5. 发布桌面端安装包到 NAS（官网 /download 直链，不走 GitHub）
scripts/publish_release.sh            # 自动取 ../aramhex 最新的 test.* 标签
scripts/publish_release.sh test.34 --fetch-only   # 只下载 + 校验到本地
```

`preview/` 是旧的本地预览页，不会跟着 `site/` 一起更新；看最新效果用 `cd site && npm run dev`。

## Bug 反馈接口

Bug 反馈页（`site/src/pages/bug-report.astro`）由 `server/server.mjs` 同源提供三个 POST 接口，无需额外后端：

| 接口 | 用途 | 限制 |
| --- | --- | --- |
| `POST /api/v1/uploads/screenshot` | 游戏内截图上传，落盘到 `BUG_REPORTS_DIR/<repo>/screenshots/` | PNG / JPG / WebP，≤ 10 MB，校验真实图片文件头 |
| `POST /api/v1/uploads/diagnostic` | 助手「设置 → 导出日志」生成的日志包上传，落盘到 `BUG_REPORTS_DIR/<repo>/diagnostics/` | `.zip`（`application/zip`、`application/x-zip-compressed`），≤ 50 MB，只校验 `PK\x03\x04` / `PK\x05\x06` 文件头，不解压 |
| `POST /api/v1/bug-reports` | 提交工单，落盘到 `BUG_REPORTS_DIR/<repo>/tickets/<ticket_id>.json` | JSON 请求体 ≤ 512 KB |

- 两个上传接口都用 `X-Filename`、`X-Target-Repo`、`X-Target-Branch`、`X-Target-Path` 头描述文件去向；日志包归档目录固定为 `bug-reports/diagnostics/`，文件名形如 `diag_<时间戳>_<sha256 前 8 位>_<清洗后的原文件名>`。
- 上传成功返回 201 JSON（`asset_id` / `repo_path` / `local_path` / `size_bytes` / `sha256` 等）；日志包额外带 `kind: "diagnostic"`。
- 页面表单里的「助手日志包（选填，强烈建议）」字段对应 `/api/v1/uploads/diagnostic`，提交工单时把接口返回的 JSON 原样放进 `diagnostics`，没选日志包则为 `null`。日志包在桌面端本机生成、不会自动上传，玩家自行决定是否附加。
- 服务端不解压日志包，也不新增依赖；Nginx 的 `client_max_body_size` 要放到 52m 左右才够日志包（50 MB）上传。

## 远端配置

`origin` 只指向 GitHub 仓库 `WUYUPENGG/bulong-web`，仓库只保存源码，不在 GitHub 上构建或发布：

```bash
git remote -v
# origin   https://github.com/WUYUPENGG/bulong-web.git (fetch / push)
# aramhex  https://github.com/WUYUPENGG/aramhex-web.git (fetch / push)   # 旧仓库，仅留作备用
# aramhex  http://oauth2@<NAS 地址>:9980/<用户名>/aramhex-web.git (push)
```

## 部署

### Docker（NAS 打包 + 公网机器转发，正式方案）

```bash
deploy/scripts/deploy.sh      # 构建 + 启动 + 健康检查，NAS 和本机通用
```

GitHub → NAS GitLab → NAS Jenkins 构建镜像 → NAS 容器 `web` + `frpc` → 公网 VPS `frps` + Caddy（443，https://www.haidouhub.cn）。
完整流程、环境变量和排查表见 [`deploy/README.md`](deploy/README.md)。

### 裸机（公网 Nginx 反向代理）

官网静态站和只读数据 API 由 `server/server.mjs` 一起提供，Nginx 负责 HTTPS 终止和转发：

```bash
# 1. 构建静态站（产物在 site/dist）
cd site && npm ci && npm run build && cd ..

# 2. 启动服务，只监听本机回环，Nginx 在前面
HOST=127.0.0.1 PORT=8080 node server/server.mjs
```

Nginx 侧要点：

- `proxy_pass http://127.0.0.1:8080;`
- 转发 `Host`、`X-Forwarded-For`、`X-Forwarded-Proto`（服务端按 `X-Forwarded-For` 做限流）
- `client_max_body_size 52m;`（截图上传 10 MB、助手日志包 50 MB）
- 上线后把 `miniprogram/config.js` 的 `trial` / `release` 填成公网 HTTPS 域名，并在小程序后台配置 request 合法域名

## 合规与数据边界

口径与桌面端 `test.34` 的实际行为对齐（依据：`../aramhex/lolhex/lcu_readonly.py`、`live_client.py`、`vision/window.py`、`PRIVACY.md`）。

- **不写客户端**：以画面识别为主（文字 OCR + 图标比对）；不读游戏进程内存、不注入、不模拟键鼠、不做任何 LCU 写操作。
- **两项可关的本机只读查询**：LCU 查自己和队友战绩（4 个 GET 接口）、2999 读局内面板（2 个公开接口），默认开启，可在设置里一键关闭。官网文案和 catalog 的 `compliance` 都按这个口径写。
- **无广告、无需注册登录**：默认带随机匿名编号访问官网（可关），排查问题时可上传脱敏日志；实机展示图已对玩家 ID / 聊天栏做隐私脱敏。
- **不做「不封号」承诺**：是否被处罚由游戏运营方决定，官网只写「不向游戏客户端写入任何数据」。
- **统计数据署名**：海克斯大乱斗统计数据（github.com/czgreat/aramhex-data），CC BY-NC 4.0，仅限非商用。
- **游戏美术声明**：CC BY-NC 4.0 不覆盖英雄头像、装备图标等游戏美术资源，其版权归 Riot Games / 腾讯所有。
