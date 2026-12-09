const store = require("./utils/store.js");

App({
  onLaunch() {
    // 只读查询：无账号登录、无用户数据上报、无广告。
    // 启动即可用包内 / 缓存数据，后台静默向服务器检查数据更新。
    store.sync({ force: true });
  },

  onShow() {
    // 回到前台时按间隔检查更新（间隔见 config.js SYNC_INTERVAL_MS）
    store.sync();
  }
});
