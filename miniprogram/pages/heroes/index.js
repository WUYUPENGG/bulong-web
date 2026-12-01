const catalog = require("../../utils/catalog.js");
const { ROLE_CN, RAR_CN, ORDER_HINT, ROLE_TABS, fmtGames, fmtPct } = require("../../utils/format.js");

function enrichHero(h, isTop3) {
  return {
    id: String(h.id),
    name: h.name || String(h.id),
    nick: h.nick || "",
    rank: h.rank || "-",
    grade: h.grade || "T3",
    isTop3: Boolean(isTop3),
    rolesText: (h.roles || []).map(r => ROLE_CN[r] || r).join("/"),
    coreLine: (h.core_items || []).map(x => x.name).join(" · ") || "暂无核心三件",
    winText: fmtPct(h.win),
    winLow: h.win !== null && h.win !== undefined && h.win < 0.5,
    gamesText: fmtGames(h.games),
    coreWinText: h.core_win !== null && h.core_win !== undefined ? fmtPct(h.core_win) : "",
    totalGold: (h.core_items || []).reduce((acc, it) => acc + Number(it.price || 0), 0),
    coreItems: (h.core_items || []).map((it, idx) => ({
      id: String(it.id),
      order: idx + 1,
      name: it.name,
      priceText: it.price ? `${it.price}g` : "",
      hint: ORDER_HINT[idx] || "核心成装"
    })),
    topAugments: (h.top_augments || []).map(a => ({
      id: String(a.id),
      name: a.name,
      rarityLabel: RAR_CN[a.rarity] || a.rarity,
      rarityClass: a.rarity === "prismatic" ? "pill-prism" : a.rarity === "gold" ? "pill-gold" : "pill-silver",
      winText: fmtPct(a.win),
      gamesText: fmtGames(a.games),
      deltaText: (a.delta >= 0 ? "+" : "") + Number(a.delta).toFixed(1),
      deltaPositive: a.delta >= 0
    }))
  };
}

Page({
  data: {
    patch: catalog.meta.patch,
    roleTabs: ROLE_TABS,
    activeRole: "all",
    query: "",
    heroes: [],
    drawerOpen: false,
    selected: null
  },

  onLoad() {
    this._refresh();
  },

  _refresh() {
    const role = this.data.activeRole;
    const q = String(this.data.query || "").trim().toLowerCase();
    const list = (catalog.heroes || []).filter(h => {
      if (role !== "all" && !(h.roles || []).includes(role)) return false;
      if (!q) return true;
      return (h.name || "").toLowerCase().includes(q)
        || (h.nick || "").toLowerCase().includes(q)
        || (h.keywords || "").includes(q);
    });
    const showTop3 = role === "all" && !q;
    this.setData({
      heroes: list.slice(0, 60).map(h => enrichHero(h, showTop3 && h.rank && h.rank <= 3))
    });
  },

  onSearch(e) {
    this.setData({ query: e.detail.value || "" }, () => this._refresh());
  },

  onRoleTap(e) {
    const role = e.currentTarget.dataset.role || "all";
    this.setData({ activeRole: role }, () => this._refresh());
  },

  onHeroTap(e) {
    const hid = String(e.currentTarget.dataset.id || "");
    const raw = (catalog.heroes || []).find(h => String(h.id) === hid);
    if (!raw) return;
    this.setData({
      selected: enrichHero(raw, false),
      drawerOpen: true
    });
  },

  closeDrawer() {
    this.setData({ drawerOpen: false });
  },

  noop() {}
});
