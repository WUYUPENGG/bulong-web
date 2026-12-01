const catalog = require("../../utils/catalog.js");
const { RAR_CN, RAR_TABS } = require("../../utils/format.js");

Page({
  data: {
    rarTabs: RAR_TABS,
    activeRar: "all",
    query: "",
    augments: []
  },

  onLoad() {
    this._refresh();
  },

  _refresh() {
    const rar = this.data.activeRar;
    const q = String(this.data.query || "").trim().toLowerCase();
    const list = (catalog.augments || [])
      .filter(a => {
        if (rar !== "all" && a.rarity !== rar) return false;
        if (!q) return true;
        return (a.name || "").toLowerCase().includes(q) || (a.desc || "").toLowerCase().includes(q);
      })
      .slice(0, 60)
      .map(a => ({
        id: String(a.id),
        name: a.name,
        desc: a.desc || "局内强化符文",
        rarityLabel: RAR_CN[a.rarity] || a.rarity,
        rarityClass: a.rarity === "prismatic" ? "pill-prism" : a.rarity === "gold" ? "pill-gold" : "pill-silver"
      }));
    this.setData({ augments: list });
  },

  onSearch(e) {
    this.setData({ query: e.detail.value || "" }, () => this._refresh());
  },

  onRarTap(e) {
    this.setData({ activeRar: e.currentTarget.dataset.rar || "all" }, () => this._refresh());
  }
});
