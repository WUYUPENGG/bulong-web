/**
 * 数据仓库：包内离线数据兜底 + 本地缓存 + 后端增量同步
 *
 * 读取优先级：后端最新数据（已缓存到 Storage） > 包内 utils/catalog.js
 * 同步流程：GET /api/version 比对 etag → 变化时 GET /api/catalog → 校验 → 写缓存 → 通知页面刷新
 * 任何网络失败都不会影响使用，页面继续展示当前数据。
 */
const config = require("../config.js");
const bundled = require("./catalog.js");

const CACHE_KEY = "aramhex_catalog_cache_v1";

const state = {
  catalog: bundled,
  source: "bundled", // bundled | cache | remote
  etag: "",
  syncedAt: 0,
  lastError: ""
};
const listeners = [];
let inflight = null;

function hasWx(fn) {
  return typeof wx !== "undefined" && typeof wx[fn] === "function";
}

function isValidCatalog(c) {
  return Boolean(
    c && typeof c === "object"
    && c.schema_version === bundled.schema_version
    && c.meta && c.meta.patch
    && Array.isArray(c.heroes) && c.heroes.length > 0
    && Array.isArray(c.items)
    && Array.isArray(c.augments)
    && c.knowledge && typeof c.knowledge === "object"
  );
}

function seqOf(c) {
  return Number((c && c.meta && c.meta.dataset_seq) || 0);
}

// 启动时读取缓存：缓存数据不能比包内数据更旧（新版本小程序自带更新数据时以包内为准）
(function loadCache() {
  if (!hasWx("getStorageSync")) return;
  try {
    const cached = wx.getStorageSync(CACHE_KEY);
    if (cached && isValidCatalog(cached.catalog) && seqOf(cached.catalog) >= seqOf(bundled)) {
      state.catalog = cached.catalog;
      state.source = "cache";
      state.etag = cached.etag || "";
      state.syncedAt = Number(cached.syncedAt || 0);
    }
  } catch (e) {
    state.lastError = "读取缓存失败";
  }
})();

function get() {
  return state.catalog;
}

function status() {
  return {
    source: state.source,
    sourceLabel: { bundled: "包内离线数据", cache: "本地缓存（来自服务器）", remote: "服务器最新数据" }[state.source],
    etag: state.etag,
    syncedAt: state.syncedAt,
    lastError: state.lastError,
    apiBase: config.apiBase(),
    patch: state.catalog.meta.patch,
    datasetSeq: seqOf(state.catalog),
    snapshotAt: state.catalog.meta.snapshot_at || ""
  };
}

function subscribe(fn) {
  listeners.push(fn);
  return function unsubscribe() {
    const idx = listeners.indexOf(fn);
    if (idx >= 0) listeners.splice(idx, 1);
  };
}

function emit() {
  listeners.slice().forEach(fn => {
    try {
      fn(state.catalog, status());
    } catch (e) {
      /* 单个页面出错不影响其他订阅者 */
    }
  });
}

function request(path) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.apiBase() + path,
      method: "GET",
      timeout: config.REQUEST_TIMEOUT,
      dataType: "json",
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
        else reject(new Error(`HTTP ${res.statusCode}`));
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || "request:fail"));
      }
    });
  });
}

/**
 * 与后端同步。返回 Promise<{ updated, skipped?, error? }>，永不 reject。
 * @param {{ force?: boolean }} opts force=true 时忽略同步间隔
 */
function sync(opts) {
  const force = Boolean(opts && opts.force);
  if (!config.apiBase() || !hasWx("request")) {
    return Promise.resolve({ updated: false, skipped: "offline_mode" });
  }
  if (!force && state.syncedAt && Date.now() - state.syncedAt < config.SYNC_INTERVAL_MS) {
    return Promise.resolve({ updated: false, skipped: "fresh" });
  }
  if (inflight) return inflight;

  inflight = request("/api/version")
    .then(ver => {
      if (!ver || !ver.etag) throw new Error("版本接口返回异常");
      if (ver.etag === state.etag) {
        state.syncedAt = Date.now();
        state.lastError = "";
        persist();
        return { updated: false };
      }
      return request("/api/catalog").then(catalog => {
        if (!isValidCatalog(catalog)) throw new Error("服务器数据格式不兼容");
        state.catalog = catalog;
        state.source = "remote";
        state.etag = ver.etag;
        state.syncedAt = Date.now();
        state.lastError = "";
        persist();
        emit();
        return { updated: true };
      });
    })
    .catch(err => {
      state.lastError = (err && err.message) || "同步失败";
      emit();
      return { updated: false, error: state.lastError };
    })
    .then(result => {
      inflight = null;
      return result;
    });
  return inflight;
}

function persist() {
  if (!hasWx("setStorageSync") || state.source === "bundled") return;
  try {
    wx.setStorageSync(CACHE_KEY, { catalog: state.catalog, etag: state.etag, syncedAt: state.syncedAt });
  } catch (e) {
    /* 存储满等异常忽略，下次启动重新拉取 */
  }
}

function clearCache() {
  if (hasWx("removeStorageSync")) {
    try {
      wx.removeStorageSync(CACHE_KEY);
    } catch (e) {
      /* ignore */
    }
  }
  state.catalog = bundled;
  state.source = "bundled";
  state.etag = "";
  state.syncedAt = 0;
  emit();
}

module.exports = { get, status, subscribe, sync, clearCache };
