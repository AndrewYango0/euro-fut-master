const cloudData = require('../../services/cloudDataService');
const userStore = require('../../services/userStore');
const cloudConfig = require('../../config/cloudConfig');
const { getAttributeLabels, formatPrimaryName } = require('../../utils/cardTheme');

const SERIES_COLORS = [
  { stroke: '#F59E0B', fill: 'rgba(245, 158, 11, 0.24)', tag: 'amber' },
  { stroke: '#10B981', fill: 'rgba(16, 185, 129, 0.24)', tag: 'emerald' },
  { stroke: '#38BDF8', fill: 'rgba(56, 189, 248, 0.24)', tag: 'sky' },
];

Page({
  data: {
    activeTab: 'pk', // 'pk' | 'favs'
    pkCards: [],
    favCards: [],
    compareRows: [],
    cloudEnabled: false,
    syncing: false,
  },

  activeMonth: '',

  onShow() {
    this.refreshData();
  },

  async refreshData() {
    const manifestRes = await cloudData.loadManifest(false);
    this.activeMonth =
      getApp().globalData.activeMonth ||
      (manifestRes.data && manifestRes.data.latestMonth) ||
      '';
    const profile = userStore.getProfile();
    const cloudEnabled = Boolean((cloudConfig.CLOUD_ENV_ID || '').trim());

    const [pkRaw, favRaw] = await Promise.all([
      cloudData.getCardsByIds(profile.pkCardIds, this.activeMonth),
      cloudData.getCardsByIds(profile.favoriteCardIds, this.activeMonth),
    ]);

    const pkCards = pkRaw.map((c, idx) => ({
      ...c,
      shortLabel: formatPrimaryName(c),
      seriesColor: SERIES_COLORS[idx % SERIES_COLORS.length].stroke,
    }));

    const compareRows = this.buildCompareRows(pkCards);

    this.setData(
      {
        pkCards,
        favCards: favRaw,
        compareRows,
        cloudEnabled,
      },
      () => {
        if (this.data.activeTab === 'pk' && pkCards.length > 0) {
          setTimeout(() => this.drawRadarCanvas(), 60);
        }
      }
    );
  },

  buildCompareRows(pkCards) {
    if (!pkCards.length) return [];
    const labels = getAttributeLabels(pkCards[0]);
    const rows = [
      {
        label: '综合总评 OVR',
        vals: pkCards.map((c) => c.ovr),
      },
      {
        label: '当月状态分',
        vals: pkCards.map((c) => c.formScore || 70),
      },
      ...labels.map((lb) => ({
        label: `${lb.zh} ${lb.code}`,
        vals: pkCards.map((c) => (c.attributes && c.attributes[lb.key]) || 70),
      })),
    ];

    return rows.map((r) => {
      const maxVal = Math.max(...r.vals);
      return {
        label: r.label,
        cells: r.vals.map((v, idx) => ({
          val: v,
          pct: Math.max(15, Math.min(100, v)),
          isBest: v === maxVal,
          color: SERIES_COLORS[idx % SERIES_COLORS.length].stroke,
        })),
      };
    });
  },

  drawRadarCanvas() {
    const pkCards = this.data.pkCards;
    if (!pkCards.length) return;

    const query = wx.createSelectorQuery().in(this);
    query
      .select('#pkRadarCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        const target = res && res[0];
        if (!target || !target.node) return;
        const canvas = target.node;
        const ctx = canvas.getContext('2d');
        const sys = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const dpr = sys.pixelRatio || 2;
        const w = target.width || 300;
        const h = target.height || 260;

        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        const cx = w / 2;
        const cy = h / 2 + 4;
        const maxR = Math.min(w, h) * 0.36;
        const labels = getAttributeLabels(pkCards[0]);

        // 绘制 4 层正六边形网格
        for (let lv = 1; lv <= 4; lv++) {
          const r = (maxR * lv) / 4;
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const ang = ((-90 + i * 60) * Math.PI) / 180;
            const px = cx + r * Math.cos(ang);
            const py = cy + r * Math.sin(ang);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.strokeStyle = lv === 4 ? 'rgba(148, 163, 184, 0.38)' : 'rgba(148, 163, 184, 0.16)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // 绘制轴线与六维文字
        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = '#CBD5E1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < 6; i++) {
          const ang = ((-90 + i * 60) * Math.PI) / 180;
          const ax = cx + maxR * Math.cos(ang);
          const ay = cy + maxR * Math.sin(ang);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ax, ay);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
          ctx.stroke();

          const lx = cx + (maxR + 24) * Math.cos(ang);
          const ly = cy + (maxR + 20) * Math.sin(ang);
          ctx.fillText(`${labels[i].zh}`, lx, ly);
        }

        // 叠加最多 3 张角色卡的多边形数据
        pkCards.forEach((card, idx) => {
          const palette = SERIES_COLORS[idx % SERIES_COLORS.length];
          const attrs = card.attributes || {};
          const pts = [];
          for (let i = 0; i < 6; i++) {
            const raw = Number(attrs[labels[i].key] || 70);
            const norm = Math.max(0.18, Math.min(1.0, (raw - 30) / 70));
            const r = maxR * norm;
            const ang = ((-90 + i * 60) * Math.PI) / 180;
            pts.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
          }

          ctx.beginPath();
          pts.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
          ctx.fillStyle = palette.fill;
          ctx.fill();
          ctx.strokeStyle = palette.stroke;
          ctx.lineWidth = 2.2;
          ctx.stroke();

          pts.forEach(([px, py]) => {
            ctx.beginPath();
            ctx.arc(px, py, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = palette.stroke;
            ctx.fill();
          });
        });
      });
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab }, () => {
      if (tab === 'pk' && this.data.pkCards.length) {
        setTimeout(() => this.drawRadarCanvas(), 60);
      }
    });
  },

  async onLoadDemoPk() {
    const ovRes = await cloudData.loadMonthOverview(this.activeMonth, false);
    const stars = (ovRes.data && ovRes.data.starPlayers) || [];
    const demoIds = stars.slice(0, 2).map((c) => c.id);
    if (!demoIds.length) return;
    userStore.clearPkCards();
    demoIds.forEach((id) => userStore.togglePkCard(id));
    await this.refreshData();
    wx.showToast({ title: '已载入月度之星示范对比', icon: 'none' });
  },

  onRemovePkCard(e) {
    const id = e.currentTarget.dataset.id;
    userStore.togglePkCard(id);
    this.refreshData();
  },

  onClearPk() {
    userStore.clearPkCards();
    this.refreshData();
  },

  onGoExplorer() {
    wx.switchTab({ url: '/pages/explorer/index' });
  },

  onOpenCard(e) {
    const card = (e.detail && e.detail.card) || null;
    const id = (card && card.id) || e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({
      url: `/pages/card-detail/index?id=${encodeURIComponent(id)}&month=${encodeURIComponent(
        this.activeMonth
      )}`,
    });
  },

  onToggleFav(e) {
    const cardId = e.detail && e.detail.cardId;
    userStore.toggleFavoriteCard(cardId);
    this.refreshData();
  },

  onTogglePk(e) {
    const cardId = e.detail && e.detail.cardId;
    const res = userStore.togglePkCard(cardId);
    if (!res.ok) {
      wx.showToast({ title: res.reason, icon: 'none' });
      return;
    }
    this.refreshData();
  },

  async onSyncCloudNow() {
    if (!this.data.cloudEnabled) {
      wx.showModal({
        title: '开启微信云端无感同步',
        content:
          '当前收藏已自动保存在本机。在 miniprogram/config/cloudConfig.js 中填入微信云开发环境 ID 并部署 footballGateway 云函数后，即可按微信身份跨设备自动同步收藏与对比队列（无需输入任何账号密码）。',
        showCancel: false,
      });
      return;
    }
    this.setData({ syncing: true });
    await userStore.pullProfileFromCloud();
    const res = await userStore.pushProfileToCloud();
    this.setData({ syncing: false });
    await this.refreshData();
    wx.showToast({
      title: res.ok ? '已与微信云端同步' : '云函数尚未部署',
      icon: 'none',
    });
  },

  onShareAppMessage() {
    return {
      title: '绿茵战术图鉴 · 球员六维能力雷达同屏对比',
      path: '/pages/pk/index',
    };
  },
});
