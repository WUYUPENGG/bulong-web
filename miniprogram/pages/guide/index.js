const catalog = require("../../utils/catalog.js");
const { apiBase } = require("../../config.js");

Page({
  data: {
    meta: catalog.meta,
    wanMatches: Math.floor((catalog.meta.total_matches || 8400000) / 10000),
    compliance: catalog.compliance || []
  },

  copyDownload() {
    // 优先给官网的安装包直链（NAS 直出，不走 GitHub）；老数据里没有 download 时退回 Release 页
    const dl = this.data.meta.download;
    const url = dl && dl.url ? apiBase() + dl.url : this.data.meta.release_url;
    wx.setClipboardData({
      data: url,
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
