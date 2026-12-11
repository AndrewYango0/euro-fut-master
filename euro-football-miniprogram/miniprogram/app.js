const cloudConfig = require('./config/cloudConfig');
const userStore = require('./services/userStore');

App({
  globalData: {
    cloudReady: false,
    cloudEnvId: '',
    activeMonth: '',
    selectedTacticsClubId: '',
    cardCacheById: {},
  },

  onLaunch() {
    this.initCloudBase();
    userStore.initLocalProfile();
  },

  initCloudBase() {
    const envId = (cloudConfig.CLOUD_ENV_ID || '').trim();
    if (!wx.cloud) {
      console.warn('[CloudBase] 当前基础库版本过低，请使用 2.2.3 或以上基础库');
      return;
    }
    if (!envId) {
      // 未填写云环境 ID 时，自动使用本地内置精选脱敏数据包预览，不阻塞界面渲染
      this.globalData.cloudReady = false;
      this.globalData.cloudEnvId = '';
      return;
    }
    try {
      wx.cloud.init({
        env: envId,
        traceUser: true,
      });
      this.globalData.cloudReady = true;
      this.globalData.cloudEnvId = envId;
      // 静默拉取用户云端收藏与对比预设
      userStore.pullProfileFromCloud().catch(() => {});
    } catch (err) {
      console.warn('[CloudBase] 初始化异常，已回退本地预览模式:', err);
      this.globalData.cloudReady = false;
    }
  },
});
