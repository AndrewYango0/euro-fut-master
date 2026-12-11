const cloudData = require('../../services/cloudDataService');
const userStore = require('../../services/userStore');
const { LEAGUES } = require('../../utils/cardTheme');

Page({
  data: {
    loading: true,
    activeTab: 'stars', // 'stars' | 'boards' | 'roster'
    boardType: 'risers', // 'risers' | 'contributors' | 'coaches'
    rosterType: 'injury', // 'injury' | 'suspension'
    leagues: LEAGUES,
    activeLeague: 'all',
    activeMonth: '',
    overview: null,
    starPlayers: [],
    starCoaches: [],
    inFormCards: [],
    boardRows: [],
    rosterRows: [],
    favMap: {},
    pkMap: {},
  },

  rawOverview: null,

  onLoad() {
    this.loadOverview(false);
  },

  onShow() {
    this.syncFlags();
    const appMonth = getApp().globalData.activeMonth;
    if (appMonth && this.data.activeMonth && appMonth !== this.data.activeMonth) {
      this.loadOverview(false);
    }
  },

  async onPullDownRefresh() {
    await this.loadOverview(true);
    wx.stopPullDownRefresh();
  },

  syncFlags() {
    const profile = userStore.getProfile();
    const favMap = {};
    const pkMap = {};
    profile.favoriteCardIds.forEach((id) => (favMap[id] = true));
    profile.pkCardIds.forEach((id) => (pkMap[id] = true));
    this.setData({ favMap, pkMap });
  },

  async loadOverview(forceRefresh) {
    this.setData({ loading: true });
    const manifestRes = await cloudData.loadManifest(forceRefresh);
    const activeMonth =
      getApp().globalData.activeMonth ||
      (manifestRes.data && manifestRes.data.latestMonth) ||
      '';
    const ovRes = await cloudData.loadMonthOverview(activeMonth, forceRefresh);
    this.rawOverview = ovRes.data || {};
    this.setData({
      loading: false,
      activeMonth: this.rawOverview.month || activeMonth,
      overview: this.rawOverview,
    });
    this.syncFlags();
    this.recomputeViews();
  },

  filterByLeague(list) {
    const lid = this.data.activeLeague;
    if (!Array.isArray(list)) return [];
    if (!lid || lid === 'all') return list;
    return list.filter((c) => c.leagueId === lid);
  },

  recomputeViews() {
    const ov = this.rawOverview || {};
    const starPlayers = this.filterByLeague(ov.starPlayers);
    const starCoaches = this.filterByLeague(ov.starCoaches);
    const inFormCards = this.filterByLeague(ov.inFormCards).slice(0, 12);

    let boardSource = ov.topRisers || [];
    if (this.data.boardType === 'contributors') {
      boardSource = ov.topContributors || [];
    } else if (this.data.boardType === 'coaches') {
      boardSource = ov.topCoaches || [];
    }
    const boardRows = this.filterByLeague(boardSource).map((c, idx) => {
      const ps = c.playerStats || {};
      const cr = c.coachRecord || {};
      let metricMain = `${c.ovrDelta > 0 ? '+' : ''}${c.ovrDelta}`;
      let metricSub = `当前总评 ${c.ovr}`;
      if (this.data.boardType === 'contributors') {
        const ga = (ps.goals || 0) + (ps.assists || 0);
        metricMain = `${ga} 造球`;
        metricSub = `${ps.goals || 0}球 ${ps.assists || 0}助`;
      } else if (this.data.boardType === 'coaches') {
        metricMain = `${c.formScore} 分`;
        metricSub = `${cr.wins || 0}胜${cr.draws || 0}平${cr.losses || 0}负`;
      }
      return {
        ...c,
        rankNum: idx + 1,
        displayName: c.nameZh || c.shortName || c.name,
        metricMain,
        metricSub,
      };
    });

    const rawRoster =
      this.data.rosterType === 'injury' ? ov.injuryList || [] : ov.suspensionList || [];
    const rosterRows = this.filterByLeague(rawRoster).map((c) => {
      const rs = c.rosterStatus || {};
      let badge = '';
      let detail = '';
      let isCritical = false;
      if (this.data.rosterType === 'injury') {
        isCritical = rs.availability === 'injured';
        badge = isCritical ? '确认伤缺' : '出战存疑';
        const parts = [];
        if (rs.injuryType) parts.push(rs.injuryType);
        if (rs.expectedReturn) parts.push(`预计复出: ${rs.expectedReturn}`);
        if (rs.playChance != null) parts.push(`出场率 ${rs.playChance}%`);
        detail = parts.join(' · ') || '体能恢复评估中';
      } else {
        isCritical = Boolean(rs.isSuspended);
        badge = isCritical ? '本轮停赛' : `差${rs.cardsToBan || 1}黄停赛`;
        const parts = [`本季 ${rs.seasonYellows || 0}黄 ${rs.seasonReds || 0}红`];
        if (rs.suspensionReason) parts.push(rs.suspensionReason);
        else parts.push(`累计 ${rs.nextBanThreshold || 5} 黄触发停赛`);
        detail = parts.join(' · ');
      }
      return {
        ...c,
        displayName: c.nameZh || c.shortName || c.name,
        badge,
        detail,
        isCritical,
      };
    });

    this.setData({
      starPlayers,
      starCoaches,
      inFormCards,
      boardRows,
      rosterRows,
    });
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
    this.recomputeViews();
  },

  onSelectLeague(e) {
    const lid = e.currentTarget.dataset.id;
    if (!lid || lid === this.data.activeLeague) return;
    this.setData({ activeLeague: lid });
    this.recomputeViews();
  },

  onSwitchBoard(e) {
    const type = e.currentTarget.dataset.type;
    if (!type || type === this.data.boardType) return;
    this.setData({ boardType: type });
    this.recomputeViews();
  },

  onSwitchRoster(e) {
    const type = e.currentTarget.dataset.type;
    if (!type || type === this.data.rosterType) return;
    this.setData({ rosterType: type });
    this.recomputeViews();
  },

  onOpenCard(e) {
    const card = (e.detail && e.detail.card) || e.currentTarget.dataset.card;
    const id = (card && card.id) || e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({
      url: `/pages/card-detail/index?id=${encodeURIComponent(id)}&month=${encodeURIComponent(
        this.data.activeMonth
      )}`,
    });
  },

  onToggleFav(e) {
    const cardId = e.detail && e.detail.cardId;
    const added = userStore.toggleFavoriteCard(cardId);
    this.syncFlags();
    wx.showToast({ title: added ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  onTogglePk(e) {
    const cardId = e.detail && e.detail.cardId;
    const res = userStore.togglePkCard(cardId);
    if (!res.ok) {
      wx.showToast({ title: res.reason, icon: 'none' });
      return;
    }
    this.syncFlags();
    wx.showToast({ title: res.inPk ? '已加入对比台' : '已移出对比', icon: 'none' });
  },

  onShareAppMessage() {
    return {
      title: `${this.data.activeMonth} 五大联赛月度之星与伤停追踪`,
      path: '/pages/trends/index',
    };
  },
});
