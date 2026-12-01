# 海斗帮手 · 官网与小程序独立仓库 (`aramhex-web`)

本仓库独立承载 **海斗帮手（AramHex）** 的苹果官网风 Astro 静态站点（`site/`）与只读查询型微信小程序（`miniprogram/`），与 PySide6 桌面端仓库（`../aramhex`）完全解耦，仅共享只读数据协议与内容模型。

## 目录结构

```text
aramhex-web/
├── .github/workflows/pages.yml   # GitHub Pages 自动构建与发布（含小程序逻辑校验）
├── shared/data/                  # 官网与小程序共享的只读数据快照（catalog.json / catalog.js）
├── scripts/
│   ├── sync_from_aramhex.py      # 从 ../aramhex 同步最新 16.23 统计、官方资料与出装知识库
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
```

## 双推远端配置（GitHub + NAS GitLab）

本仓库已按 `aramhex` 同款规则配置 `origin` 双推：

```bash
git remote set-url --add --push origin https://github.com/WUYUPENGG/aramhex-web.git
git remote set-url --add --push origin http://oauth2@192.168.31.159:9980/wuyupeng/aramhex-web.git
git push -u origin main
```

> 首次推送前，需先在 GitHub（`WUYUPENGG/aramhex-web`）与 NAS GitLab（`wuyupeng/aramhex-web`）各自建立空仓库（并开启 GitHub Pages → Source: GitHub Actions）。

## 合规与数据边界

- **纯截屏、不碰客户端**：不连接 LCU、不访问 2999 端口、不读游戏内存、不注入、不模拟键鼠。
- **零账号零广告**：第一期全只读，不引入登录、不默认上传用户或队友数据、不加广告与商用功能；实机展示图已对玩家 ID / 聊天栏做隐私脱敏。
- **统计数据署名**：海克斯大乱斗统计数据（github.com/czgreat/aramhex-data），CC BY-NC 4.0。
- **游戏美术声明**：CC BY-NC 4.0 不覆盖英雄头像、装备图标等游戏美术资源，其版权归 Riot Games / 腾讯所有。
