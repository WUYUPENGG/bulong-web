const catalog = require("../../utils/catalog.js");
const { BUCKET_CN, fmtGames, fmtPct } = require("../../utils/format.js");

const MODE_TABS = [
  { key: "scenarios", label: "针对场景" },
  { key: "recipes", label: "装备与合成" },
  { key: "traps", label: "避坑提醒" }
];

Page({
  data: {
    modeTabs: MODE_TABS,
    mode: "scenarios",
    query: "",
    wanMatches: Math.floor((catalog.meta.total_matches || 8400000) / 10000),
    disclaimer: catalog.knowledge.disclaimer,
    scenarios: [],
    recipes: [],
    traps: []
  },

  onLoad() {
    this._refresh();
  },

  _refresh() {
    const q = String(this.data.query || "").trim().toLowerCase();
    const kb = catalog.knowledge || {};

    const scenarios = Object.values(kb.counter_scenarios || {})
      .filter(sc => !q || (sc.label || "").toLowerCase().includes(q) || (sc.advice || "").toLowerCase().includes(q) || JSON.stringify(sc.items_by_role || {}).toLowerCase().includes(q))
      .map(sc => {
        const items = [];
        Object.entries(sc.items_by_role || {}).forEach(([rk, arr]) => {
          (arr || []).forEach(it => {
            items.push({
              key: `${rk}_${it.item_id}`,
              name: it.name,
              roleLabel: BUCKET_CN[rk] || rk,
              note: it.note || "",
              priceText: it.price ? `${it.price}g` : "",
              isComp: it.stage === "component"
            });
          });
        });
        return {
          label: sc.label,
          advice: (sc.advice || "").replace(/（(\d+g)）/g, " $1 "),
          items
        };
      });

    const recipes = (catalog.items || [])
      .filter(it => !q || (it.name || "").toLowerCase().includes(q) || (it.from || []).some(f => (f.name || "").toLowerCase().includes(q)))
      .slice(0, 60)
      .map(it => ({
        id: String(it.id),
        name: it.name,
        priceText: `${it.price}g`,
        recipeText: (it.from || []).length ? "合成路径：" + it.from.map(f => `${f.name}(${f.price}g)`).join(" + ") : "基础件 / 独立成品"
      }));

    const traps = (kb.trap_items || [])
      .filter(t => !q || (t.name || "").toLowerCase().includes(q))
      .map(t => ({
        item_id: String(t.item_id),
        name: t.name,
        priceText: `${t.price}g`,
        winText: fmtPct(t.win),
        gamesText: fmtGames(t.games)
      }));

    this.setData({ scenarios, recipes, traps });
  },

  onSearch(e) {
    this.setData({ query: e.detail.value || "" }, () => this._refresh());
  },

  onModeTap(e) {
    this.setData({ mode: e.currentTarget.dataset.mode || "scenarios" });
  }
});
