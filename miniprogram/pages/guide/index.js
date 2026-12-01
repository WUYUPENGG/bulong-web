const catalog = require("../../utils/catalog.js");

Page({
  data: {
    meta: catalog.meta,
    wanMatches: Math.floor((catalog.meta.total_matches || 8400000) / 10000),
    compliance: catalog.compliance || []
  },

  copyDownload() {
    wx.setClipboardData({
      data: this.data.meta.release_url,
      success() {
        wx.showToast({ title: "已复制下载链接", icon: "success" });
      }
    });
  },

  copyIssues() {
    wx.setClipboardData({
      data: this.data.meta.issues_url,
      success() {
        wx.showToast({ title: "已复制反馈地址", icon: "success" });
      }
    });
  }
});
