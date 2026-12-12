#!/usr/bin/env node
/**
 * 好哥们布隆官网服务（零依赖）
 *
 * - 托管 Astro 官网静态产物（site/dist）
 * - 提供只读数据 API（/api/*），数据源为 shared/data/catalog.json，文件变更后自动热加载
 * - 提供安装包直链下载（/api/releases 清单 + /download/<文件>，文件放在挂载进来的 releases 目录）
 * - Bug reports with screenshots (10 MB), optional ZIP archives (50 MB) and tickets
 * - 支持 ETag / 304、gzip、CORS，适合放在 frpc / Nginx 反向代理之后
 *
 * 环境变量：
 *   HOST       监听地址，默认 127.0.0.1（真机联调用 0.0.0.0）
 *   PORT       监听端口，默认 8080
 *   SITE_DIR   静态站点目录，默认 ../site/dist
 *   DATA_FILE  数据文件，默认 ../shared/data/catalog.json
 *   RELEASES_DIR  安装包目录，默认 ../server/releases（生产是挂载的命名卷 /app/data/releases）
 *   DOWNLOAD_RATE_KBPS  单连接限速（KB/s），默认 0 不限速；NAS 上行带宽紧张时设成 8192 之类
 *   DOWNLOAD_MAX_PER_IP  单 IP 同时下载连接数上限，默认 4
 *   LOG_LEVEL  info | silent，默认 info
 *   TRUST_CF   设为 1 时才信任 cf-connecting-ip（仅在 Cloudflare 后面开启），默认只认 X-Forwarded-For
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { Transform } from "node:stream";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const SERVER_VERSION = "0.1.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json",
  ".zip": "application/zip"
};
const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".txt", ".xml", ".svg"]);

/* ------------------------------------------------------------------ */
/* 数据仓库：加载 catalog.json，计算 ETag，监听文件变更热加载             */
/* ------------------------------------------------------------------ */

class CatalogStore {
  constructor(file, log) {
    this.file = file;
    this.log = log;
    this.data = null;
    this.etag = "";
    this.loadedAt = null;
    this.cache = new Map(); // 派生响应缓存（随数据版本失效）
    this.reload();
    fs.watchFile(this.file, { interval: 2000 }, (cur, prev) => {
      if (cur.mtimeMs !== prev.mtimeMs) this.reload();
    });
  }

  reload() {
    try {
      const raw = fs.readFileSync(this.file);
      const data = JSON.parse(raw.toString("utf8"));
      for (const key of ["meta", "heroes", "items", "augments", "knowledge"]) {
        if (!(key in data)) throw new Error(`catalog 缺少字段 ${key}`);
      }
      // 英雄按排名排序，保证分页稳定
      data.heroes = [...data.heroes].sort((a, b) => (a.rank || 9999) - (b.rank || 9999));
      this.data = data;
      this.etag = `"${crypto.createHash("sha1").update(raw).digest("hex").slice(0, 20)}"`;
      this.loadedAt = new Date().toISOString();
      this.cache.clear();
      this.log(`[data] 已加载 ${path.relative(REPO_ROOT, this.file)} patch=${data.meta.patch} seq=${data.meta.dataset_seq} etag=${this.etag}`);
    } catch (err) {
      // 加载失败时保留旧数据继续服务
      this.log(`[data] 加载失败：${err.message}${this.data ? "（继续使用上一版数据）" : ""}`);
      if (!this.data) throw err;
    }
  }

  version() {
    const m = this.data.meta;
    return {
      schema_version: this.data.schema_version,
      patch: m.patch,
      dataset_seq: m.dataset_seq,
      snapshot_at: m.snapshot_at,
      static_generated: m.static_generated,
      etag: this.etag,
      loaded_at: this.loadedAt
    };
  }

  close() {
    fs.unwatchFile(this.file);
  }
}

/* ------------------------------------------------------------------ */
/* 工具函数                                                            */
/* ------------------------------------------------------------------ */

function acceptsGzip(req) {
  return /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
}

function etagMatches(req, etag) {
  const inm = req.headers["if-none-match"];
  if (!inm || !etag) return false;
  return inm.split(",").map(s => s.trim().replace(/^W\//, "")).includes(etag.replace(/^W\//, ""));
}

function send(req, res, status, body, headers = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const h = { ...headers };
  const type = String(h["Content-Type"] || "");
  const compressible = /json|text|javascript|svg|xml/.test(type);
  if (compressible && buf.length > 1024 && acceptsGzip(req)) {
    buf = zlib.gzipSync(buf, { level: 6 });
    h["Content-Encoding"] = "gzip";
  }
  if (compressible) h["Vary"] = "Accept-Encoding";
  h["Content-Length"] = buf.length;
  res.writeHead(status, h);
  res.end(req.method === "HEAD" ? undefined : buf);
}

function sendJson(req, res, status, obj, { etag, cache = "no-cache" } = {}) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cache
  };
  if (etag) {
    headers.ETag = etag;
    if (etagMatches(req, etag)) {
      res.writeHead(304, headers);
      return res.end();
    }
  }
  send(req, res, status, JSON.stringify(obj), headers);
}

function apiError(req, res, status, code, message) {
  sendJson(req, res, status, { ok: false, error: { code, message } }, { cache: "no-store" });
}

function intParam(v, def, min, max) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function norm(s) {
  return String(s || "").trim().toLowerCase();
}

/* ------------------------------------------------------------------ */
/* API 路由                                                            */
/* ------------------------------------------------------------------ */

function buildApi(store) {
  const routes = [];
  const get = (pattern, handler) => routes.push({ pattern, handler });

  // 派生响应缓存：同一数据版本 + 同一 URL 只计算一次
  const cached = (key, fn) => {
    if (!store.cache.has(key)) store.cache.set(key, fn());
    return store.cache.get(key);
  };
  // 对于依赖查询参数的列表接口，ETag = 数据版本 + 规范化查询
  const derivedEtag = key => `"${store.etag.replace(/"/g, "")}-${crypto.createHash("sha1").update(key).digest("hex").slice(0, 8)}"`;

  get(/^\/api\/health$/, (req, res) => {
    sendJson(req, res, 200, {
      ok: true,
      server: SERVER_VERSION,
      uptime_s: Math.round(process.uptime()),
      data: store.version()
    }, { cache: "no-store" });
  });

  get(/^\/api\/version$/, (req, res) => {
    sendJson(req, res, 200, { ok: true, ...store.version() }, { etag: store.etag });
  });

  get(/^\/api\/meta$/, (req, res) => {
    sendJson(req, res, 200, { ok: true, meta: store.data.meta, compliance: store.data.compliance || [] }, { etag: store.etag });
  });

  // 小程序整包同步用：返回完整 catalog（与 shared/data/catalog.json 结构一致）
  get(/^\/api\/catalog$/, (req, res) => {
    sendJson(req, res, 200, store.data, { etag: store.etag });
  });

  get(/^\/api\/heroes$/, (req, res, { query }) => {
    const role = norm(query.get("role")) || "all";
    const q = norm(query.get("q"));
    const limit = intParam(query.get("limit"), 60, 1, 200);
    const offset = intParam(query.get("offset"), 0, 0, 100000);
    const key = `heroes|${role}|${q}|${limit}|${offset}`;
    const body = cached(key, () => {
      const list = store.data.heroes.filter(h => {
        if (role !== "all" && !(h.roles || []).includes(role)) return false;
        if (!q) return true;
        return norm(h.name).includes(q) || norm(h.nick).includes(q) || norm(h.keywords).includes(q);
      });
      return { ok: true, patch: store.data.meta.patch, total: list.length, offset, limit, heroes: list.slice(offset, offset + limit) };
    });
    sendJson(req, res, 200, body, { etag: derivedEtag(key) });
  });

  get(/^\/api\/heroes\/([\w-]+)$/, (req, res, { params }) => {
    const hero = store.data.heroes.find(h => String(h.id) === params[0]);
    if (!hero) return apiError(req, res, 404, "hero_not_found", `英雄 ${params[0]} 不存在`);
    sendJson(req, res, 200, { ok: true, hero }, { etag: derivedEtag(`hero|${params[0]}`) });
  });

  get(/^\/api\/items$/, (req, res, { query }) => {
    const q = norm(query.get("q"));
    const key = `items|${q}`;
    const body = cached(key, () => {
      const list = store.data.items.filter(it => !q || norm(it.name).includes(q) || (it.from || []).some(f => norm(f.name).includes(q)));
      return { ok: true, total: list.length, items: list };
    });
    sendJson(req, res, 200, body, { etag: derivedEtag(key) });
  });

  get(/^\/api\/items\/([\w-]+)$/, (req, res, { params }) => {
    const item = store.data.items.find(it => String(it.id) === params[0]);
    if (!item) return apiError(req, res, 404, "item_not_found", `装备 ${params[0]} 不存在`);
    sendJson(req, res, 200, { ok: true, item }, { etag: derivedEtag(`item|${params[0]}`) });
  });

  get(/^\/api\/augments$/, (req, res, { query }) => {
    const rarity = norm(query.get("rarity")) || "all";
    const q = norm(query.get("q"));
    const key = `augments|${rarity}|${q}`;
    const body = cached(key, () => {
      const list = store.data.augments.filter(a => {
        if (rarity !== "all" && a.rarity !== rarity) return false;
        return !q || norm(a.name).includes(q) || norm(a.desc).includes(q);
      });
      return { ok: true, total: list.length, augments: list };
    });
    sendJson(req, res, 200, body, { etag: derivedEtag(key) });
  });

  get(/^\/api\/knowledge$/, (req, res) => {
    sendJson(req, res, 200, { ok: true, knowledge: store.data.knowledge }, { etag: derivedEtag("knowledge") });
  });

  get(/^\/api\/?$/, (req, res) => {
    sendJson(req, res, 200, {
      ok: true,
      name: "aramhex-web api",
      endpoints: [
        "GET /api/health",
        "GET /api/version",
        "GET /api/meta",
        "GET /api/catalog",
        "GET /api/heroes?role=&q=&limit=&offset=",
        "GET /api/heroes/:id",
        "GET /api/items?q=",
        "GET /api/items/:id",
        "GET /api/augments?rarity=&q=",
        "GET /api/knowledge",
        "GET /api/releases"
      ]
    }, { cache: "no-store" });
  });

  return (req, res, url) => {
    for (const r of routes) {
      const m = url.pathname.match(r.pattern);
      if (m) return r.handler(req, res, { params: m.slice(1).map(decodeURIComponent), query: url.searchParams });
    }
    apiError(req, res, 404, "not_found", `未知接口 ${url.pathname}`);
  };
}

/* ------------------------------------------------------------------ */
/* 静态文件                                                            */
/* ------------------------------------------------------------------ */

function buildStatic(siteDir) {
  const root = path.resolve(siteDir);
  const gzCache = new Map(); // path -> { mtimeMs, buf }

  function resolveFile(pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    if (rel.includes("\0")) return null;
    const base = path.resolve(root, "." + rel);
    if (base !== root && !base.startsWith(root + path.sep)) return null; // 防目录穿越
    // Astro build.format = "file"：/foo -> foo.html；兼容目录 index.html
    const candidates = rel.endsWith("/") ? [path.join(base, "index.html")] : [base, base + ".html", path.join(base, "index.html")];
    for (const fp of candidates) {
      try {
        const st = fs.statSync(fp);
        if (st.isFile()) return { fp, st };
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  return (req, res, url) => {
    if (!fs.existsSync(path.join(root, "index.html"))) {
      return send(req, res, 503, `官网尚未构建：缺少 ${path.join(root, "index.html")}\n请先执行 ./scripts/local.sh build\n`, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store"
      });
    }
    const hit = resolveFile(url.pathname);
    if (!hit) {
      const notFound = resolveFile("/404.html");
      const body = notFound ? fs.readFileSync(notFound.fp) : Buffer.from("404 Not Found");
      return send(req, res, 404, body, { "Content-Type": notFound ? MIME[".html"] : MIME[".txt"], "Cache-Control": "no-cache" });
    }
    const { fp, st } = hit;
    const ext = path.extname(fp).toLowerCase();
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const rel = path.relative(root, fp).split(path.sep).join("/");
    // Astro 带 hash 的产物可永久缓存；HTML 每次协商；其余资源缓存 1 天
    const cacheControl = rel.startsWith("_astro/")
      ? "public, max-age=31536000, immutable"
      : ext === ".html"
        ? "no-cache"
        : "public, max-age=86400";
    const headers = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": cacheControl,
      ETag: etag,
      "Last-Modified": st.mtime.toUTCString()
    };
    if (etagMatches(req, etag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    if (COMPRESSIBLE.has(ext) && st.size > 1024 && acceptsGzip(req)) {
      let entry = gzCache.get(fp);
      if (!entry || entry.mtimeMs !== st.mtimeMs) {
        entry = { mtimeMs: st.mtimeMs, buf: zlib.gzipSync(fs.readFileSync(fp), { level: 6 }) };
        gzCache.set(fp, entry);
      }
      headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      headers["Content-Length"] = entry.buf.length;
      res.writeHead(200, headers);
      return res.end(req.method === "HEAD" ? undefined : entry.buf);
    }
    headers["Content-Length"] = st.size;
    if (COMPRESSIBLE.has(ext)) headers["Vary"] = "Accept-Encoding";
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(fp).pipe(res);
  };
}

/* ------------------------------------------------------------------ */
/* 安装包直链下载                                                      */
/*   GET /api/releases      当前可下载文件清单（名称 / 大小 / SHA-256） */
/*   GET /download/<文件>   直链下载，支持 HEAD、Range 断点续传、ETag    */
/* 文件放在挂载进来的 releases 目录（生产是 compose 的命名卷），不在镜像 */
/* 里，所以发新包不需要重新构建镜像。                                  */
/* ------------------------------------------------------------------ */

const RELEASE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const RELEASE_EXT = new Set([".zip", ".exe", ".txt"]);
const RELEASE_MANIFEST = "releases.json";

/** 解析单段 Range；多段或格式不合法返回 null（按整文件回 200），越界返回 unsatisfiable */
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  let start;
  let end;
  if (a === "") {
    const suffix = Number.parseInt(b, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { unsatisfiable: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number.parseInt(a, 10);
    end = b === "" ? size - 1 : Number.parseInt(b, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (end > size - 1) end = size - 1;
  }
  if (start > end || start >= size) return { unsatisfiable: true };
  return { start, end };
}

/** 单连接限速：按块延迟放行，next 累积保证长期平均速率不漂移。
 *  stop() 之后不再往下游推数据，客户端断开时不会往已销毁的响应里写。 */
function createThrottle(bytesPerSec) {
  let next = 0;
  let stopped = false;
  const t = new Transform({
    transform(chunk, _enc, cb) {
      if (stopped) return cb();
      const now = Date.now();
      next = Math.max(next, now) + (chunk.length / bytesPerSec) * 1000;
      const wait = next - now;
      if (wait <= 0) return cb(null, chunk);
      setTimeout(() => (stopped ? cb() : cb(null, chunk)), wait);
    }
  });
  t.stop = () => { stopped = true; };
  return t;
}

function buildReleases(releasesDir, log, { rateKbps = 0, maxPerIp = 4 } = {}) {
  const root = path.resolve(releasesDir);
  const active = new Map(); // ip -> 进行中的下载连接数

  // releases.json 由发布脚本写：{ version, tag, published_at, source, files: [{ name, size, sha256 }] }
  // 每次请求按 mtime 判断是否需要重读，文件被替换后不用重启容器
  let manifest = { mtimeMs: -1, data: null };
  function readManifest() {
    const fp = path.join(root, RELEASE_MANIFEST);
    let st;
    try {
      st = fs.statSync(fp);
    } catch {
      manifest = { mtimeMs: -1, data: null };
      return null;
    }
    if (st.mtimeMs === manifest.mtimeMs) return manifest.data;
    let data = null;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (parsed && Array.isArray(parsed.files)) data = parsed;
    } catch (err) {
      log(`[releases] ${RELEASE_MANIFEST} 解析失败：${err.message}`);
    }
    manifest = { mtimeMs: st.mtimeMs, data };
    return data;
  }

  function listing() {
    const data = readManifest();
    const byName = new Map();
    const manifestOrder = new Map();
    for (const [idx, f] of (data?.files || []).entries()) {
      if (f && typeof f.name === "string") {
        byName.set(f.name, f);
        if (!manifestOrder.has(f.name)) manifestOrder.set(f.name, idx);
      }
    }
    let names = [];
    try {
      names = fs.readdirSync(root);
    } catch {
      names = []; // 目录还没挂载 / 不存在：清单为空，页面会退回 GitHub
    }
    const entries = [];
    for (const name of names) {
      if (!RELEASE_NAME_RE.test(name) || !RELEASE_EXT.has(path.extname(name).toLowerCase())) continue;
      let st;
      try {
        st = fs.statSync(path.join(root, name));
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      const meta = byName.get(name);
      // 大小对得上才认清单里的 SHA-256，避免换了文件还报旧校验值
      const sha256 = meta && Number(meta.size) === st.size && /^[0-9a-f]{64}$/i.test(String(meta.sha256 || ""))
        ? String(meta.sha256).toLowerCase()
        : null;
      const order = manifestOrder.has(name) ? manifestOrder.get(name) : Number.MAX_SAFE_INTEGER;
      entries.push({
        order,
        mtimeMs: st.mtimeMs,
        item: {
          name,
          url: `/download/${name}`,
          size: st.size,
          sha256,
          current: manifestOrder.has(name),
          modified_at: st.mtime.toISOString()
        }
      });
    }
    // releases.json 声明的当前版本文件排最前；其余文件按自然版本号降序（test.36 > test.35 > test.9），同序再按修改时间降序
    entries.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      const cmp = b.item.name.localeCompare(a.item.name, undefined, { numeric: true, sensitivity: "base" });
      if (cmp !== 0) return cmp;
      return b.mtimeMs - a.mtimeMs;
    });
    return { data, files: entries.map(e => e.item) };
  }

  function handleApi(req, res) {
    const { data, files } = listing();
    const body = {
      ok: true,
      version: data?.version || null,
      tag: data?.tag || null,
      published_at: data?.published_at || null,
      source: data?.source || null,
      files
    };
    const etag = `"${crypto.createHash("sha1").update(JSON.stringify(body)).digest("hex").slice(0, 20)}"`;
    const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache", ETag: etag };
    if (etagMatches(req, etag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    send(req, res, 200, JSON.stringify(body), headers);
  }

  function handleDownload(req, res, name, clientIp) {
    if (!RELEASE_NAME_RE.test(name) || !RELEASE_EXT.has(path.extname(name).toLowerCase())) {
      return apiError(req, res, 404, "release_not_found", "没有这个安装包");
    }
    const fp = path.join(root, name);
    if (!fp.startsWith(root + path.sep)) {
      return apiError(req, res, 404, "release_not_found", "没有这个安装包");
    }
    let st;
    try {
      st = fs.statSync(fp);
    } catch {
      st = null;
    }
    if (!st || !st.isFile()) {
      return apiError(req, res, 404, "release_not_found", `安装包 ${name} 还没有发布到服务器`);
    }

    // 单 IP 并发连接上限：防止一个客户端用大量 Range 连接把 NAS 上行带宽占满
    const running = active.get(clientIp) || 0;
    if (running >= maxPerIp) {
      res.setHeader("Retry-After", "5");
      return apiError(req, res, 429, "download_rate_limited", "同时下载的连接太多，请稍后再试");
    }

    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const headers = {
      "Content-Type": MIME[path.extname(name).toLowerCase()] || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "public, max-age=3600, must-revalidate",
      ETag: etag,
      "Last-Modified": st.mtime.toUTCString(),
      "Accept-Ranges": "bytes"
    };
    if (etagMatches(req, etag)) {
      res.writeHead(304, headers);
      return res.end();
    }

    // If-Range 与当前版本不一致时按整文件回 200
    const ifRange = req.headers["if-range"];
    const range = req.headers.range && (!ifRange || ifRange === etag || ifRange === headers["Last-Modified"])
      ? parseRange(req.headers.range, st.size)
      : null;
    if (range?.unsatisfiable) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${st.size}` });
      return res.end();
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : st.size - 1;
    if (range) headers["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
    headers["Content-Length"] = end - start + 1;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === "HEAD") return res.end();

    active.set(clientIp, running + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const n = (active.get(clientIp) || 1) - 1;
      if (n > 0) active.set(clientIp, n);
      else active.delete(clientIp);
    };

    const stream = fs.createReadStream(fp, { start, end });
    const throttle = rateKbps > 0 ? createThrottle(rateKbps * 1024) : null;
    stream.on("error", err => {
      log(`[download] ${name} 读取失败：${err.message}`);
      res.destroy();
    });
    res.on("close", () => {
      release();
      if (throttle) throttle.stop();
      stream.destroy();
    });
    log(`[download] ${clientIp} ${name} ${range ? 206 : 200} bytes=${start}-${end}/${st.size}`);
    if (throttle) stream.pipe(throttle).pipe(res);
    else stream.pipe(res);
  }

  return { root, handleApi, handleDownload };
}

/* ------------------------------------------------------------------ */
/* Bug report endpoints */
/*   POST /api/v1/uploads/screenshot  PNG/JPG/WebP, up to 10 MB */
/*   POST /api/v1/uploads/diagnostic  ZIP, up to 50 MB */
/*   POST /api/v1/bug-reports         Ticket with attachment references */
/* ------------------------------------------------------------------ */

const BUG_ALLOWED_MIME = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/webp", ".webp"],
]);
const BUG_MAX_BYTES = 10 * 1024 * 1024;

/* Store desktop diagnostic archives without extracting them. */
const DIAG_ALLOWED_MIME = new Set(["application/zip", "application/x-zip-compressed"]);
const DIAG_MAX_BYTES = 50 * 1024 * 1024;
const DIAG_DEFAULT_PATH = "bug-reports/diagnostics";

/** 真实文件头魔数校验（防伪造 Content-Type 上传恶意脚本） */
function verifyImageMagicBytes(buf, mime) {
  if (!buf || buf.length < 12) return false;
  if (mime === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (mime === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/webp") {
    return buf.subarray(0, 4).toString("ascii") === "RIFF"
      && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

/** Match local file headers and empty ZIP archives. */
function verifyZipMagicBytes(buf) {
  if (!buf || buf.length < 4) return false;
  return buf[0] === 0x50 && buf[1] === 0x4b
    && ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06));
}

/** 轻量内存滑动窗口 IP 限流器（防 CC / 接口高频刷爆，带键上限防内存膨胀） */
class IpRateLimiter {
  constructor({ windowMs, maxRequests, maxTrackedIps = 10000 }) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.maxTrackedIps = maxTrackedIps;
    this.buckets = new Map();
  }
  check(ip) {
    const now = Date.now();
    if (this.buckets.size > this.maxTrackedIps) {
      for (const [k, v] of this.buckets) {
        if (now - v.start >= this.windowMs) this.buckets.delete(k);
      }
      if (this.buckets.size > this.maxTrackedIps) this.buckets.clear();
    }
    let b = this.buckets.get(ip);
    if (!b || now - b.start >= this.windowMs) {
      b = { start: now, count: 1 };
      this.buckets.set(ip, b);
      return { allowed: true, remaining: this.maxRequests - 1, retryAfter: 0 };
    }
    b.count += 1;
    if (b.count > this.maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((b.start + this.windowMs - now) / 1000));
      return { allowed: false, remaining: 0, retryAfter };
    }
    return { allowed: true, remaining: this.maxRequests - b.count, retryAfter: 0 };
  }
}

function readBodyBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let overflowed = false;
    req.on("data", chunk => {
      if (overflowed) return; // Drain the remaining body without buffering it.
      total += chunk.length;
      if (total > maxBytes) {
        overflowed = true;
        chunks.length = 0;
        // Keep the socket open for the 413 response.
        reject(Object.assign(new Error("payload_too_large"), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!overflowed) resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

function sanitizeSegment(str, fallback = "default") {
  const cleaned = String(str || "").trim().replace(/[^a-zA-Z0-9._/-]/g, "_").replace(/\.\.+/g, "_");
  return cleaned || fallback;
}

// Keep cached forms filing under the new GitHub names. The lowercase NAS mirror is distinct.
function feedbackRepo(value) {
  const repo = sanitizeSegment(value, "WUYUPENGG/braum-bro");
  if (repo === "WUYUPENGG/aramhex") return "WUYUPENGG/braum-bro";
  if (repo === "WUYUPENGG/aramhex-web") return "WUYUPENGG/bulong-web";
  return repo;
}

function buildBugReportHandler(bugReportsDir, log) {
  return async function handleBugPost(req, res, url) {
    if (url.pathname === "/api/v1/uploads/screenshot") {
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const ext = BUG_ALLOWED_MIME.get(mime);
      if (!ext) {
        return apiError(req, res, 400, "invalid_mime", "仅支持 PNG / JPG / WebP 格式截图");
      }
      const buf = await readBodyBuffer(req, BUG_MAX_BYTES);
      if (!buf.length) {
        return apiError(req, res, 400, "empty_file", "上传文件为空");
      }
      if (!verifyImageMagicBytes(buf, mime)) {
        return apiError(req, res, 400, "invalid_image_signature", "文件头校验失败：请上传真实的 PNG / JPG / WebP 图片");
      }
      const targetRepo = feedbackRepo(req.headers["x-target-repo"]);
      const targetBranch = sanitizeSegment(req.headers["x-target-branch"], "main");
      const targetPath = sanitizeSegment(req.headers["x-target-path"], "bug-reports/screenshots");
      const rawName = decodeURIComponent(String(req.headers["x-filename"] || `screenshot${ext}`));
      const safeBase = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_");
      const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
      const assetId = `shot_${Date.now()}_${sha256.slice(0, 8)}`;

      const repoSlug = targetRepo.replace(/\//g, "__");
      const outDir = path.join(bugReportsDir, repoSlug, "screenshots");
      fs.mkdirSync(outDir, { recursive: true });
      const fileName = `${assetId}_${safeBase.endsWith(ext) ? safeBase : safeBase + ext}`;
      const absPath = path.join(outDir, fileName);
      fs.writeFileSync(absPath, buf);

      log(`[bug-upload] repo=${targetRepo} asset=${assetId} bytes=${buf.length}`);
      const payload = JSON.stringify({
        ok: true,
        asset_id: assetId,
        target_repo: targetRepo,
        target_branch: targetBranch,
        repo_path: `${targetPath}/${fileName}`,
        local_path: path.relative(REPO_ROOT, absPath),
        mime_type: mime,
        size_bytes: buf.length,
        sha256,
      });
      res.writeHead(201, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(payload);
    }

    if (url.pathname === "/api/v1/uploads/diagnostic") {
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      if (!DIAG_ALLOWED_MIME.has(mime)) {
        return apiError(req, res, 400, "invalid_mime", "日志包仅支持 .zip（application/zip）格式");
      }
      const rawName = decodeURIComponent(String(req.headers["x-filename"] || "BraumBro-diagnostics.zip"));
      if (path.extname(rawName).toLowerCase() !== ".zip") {
        return apiError(req, res, 400, "invalid_extension", "日志包文件名必须以 .zip 结尾");
      }
      const buf = await readBodyBuffer(req, DIAG_MAX_BYTES);
      if (!buf.length) {
        return apiError(req, res, 400, "empty_file", "上传文件为空");
      }
      if (!verifyZipMagicBytes(buf)) {
        return apiError(req, res, 400, "invalid_zip_signature", "文件头校验失败：请上传助手「导出日志」生成的真实 .zip 日志包");
      }
      const targetRepo = feedbackRepo(req.headers["x-target-repo"]);
      const targetBranch = sanitizeSegment(req.headers["x-target-branch"], "main");
      const targetPath = sanitizeSegment(req.headers["x-target-path"], DIAG_DEFAULT_PATH);
      const safeBase = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_");
      const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
      const assetId = `diag_${Date.now()}_${sha256.slice(0, 8)}`;

      const repoSlug = targetRepo.replace(/\//g, "__");
      const outDir = path.join(bugReportsDir, repoSlug, "diagnostics");
      fs.mkdirSync(outDir, { recursive: true });
      const fileName = `${assetId}_${safeBase.endsWith(".zip") ? safeBase : safeBase + ".zip"}`;
      const absPath = path.join(outDir, fileName);
      fs.writeFileSync(absPath, buf);

      log(`[bug-upload] repo=${targetRepo} kind=diagnostic asset=${assetId} bytes=${buf.length}`);
      const payload = JSON.stringify({
        ok: true,
        asset_id: assetId,
        kind: "diagnostic",
        target_repo: targetRepo,
        target_branch: targetBranch,
        repo_path: `${targetPath}/${fileName}`,
        local_path: path.relative(REPO_ROOT, absPath),
        mime_type: mime,
        size_bytes: buf.length,
        sha256,
      });
      res.writeHead(201, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(payload);
    }

    if (url.pathname === "/api/v1/bug-reports") {
      const buf = await readBodyBuffer(req, 512 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8"));
      } catch {
        return apiError(req, res, 400, "invalid_json", "请求体不是有效 JSON");
      }
      const email = String(body.email || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return apiError(req, res, 400, "invalid_email", "请提供有效的联系邮箱");
      }
      const targetRepo = feedbackRepo(body?.upload_target?.repo);
      const ticketId = `BR-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomInt(1000, 9999)}`;
      const record = {
        ticket_id: ticketId,
        received_at: new Date().toISOString(),
        email,
        category: String(body.category || "hex"),
        description: String(body.description || "").slice(0, 2000),
        app_version: String(body.app_version || "").slice(0, 64),
        upload_target: {
          repo: targetRepo,
          branch: sanitizeSegment(body?.upload_target?.branch, "main"),
          path_prefix: sanitizeSegment(body?.upload_target?.path_prefix, "bug-reports/screenshots"),
        },
        screenshot: body.screenshot || null,
        diagnostics: body.diagnostics || null,
      };
      const repoSlug = targetRepo.replace(/\//g, "__");
      const ticketDir = path.join(bugReportsDir, repoSlug, "tickets");
      fs.mkdirSync(ticketDir, { recursive: true });
      const ticketFile = path.join(ticketDir, `${ticketId}.json`);
      fs.writeFileSync(ticketFile, JSON.stringify(record, null, 2), "utf8");

      log(`[bug-report] ticket=${ticketId} email=${email} repo=${targetRepo}`);
      res.writeHead(201, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({
        ok: true,
        ticket_id: ticketId,
        saved_ticket: path.relative(REPO_ROOT, ticketFile),
        record,
      }));
    }

    return apiError(req, res, 404, "not_found", "未找到对应的 POST 接口");
  };
}

/* ------------------------------------------------------------------ */
/* 组装服务                                                            */
/* ------------------------------------------------------------------ */

export function createAppServer(options = {}) {
  const siteDir = options.siteDir || process.env.SITE_DIR || path.join(REPO_ROOT, "site", "dist");
  const dataFile = options.dataFile || process.env.DATA_FILE || path.join(REPO_ROOT, "shared", "data", "catalog.json");
  const bugReportsDir = options.bugReportsDir || process.env.BUG_REPORTS_DIR || path.join(REPO_ROOT, "server", "bug-reports");
  const releasesDir = options.releasesDir || process.env.RELEASES_DIR || path.join(REPO_ROOT, "server", "releases");
  const quiet = options.quiet ?? process.env.LOG_LEVEL === "silent";
  const log = quiet ? () => {} : msg => console.log(`${new Date().toISOString()} ${msg}`);

  const store = new CatalogStore(path.resolve(dataFile), log);
  const handleApi = buildApi(store);
  const handleBugPost = buildBugReportHandler(path.resolve(bugReportsDir), log);
  const handleStatic = buildStatic(siteDir);
  const handleReleases = buildReleases(releasesDir, log, {
    rateKbps: Number(process.env.DOWNLOAD_RATE_KBPS || 0),
    maxPerIp: Math.max(1, Number(process.env.DOWNLOAD_MAX_PER_IP || 4))
  });
  const corsOrigin = process.env.CORS_ORIGIN || "*";
  const generalLimiter = new IpRateLimiter({
    windowMs: 60_000,
    maxRequests: Number(process.env.RATE_LIMIT_PER_MIN || 180),
  });
  const uploadLimiter = new IpRateLimiter({
    windowMs: 10 * 60_000,
    maxRequests: Number(process.env.UPLOAD_LIMIT_PER_10MIN || 10),
  });

  const server = http.createServer((req, res) => {
    const started = process.hrtime.bigint();
    // 限流按真实客户端 IP：只有明确在 Cloudflare 后面（TRUST_CF=1）才认 cf-connecting-ip，
    // 否则客户端伪造这个头就能绕过限流。X-Forwarded-For 由前置 Nginx 覆盖写入（取首段）。
    const forwarded = process.env.TRUST_CF === "1" ? req.headers["cf-connecting-ip"] : req.headers["x-forwarded-for"];
    const clientIp = String(forwarded || req.socket.remoteAddress || "unknown").split(",")[0].trim();
    res.on("finish", () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      log(`${clientIp} ${req.method} ${req.url} ${res.statusCode} ${ms.toFixed(1)}ms`);
    });

    // 完整基础安全头 + 可配置 CORS
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self';"
    );
    res.setHeader("Access-Control-Allow-Origin", corsOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, If-None-Match, X-Filename, X-Target-Repo, X-Target-Branch, X-Target-Path");
    res.setHeader("Access-Control-Expose-Headers", "ETag, Retry-After");

    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Max-Age": "86400" });
      return res.end();
    }

    // 通用 IP 速率限制（防高频 CC 刷站）
    const genLim = generalLimiter.check(clientIp);
    if (!genLim.allowed) {
      res.setHeader("Retry-After", String(genLim.retryAfter));
      return apiError(req, res, 429, "rate_limited", "请求过于频繁，请稍后再试");
    }

    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      return apiError(req, res, 400, "bad_request", "非法 URL");
    }

    if (req.method === "POST" && (
      url.pathname === "/api/v1/uploads/screenshot"
      || url.pathname === "/api/v1/uploads/diagnostic"
      || url.pathname === "/api/v1/bug-reports"
    )) {
      // 上传与提交接口采用更严格的 10 分钟窗口限流
      const upLim = uploadLimiter.check(clientIp);
      if (!upLim.allowed) {
        res.setHeader("Retry-After", String(upLim.retryAfter));
        return apiError(req, res, 429, "upload_rate_limited", "提交过于频繁，请几分钟后再试");
      }
      Promise.resolve(handleBugPost(req, res, url)).catch(err => {
        const status = err?.status || 500;
        log(`[error] POST ${req.url} ${err.stack || err}`);
        if (!res.headersSent) {
          const tooLargeMsg = url.pathname === "/api/v1/uploads/diagnostic"
            ? "日志包大小超过 50 MB 限制"
            : url.pathname === "/api/v1/bug-reports"
              ? "提交内容过大，请精简描述后重试"
              : "截图大小超过 10 MB 限制";
          apiError(req, res, status, status === 413 ? "payload_too_large" : "internal_error", status === 413 ? tooLargeMsg : "服务器内部错误");
        } else res.destroy();
      });
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD, POST, OPTIONS");
      return apiError(req, res, 405, "method_not_allowed", "仅支持 GET / HEAD，以及反馈接口 POST");
    }

    try {
      if (url.pathname === "/api/releases") return handleReleases.handleApi(req, res);
      if (url.pathname.startsWith("/download/")) {
        let name;
        try {
          name = decodeURIComponent(url.pathname.slice("/download/".length));
        } catch {
          return apiError(req, res, 400, "bad_request", "非法文件名");
        }
        return handleReleases.handleDownload(req, res, name, clientIp);
      }
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return handleApi(req, res, url);
      return handleStatic(req, res, url);
    } catch (err) {
      log(`[error] ${req.method} ${req.url} ${err.stack || err}`);
      if (!res.headersSent) apiError(req, res, 500, "internal_error", "服务器内部错误");
      else res.destroy();
    }
  });

  // 防慢速连接攻击（Slowloris）与连接耗尽
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 40;

  server.on("close", () => store.close());
  return { server, store, siteDir, dataFile, log };
}

/* ------------------------------------------------------------------ */
/* 直接运行                                                            */
/* ------------------------------------------------------------------ */

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 8080);
  const { server, siteDir, log } = createAppServer();
  server.listen(port, host, () => {
    log(`[server] aramhex-web ${SERVER_VERSION} 已启动 http://${host}:${port}  site=${path.relative(REPO_ROOT, siteDir)}`);
  });
  const shutdown = sig => {
    log(`[server] 收到 ${sig}，正在退出`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
