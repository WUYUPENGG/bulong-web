#!/usr/bin/env node
/**
 * 离线校验微信小程序工程结构、JSON、WXML 与 4 个页面逻辑（无需微信开发者工具）。
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "miniprogram");

// 1) 校验所有 JSON 文件可解析
const jsonFiles = [
  "project.config.json",
  "app.json",
  "sitemap.json",
  "pages/heroes/index.json",
  "pages/items/index.json",
  "pages/augments/index.json",
  "pages/guide/index.json"
];
for (const rel of jsonFiles) {
  JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
}
const appJson = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8"));

// 2) 校验每个注册页面均存在 .js / .wxml / .json 且基础标签闭合
for (const pg of appJson.pages) {
  for (const ext of [".js", ".wxml", ".json"]) {
    const fp = path.join(root, pg + ext);
    if (!fs.existsSync(fp)) throw new Error(`Missing page file: ${fp}`);
  }
  const wxml = fs.readFileSync(path.join(root, pg + ".wxml"), "utf8");
  const openViews = (wxml.match(/<view[\s>]/g) || []).length;
  const closeViews = (wxml.match(/<\/view>/g) || []).length;
  if (openViews !== closeViews) {
    throw new Error(`Unbalanced <view> tags in ${pg}.wxml: ${openViews} open vs ${closeViews} close`);
  }
}

// 3) 模拟微信小程序运行环境执行全部 4 个页面生命周期与交互方法
const instances = {};
let lastClipboard = null;
let lastToast = null;

globalThis.App = (cfg) => { if (typeof cfg.onLaunch === "function") cfg.onLaunch(); };
globalThis.wx = {
  setClipboardData({ data, success }) { lastClipboard = data; if (success) success(); },
  showToast(opts) { lastToast = opts; }
};
globalThis.Page = (cfg) => {
  const inst = {
    ...cfg,
    data: JSON.parse(JSON.stringify(cfg.data || {})),
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (typeof cb === "function") cb();
    }
  };
  instances[globalThis.__CURRENT_PAGE__] = inst;
};

require(path.join(root, "app.js"));
for (const pg of appJson.pages) {
  globalThis.__CURRENT_PAGE__ = pg;
  require(path.join(root, pg + ".js"));
  const inst = instances[pg];
  if (typeof inst.onLoad === "function") inst.onLoad();
}

// 校验 heroes 页：初始 60 行 + 定位筛选 + 搜英雄 + 打开/关闭抽屉
const heroes = instances["pages/heroes/index"];
if (heroes.data.heroes.length < 50) throw new Error("heroes initial list too short");
heroes.onRoleTap({ currentTarget: { dataset: { role: "mage" } } });
if (!heroes.data.heroes.length) throw new Error("mage filter returned empty");
heroes.onSearch({ detail: { value: "亚索" } });
heroes.onRoleTap({ currentTarget: { dataset: { role: "all" } } });
const yasuo = heroes.data.heroes[0];
if (!yasuo || yasuo.name !== "亚索") throw new Error("search 亚索 failed");
heroes.onHeroTap({ currentTarget: { dataset: { id: yasuo.id } } });
if (!heroes.data.drawerOpen || !heroes.data.selected || !heroes.data.selected.coreItems.length) {
  throw new Error("hero drawer failed to open with core items");
}
heroes.closeDrawer();
if (heroes.data.drawerOpen) throw new Error("hero drawer failed to close");

// 校验 items 页：6 个针对场景 + 合成配方 + 陷阱装
const items = instances["pages/items/index"];
if (items.data.scenarios.length < 6) throw new Error("expected >= 6 counter scenarios");
if (items.data.recipes.length < 50) throw new Error("expected >= 50 recipes");
if (items.data.traps.length < 2) throw new Error("expected >= 2 trap items");
items.onModeTap({ currentTarget: { dataset: { mode: "traps" } } });
if (items.data.mode !== "traps") throw new Error("mode switch failed");

// 校验 augments 页：棱彩筛选 + 搜索
const augs = instances["pages/augments/index"];
augs.onRarTap({ currentTarget: { dataset: { rar: "prismatic" } } });
if (!augs.data.augments.length) throw new Error("prismatic filter returned empty");
augs.onSearch({ detail: { value: "珠光" } });
if (!augs.data.augments.some(a => a.name.includes("珠光"))) throw new Error("search 珠光 failed");

// 校验 guide 页：复制链接与 CC BY-NC 4.0 署名
const guide = instances["pages/guide/index"];
if (!String(guide.data.meta.data_attribution || "").includes("CC BY-NC 4.0")) {
  throw new Error("missing CC BY-NC 4.0 attribution");
}
guide.copyDownload();
if (!lastToast) {
  throw new Error("copyDownload did not show toast");
}
// 复制的是官网安装包直链（apiBase + /download/<文件>），不是 GitHub Release 页
const expectedDownload = `${guide.data.meta.download.url}`;
if (!String(lastClipboard || "").endsWith(expectedDownload) || !/\/download\/(?:AramHex|BraumBro)-Portable-[\w.-]+\.zip$/.test(String(lastClipboard))) {
  throw new Error(`copyDownload clipboard is not the direct download link: ${lastClipboard}`);
}
if (!/\/releases\/tag\/test\.\d+$/.test(String(guide.data.meta.release_url || ""))) {
  throw new Error(`release_url is not a test.N release: ${guide.data.meta.release_url}`);
}

console.log(
  `PASS: 小程序 4 页面全部校验通过（英雄=${heroes.data.heroes.length} 场景=${items.data.scenarios.length} 配方=${items.data.recipes.length} 陷阱=${items.data.traps.length} 海克斯=${augs.data.augments.length}）`
);
