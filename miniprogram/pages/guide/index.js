const catalog = require("../../utils/catalog.js");

Page({
  data: {
    meta: catalog.meta,
    compliance: catalog.compliance || []
  },
  copyDownload() {
    wx.setClipboardData({ data: this.data.meta.release_url });
  }
});
