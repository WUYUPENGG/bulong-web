const catalog = require("../../utils/catalog.js");

Page({
  data: {
    augments: (catalog.augments || []).slice(0, 60)
  },
  onSearch(e) {
    const q = String(e.detail.value || "").trim().toLowerCase();
    const list = (catalog.augments || []).filter(a =>
      !q || (a.name || "").toLowerCase().includes(q) || (a.desc || "").toLowerCase().includes(q)
    );
    this.setData({ augments: list.slice(0, 60) });
  }
});
