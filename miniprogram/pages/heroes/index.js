const catalog = require("../../utils/catalog.js");

Page({
  data: {
    patch: catalog.meta.patch,
    query: "",
    heroes: (catalog.heroes || []).slice(0, 50)
  },
  onSearch(e) {
    const q = String(e.detail.value || "").trim().toLowerCase();
    const list = (catalog.heroes || []).filter(h =>
      !q || (h.name || "").toLowerCase().includes(q) || (h.nick || "").toLowerCase().includes(q)
    );
    this.setData({ query: q, heroes: list.slice(0, 50) });
  }
});
