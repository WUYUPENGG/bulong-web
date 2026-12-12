/**
 * 好哥们布隆（BraumBro）游戏 Bug 反馈模块 — 标准化接口与数据结构定义
 *
 * 后续对接正式 APP 后端仓库时，只需更新 BUG_REPORT_API_CONFIG.baseUrl 与鉴权头即可，
 * 前端表单与截图上传流程无需改动。
 */

export const BUG_REPORT_API_CONFIG = {
  /** 正式 APP 后端基础地址（联调时替换为真实域名，如 https://api.example.com） */
  baseUrl: "",
  /** 提交 Bug 反馈工单接口 */
  submitEndpoint: "/api/v1/bug-reports",
  /** 游戏内截图上传接口（支持由后端转发至指定 GitHub/GitLab 仓库或对象存储） */
  uploadEndpoint: "/api/v1/uploads/screenshot",
  /** 单张截图大小上限（10 MB） */
  maxFileSizeBytes: 10 * 1024 * 1024,
  /** 允许的截图格式 */
  acceptedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
  /** 预设可指定上传的目标仓库列表（已与 ../aramhex 主仓库对齐） */
  presetTargetRepos: [
    {
      id: "aramhex-main",
      label: "好哥们布隆主仓库（WUYUPENGG/braum-bro）",
      provider: "github",
      repo: "WUYUPENGG/braum-bro",
      branch: "main",
      pathPrefix: "bug-reports/screenshots",
    },
    {
      id: "aramhex-nas",
      label: "NAS GitLab 镜像库（wuyupeng/aramhex）",
      provider: "gitlab",
      repo: "wuyupeng/aramhex",
      branch: "main",
      pathPrefix: "bug-reports/screenshots",
    },
    {
      id: "aramhex-web",
      label: "官网仓库（WUYUPENGG/bulong-web）",
      provider: "github",
      repo: "WUYUPENGG/bulong-web",
      branch: "main",
      pathPrefix: "server/bug-reports/screenshots",
    },
    {
      id: "custom",
      label: "自定义目标仓库（手动填写 owner/repo）",
      provider: "custom",
      repo: "",
      branch: "main",
      pathPrefix: "bug-reports/screenshots",
    },
  ],
};

/**
 * 校验邮箱格式
 * @param {string} email
 */
export function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || "").trim());
}

/**
 * 校验截图文件
 * @param {File} file
 */
export function validateScreenshotFile(file) {
  if (!file) return { ok: false, error: "请上传至少一张游戏内截图" };
  if (!BUG_REPORT_API_CONFIG.acceptedMimeTypes.includes(file.type)) {
    return { ok: false, error: "仅支持 PNG / JPG / WebP 格式的游戏截图" };
  }
  if (file.size > BUG_REPORT_API_CONFIG.maxFileSizeBytes) {
    return { ok: false, error: "截图体积超过 10 MB，请压缩后再上传" };
  }
  return { ok: true };
}

/**
 * 构造标准提交载荷（POST /api/v1/bug-reports）
 *
 * @typedef {Object} BugReportPayload
 * @property {string} email           - 联系邮箱（用于回复修复进度）
 * @property {string} category        - 场景分类：hex | champ_select | shop | overlay | other
 * @property {string} description     - 问题描述（选填）
 * @property {string} app_version     - 客户端版本，如 1.3.0-test.14
 * @property {string} target_repo     - 截图指定上传的目标仓库（如 WUYUPENGG/braum-bro）
 * @property {string} target_branch   - 目标分支，默认 main
 * @property {string} target_path     - 目标仓库子目录，默认 screenshots/incoming
 * @property {Object} screenshot      - 截图元数据或已上传返回的资产对象
 */
export function buildBugReportPayload({
  email,
  category = "hex",
  description = "",
  appVersion = "",
  targetRepo = BUG_REPORT_API_CONFIG.presetTargetRepos[0].repo,
  targetBranch = "main",
  targetPath = BUG_REPORT_API_CONFIG.presetTargetRepos[0].pathPrefix,
  screenshot = null,
}) {
  return {
    schema_version: 1,
    email: String(email || "").trim(),
    category,
    description: String(description || "").trim(),
    app_version: appVersion,
    upload_target: {
      repo: String(targetRepo || "").trim(),
      branch: targetBranch,
      path_prefix: targetPath,
    },
    screenshot,
    client_meta: {
      user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
      submitted_at: new Date().toISOString(),
    },
  };
}

/**
 * 提交反馈（自动兼容正式后端对接与本地接口联调模式）
 */
export async function submitBugReport(payload, file, config = BUG_REPORT_API_CONFIG) {
  if (!config.baseUrl) {
    // 尚未配置正式 APP 后端地址时，返回标准化 Mock 响应以便前端流程验收
    const ticketId = "BR-" + new Date().toISOString().slice(0, 10).replace(/-/g, "") + "-" + Math.floor(1000 + Math.random() * 9000);
    return {
      ok: true,
      mode: "mock",
      ticket_id: ticketId,
      uploaded_asset: {
        repo: payload.upload_target.repo,
        path: `${payload.upload_target.path_prefix}/${ticketId}-${file.name}`,
        size_bytes: file.size,
        mime_type: file.type,
      },
      payload,
    };
  }

  // 1. 先上传游戏内截图到指定仓库（零依赖二进制直传，兼容 server/server.mjs）
  const upRes = await fetch(config.baseUrl + config.uploadEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-Filename": encodeURIComponent(file.name || "screenshot.png"),
      "X-Target-Repo": payload.upload_target.repo,
      "X-Target-Branch": payload.upload_target.branch,
      "X-Target-Path": payload.upload_target.path_prefix,
    },
    body: file,
  });
  if (!upRes.ok) {
    throw new Error(`截图上传失败（HTTP ${upRes.status}）`);
  }
  const uploadedAsset = await upRes.json();

  // 2. 再提交 Bug 反馈工单
  const finalPayload = { ...payload, screenshot: uploadedAsset };
  const res = await fetch(config.baseUrl + config.submitEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(finalPayload),
  });
  if (!res.ok) {
    throw new Error(`反馈提交失败（HTTP ${res.status}）`);
  }
  return await res.json();
}
