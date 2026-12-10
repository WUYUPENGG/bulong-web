/**
 * 小程序运行配置
 *
 * API_BASE 按小程序运行环境自动选择：
 *   develop  开发版（开发者工具 / 真机预览）
 *   trial    体验版
 *   release  正式版
 *
 * 留空字符串 = 不连后端，纯使用包内离线数据（utils/catalog.js）。
 *
 * 本地联调说明：
 *   - 开发者工具模拟器：用 http://127.0.0.1:8080，并在「详情 → 本地设置」勾选「不校验合法域名」
 *     （project.config.json 已设置 urlCheck=false）。
 *   - 手机真机预览：127.0.0.1 指向手机自身，需改成电脑局域网 IP（如 http://192.168.31.43:8080），
 *     且服务端用 HOST=0.0.0.0 启动（./scripts/local.sh start --lan）；手机需打开「开发调试」。
 *   - 已上线：trial / release 指向 https://www.haidouhub.cn（需在小程序后台把该域名配进 request 合法域名）。
 */
const API_BASE_BY_ENV = {
  develop: "http://127.0.0.1:8080",
  trial: "https://www.haidouhub.cn",
  release: "https://www.haidouhub.cn"
};

// 临时覆盖（真机联调时填局域网地址，例如 "http://192.168.31.43:8080"），提交前请清空
const API_BASE_OVERRIDE = "";

function envVersion() {
  try {
    if (typeof wx !== "undefined" && wx.getAccountInfoSync) {
      return wx.getAccountInfoSync().miniProgram.envVersion || "develop";
    }
  } catch (e) {
    /* ignore */
  }
  return "develop";
}

function apiBase() {
  const base = API_BASE_OVERRIDE || API_BASE_BY_ENV[envVersion()] || "";
  return base.replace(/\/+$/, "");
}

module.exports = {
  apiBase,
  envVersion,
  // 单次请求超时
  REQUEST_TIMEOUT: 8000,
  // 回到前台时，距上次成功同步超过该间隔才再次检查更新
  SYNC_INTERVAL_MS: 10 * 60 * 1000
};
