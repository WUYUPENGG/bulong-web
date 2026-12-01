const ROLE_CN = {
  mage: "法师",
  marksman: "射手",
  fighter: "战士",
  assassin: "刺客",
  tank: "坦克",
  support: "辅助"
};

const RAR_CN = {
  prismatic: "棱彩",
  gold: "黄金",
  silver: "白银"
};

const BUCKET_CN = {
  ad: "物理位",
  ap: "法系位",
  fighter: "战士位",
  tank: "坦克位",
  support: "辅助位"
};

const ORDER_HINT = ["首件启动核心", "二件发力成型", "三件团战定型"];

const ROLE_TABS = [
  { key: "all", label: "全部" },
  { key: "mage", label: "法师" },
  { key: "marksman", label: "射手" },
  { key: "fighter", label: "战士" },
  { key: "assassin", label: "刺客" },
  { key: "tank", label: "坦克" },
  { key: "support", label: "辅助" }
];

const RAR_TABS = [
  { key: "all", label: "全部" },
  { key: "prismatic", label: "棱彩" },
  { key: "gold", label: "黄金" },
  { key: "silver", label: "白银" }
];

function fmtGames(n) {
  const num = Number(n || 0);
  if (num >= 10000) {
    return (num / 10000).toFixed(1).replace(/\.0$/, "") + "万局";
  }
  return num.toLocaleString() + "局";
}

function fmtPct(v) {
  if (v === null || v === undefined) return "--";
  return (Number(v) * 100).toFixed(1) + "%";
}

module.exports = {
  ROLE_CN,
  RAR_CN,
  BUCKET_CN,
  ORDER_HINT,
  ROLE_TABS,
  RAR_TABS,
  fmtGames,
  fmtPct
};
