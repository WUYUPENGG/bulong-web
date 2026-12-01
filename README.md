# 海斗帮手 · 官网与小程序独立仓库 (`aramhex-web`)

本仓库独立承载 **海斗帮手（AramHex）** 的官网第一期（Astro 静态站点）与只读查询型小程序第一期（原生微信小程序骨架 + 本地交互预览），与 PySide6 桌面端仓库（`../aramhex`）完全解耦，仅共享只读数据协议与内容模型。

## 目录结构

```text
aramhex-web/
├── shared/data/              # 官网与小程序共享的只读数据快照（catalog.json / catalog.js）
├── scripts/
│   └── sync_from_aramhex.py  # 从 ../aramhex 同步最新 16.23 统计、官方资料与出装知识库
├── site/                     # 官网第一期（Astro 静态站工程 + 独立预览页 site/public/index.html）
│   ├── astro.config.mjs
│   ├── package.json
│   ├── public/assets/brand-icon.png
│   └── src/pages/index.astro
├── miniprogram/              # 微信小程序第一期只读骨架（可直接导入微信开发者工具）
│   ├── app.json / app.js / app.wxss
│   ├── utils/catalog.js
│   └── pages/{heroes,items,augments,guide}/
├── preview/                  # 零依赖本地可视化预览（支持直接浏览器打开或静态服务预览）
│   ├── index.html            # 双端预览入口（桌面官网 + 手机小程序并排切换）
│   ├── site.html             # 官网完整预览页
│   └── miniprogram.html      # 小程序 390×844 交互式手机壳预览
└── docs/
    └── DESIGN_CONTRACT.md    # 规划契约、数据协议与合规红线清单
```

## 快速同步数据与本地预览

```bash
# 1. 从桌面端仓库同步最新只读快照（patch / 英雄胜率 / 核心出装 / 海克斯 / 出装知识库）
python3 scripts/sync_from_aramhex.py --source ../aramhex

# 2. 启动本地静态服务预览（官网 + 小程序）
python3 -m http.server 8765
# 浏览器打开：
# - 双端总览：http://127.0.0.1:8765/preview/index.html
# - 官网预览：http://127.0.0.1:8765/preview/site.html
# - 小程序预览：http://127.0.0.1:8765/preview/miniprogram.html
```

## 合规与数据边界

- **纯截屏、不碰客户端**：不连接 LCU、不访问 2999 端口、不读游戏内存、不注入、不模拟键鼠。
- **零账号零广告**：第一期全只读，不引入登录、不默认上传用户或队友数据、不加广告与商用功能。
- **统计数据署名**：海克斯大乱斗统计数据（github.com/czgreat/aramhex-data），CC BY-NC 4.0。
- **游戏美术声明**：CC BY-NC 4.0 不覆盖英雄头像、装备图标等游戏美术资源，其版权归 Riot Games / 腾讯所有；公开页面默认使用纯排版数据徽章与项目自绘品牌图标。
