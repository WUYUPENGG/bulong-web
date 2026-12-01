const catalog = require("../../utils/catalog.js");

Page({
  data: {
    disclaimer: catalog.knowledge.disclaimer,
    scenarios: Object.values(catalog.knowledge.counter_scenarios || {}),
    traps: catalog.knowledge.trap_items || []
  }
});
