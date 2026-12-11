const cloudData = require('../../services/cloudDataService');
const userStore = require('../../services/userStore');
const { LEAGUES } = require('../../utils/cardTheme');

const PAGE_SIZE = 20;

const POS_FILTERS = [
  { id: 'ALL', label: '全部角色' },
  { id: 'FWD', label: '前锋' },
  { id: 'MID', label: '中场' },
  { id: 'DEF', label: '后卫' },
  { id: 'GK', label: '门将' },
  { id: 'COACH', label: '主教练' },
];

const RARITY_OPTIONS = [
  { id: 'all', label: '全部等级' },
  { id: 'potm', label: '月度之星(紫金)' },
  { id: 'totw', label: '高光状态(黑金)' },
  { id: 'gold_rare', label: '精英闪金卡' },
  { id: 'gold_common', label: '常规金卡' },
  { id: 'coach_elite', label: '殿堂名帅卡' },
];

const SORT_OPTIONS = [
  { id: 'ovr', label: '按总评高低' },
  { id: 'delta', label: '按本月涨幅' },
  { id: 'form', label: '按状态指数' },
  { id: 's1', label: '按速度/战术' },
  { id: 's2', label: '按射门/进攻' },
  { id: 's3', label: '按传球/防线' },
  { id: 's5', label: '按防守/临场' },
];

Page({
  data: {
    loading: true,
    dataMode: 'preview',
    months: [],
    monthIndex: 0,
    activeMonth: '',
    leagues: LEAGUES,
    activeLeague: 'eng.1',
    posFilters: POS_FILTERS,
    activePos: 'ALL',
    rarityOptions: RARITY_OPTIONS,
    rarityIndex: 0,
    sortOptions: SORT_OPTIONS,
    sortIndex: 0,
    keyword: '',
    totalMatched: 0,
    visibleCards: [],
    hasMore: false,
    favMap: {},
    pkMap: {},
    pkCount: 0,
  },

  allCardsPool: [],
  filteredPool: [],
  currentLimit: PAGE_SIZE,

  onLoad() {
    this.bootstrap();
  },

  onShow() {
    this.syncUserFlags();
  },

  async onPullDownRefresh() {
    await this.reloadCurrentShard(true);
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (!this.data.hasMore) return;
    this.currentLimit += PAGE_SIZE;
    this.sliceVisible();
  },

  syncUserFlags() {
    const profile = userStore.getProfile();
    const favMap = {};
    const pkMap = {};
    profile.favoriteCardIds.forEach((id) => {
      favMap[id] = true;
    });
    profile.pkCardIds.forEach((id) => {
      pkMap[id] = true;
    });
    this.setData({
      favMap,
      pkMap,
      pkCount: profile.pkCardIds.length,
    });
  },

  async bootstrap() {
    this.setData({ loading: true });
    const manifestRes = await cloudData.loadManifest(false);
    const manifest = manifestRes.data || {};
    const months = manifest.availableMonths || [];
    const activeMonth = manifest.latestMonth || (months[0] && months[0].month) || '';
    getApp().globalData.activeMonth = activeMonth;

    this.setData({
      months,
      monthIndex: 0,
      activeMonth,
      dataMode: manifestRes.mode,
    });

    this.syncUserFlags();
    await this.reloadCurrentShard(false);
  },

  async reloadCurrentShard(forceRefresh) {
    this.setData({ loading: true });
    const res = await cloudData.loadLeagueCardsShard(
      this.data.activeMonth,
      this.data.activeLeague,
      forceRefresh
    );
    this.allCardsPool = (res.data && res.data.cards) || [];
    this.setData({
      loading: false,
      dataMode: res.mode,
    });
    this.applyFilters();
  },

  applyFilters() {
    const kw = (this.data.keyword || '').trim().toLowerCase();
    const pos = this.data.activePos;
    const rarityId = RARITY_OPTIONS[this.data.rarityIndex].id;
    const sortId = SORT_OPTIONS[this.data.sortIndex].id;

    const list = this.allCardsPool.filter((c) => {
      if (pos !== 'ALL' && c.positionGroup !== pos) return false;
      if (rarityId !== 'all' && c.rarity !== rarityId) return false;
      if (kw) {
        const hay = [
          c.name,
          c.nameZh,
          c.shortName,
          c.clubNameZh,
          c.clubName,
          c.nationality,
          c.position,
          ...(c.playStyles || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortId === 'delta') {
        return (b.ovrDelta || 0) - (a.ovrDelta || 0) || b.ovr - a.ovr;
      }
      if (sortId === 'form') {
        return (b.formScore || 0) - (a.formScore || 0) || b.ovr - a.ovr;
      }
      if (sortId.startsWith('s')) {
        const av = (a.attributes && a.attributes[sortId]) || 0;
        const bv = (b.attributes && b.attributes[sortId]) || 0;
        return bv - av || b.ovr - a.ovr;
      }
      return b.ovr - a.ovr || (b.formScore || 0) - (a.formScore || 0);
    });

    this.filteredPool = list;
    this.currentLimit = PAGE_SIZE;
    this.sliceVisible();
  },

  sliceVisible() {
    const sliced = this.filteredPool.slice(0, this.currentLimit);
    this.setData({
      totalMatched: this.filteredPool.length,
      visibleCards: sliced,
      hasMore: this.filteredPool.length > sliced.length,
    });
  },

  onMonthChange(e) {
    const idx = Number(e.detail.value) || 0;
    const picked = this.data.months[idx];
    if (!picked) return;
    getApp().globalData.activeMonth = picked.month;
    this.setData({
      monthIndex: idx,
      activeMonth: picked.month,
    });
    this.reloadCurrentShard(false);
  },

  onSelectLeague(e) {
    const lid = e.currentTarget.dataset.id;
    if (!lid || lid === this.data.activeLeague) return;
    this.setData({ activeLeague: lid });
    this.reloadCurrentShard(false);
  },

  onSelectPos(e) {
    const pos = e.currentTarget.dataset.id;
    if (!pos || pos === this.data.activePos) return;
    this.setData({ activePos: pos });
    this.applyFilters();
  },

  onRarityChange(e) {
    this.setData({ rarityIndex: Number(e.detail.value) || 0 });
    this.applyFilters();
  },

  onSortChange(e) {
    this.setData({ sortIndex: Number(e.detail.value) || 0 });
    this.applyFilters();
  },

  onKeywordInput(e) {
    this.setData({ keyword: e.detail.value || '' });
    this.applyFilters();
  },

  onClearKeyword() {
    this.setData({ keyword: '' });
    this.applyFilters();
  },

  onOpenCardDetail(e) {
    const card = e.detail && e.detail.card;
    if (!card) return;
    wx.navigateTo({
      url: `/pages/card-detail/index?id=${encodeURIComponent(card.id)}&month=${encodeURIComponent(
        this.data.activeMonth
      )}`,
    });
  },

  onToggleFav(e) {
    const cardId = e.detail && e.detail.cardId;
    const added = userStore.toggleFavoriteCard(cardId);
    this.syncUserFlags();
    wx.showToast({
      title: added ? '已加入球探收藏' : '已取消收藏',
      icon: 'none',
    });
  },

  onTogglePk(e) {
    const cardId = e.detail && e.detail.cardId;
    const res = userStore.togglePkCard(cardId);
    if (!res.ok) {
      wx.showToast({ title: res.reason || '对比槽位已满', icon: 'none' });
      return;
    }
    this.syncUserFlags();
    wx.showToast({
      title: res.inPk ? '已加入六维对比台' : '已移出对比台',
      icon: 'none',
    });
  },

  onJumpToPk() {
    wx.switchTab({ url: '/pages/pk/index' });
  },

  onTapCloudGuide() {
    const isLive = this.data.dataMode === 'cloud';
    wx.showModal({
      title: isLive ? '微信云开发已直连' : '微信云开发接入提示',
      content: isLive
        ? '当前正在从微信云存储实时按需加载五大联赛 3100+ 完整球探卡分片，并支持微信身份无感云收藏。'
        : '当前运行于内置精选脱敏数据包（秒开免配）。如需解锁全部 96 队 3100+ 完整球员分片，只需在 miniprogram/config/cloudConfig.js 填入云开发环境 ID 并上传 cloud-data 目录至云存储。',
      showCancel: false,
      confirmText: '知道了',
    });
  },

  onShareAppMessage() {
    return {
      title: '绿茵战术图鉴 · 五大联赛球员六维能力与战术沙盘',
      path: '/pages/explorer/index',
    };
  },
});
