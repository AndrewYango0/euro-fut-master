const cloudData = require('../../services/cloudDataService');
const userStore = require('../../services/userStore');
const {
  getRarityMeta,
  getAttributeLabels,
  formatPrimaryName,
} = require('../../utils/cardTheme');

function drawRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

Page({
  data: {
    loading: true,
    card: null,
    rarityMeta: null,
    primaryName: '',
    attrRows: [],
    historyPoints: [],
    footZh: '右脚',
    weakStars: '',
    skillStars: '',
    isFav: false,
    inPk: false,
    exporting: false,
  },

  cardId: '',
  month: '',

  onLoad(options) {
    this.cardId = decodeURIComponent((options && options.id) || '');
    this.month = decodeURIComponent(
      (options && options.month) || getApp().globalData.activeMonth || ''
    );
    this.loadDetail();
  },

  async loadDetail() {
    this.setData({ loading: true });
    const card = await cloudData.getCardById(this.cardId, this.month);
    if (!card) {
      this.setData({ loading: false, card: null });
      return;
    }

    const rarityMeta = getRarityMeta(card.rarity);
    const labels = getAttributeLabels(card);
    const attrs = card.attributes || {};
    const deltas = card.attributeDeltas || {};
    const attrRows = labels.map((lb) => {
      const val = attrs[lb.key] || 70;
      const d = deltas[lb.key] || 0;
      let barColor = '#38BDF8';
      if (val >= 88) barColor = '#F59E0B';
      else if (val >= 80) barColor = '#10B981';
      else if (val < 65) barColor = '#64748B';
      return {
        code: lb.code,
        zh: lb.zh,
        val,
        delta: d,
        pct: Math.max(12, Math.min(100, val)),
        barColor,
      };
    });

    const hist = Array.isArray(card.history) ? card.history : [];
    const historyPoints = hist.map((h) => ({
      ...h,
      barHeight: Math.max(28, Math.min(160, (h.ovr - 55) * 3.4)),
    }));

    const primaryName = formatPrimaryName(card);
    wx.setNavigationBarTitle({
      title: `${primaryName} · 能力档案`,
    });

    const wf = Math.max(1, Math.min(5, Number(card.weakFoot || 3)));
    const sm = Math.max(1, Math.min(5, Number(card.skillMoves || 3)));

    this.setData({
      loading: false,
      card,
      rarityMeta,
      primaryName,
      attrRows,
      historyPoints,
      footZh: card.preferredFoot === 'Left' ? '左脚' : '右脚',
      weakStars: '★'.repeat(wf) + '☆'.repeat(5 - wf),
      skillStars: '★'.repeat(sm) + '☆'.repeat(5 - sm),
      isFav: userStore.isFavoriteCard(card.id),
      inPk: userStore.isInPk(card.id),
    });
  },

  onToggleFav() {
    if (!this.data.card) return;
    const added = userStore.toggleFavoriteCard(this.data.card.id);
    this.setData({ isFav: added });
    wx.showToast({ title: added ? '已加入收藏夹' : '已取消收藏', icon: 'none' });
  },

  onTogglePk() {
    if (!this.data.card) return;
    const res = userStore.togglePkCard(this.data.card.id);
    if (!res.ok) {
      wx.showToast({ title: res.reason, icon: 'none' });
      return;
    }
    this.setData({ inPk: res.inPk });
    wx.showToast({ title: res.inPk ? '已加入六维对比台' : '已移出对比台', icon: 'none' });
  },

  onJumpClubTactics() {
    const card = this.data.card;
    if (!card || !card.clubId) return;
    getApp().globalData.selectedTacticsClubId = card.clubId;
    wx.switchTab({ url: '/pages/tactics/index' });
  },

  onExportPoster() {
    if (!this.data.card || this.data.exporting) return;
    this.setData({ exporting: true });
    wx.showLoading({ title: '正在绘制高清卡面...' });

    const query = wx.createSelectorQuery().in(this);
    query
      .select('#posterCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        const target = res && res[0];
        if (!target || !target.node) {
          wx.hideLoading();
          this.setData({ exporting: false });
          wx.showToast({ title: '画布初始化失败', icon: 'none' });
          return;
        }

        const canvas = target.node;
        const ctx = canvas.getContext('2d');
        const W = 360;
        const H = 520;
        const scale = 2.5;
        canvas.width = W * scale;
        canvas.height = H * scale;
        ctx.scale(scale, scale);

        const card = this.data.card;
        const meta = this.data.rarityMeta;

        // 1. 深色底图背景
        const bgGrad = ctx.createLinearGradient(0, 0, W, H);
        bgGrad.addColorStop(0, '#070C16');
        bgGrad.addColorStop(1, '#10203B');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // 2. 中心八档金属渐变球探卡主体
        const cx = 24;
        const cy = 24;
        const cw = W - 48;
        const ch = H - 78;

        const cardGrad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
        cardGrad.addColorStop(0, meta.canvasStops[0]);
        cardGrad.addColorStop(0.52, meta.canvasStops[1]);
        cardGrad.addColorStop(1, meta.canvasStops[2]);

        drawRoundRect(ctx, cx, cy, cw, ch, 24);
        ctx.fillStyle = cardGrad;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = meta.canvasBorder;
        ctx.stroke();

        // 3. 顶部等级与月份角标
        ctx.fillStyle = meta.canvasText;
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`${meta.label} · ${card.month || ''}`, cx + 22, cy + 32);

        if (card.ovrDelta) {
          ctx.textAlign = 'right';
          ctx.fillText(
            `本月 ${card.ovrDelta > 0 ? '+' : ''}${card.ovrDelta}`,
            cx + cw - 22,
            cy + 32
          );
        }

        // 4. 左侧大字总评与位置国籍
        ctx.textAlign = 'left';
        ctx.fillStyle = meta.canvasText;
        ctx.font = 'bold 64px sans-serif';
        ctx.fillText(String(card.ovr), cx + 22, cy + 108);

        ctx.font = 'bold 22px sans-serif';
        ctx.fillText(card.position, cx + 24, cy + 138);

        ctx.font = '14px sans-serif';
        ctx.fillStyle = meta.canvasSub;
        ctx.fillText(`${card.nationality} · ${card.leagueName}`, cx + 24, cy + 162);

        // 5. 右侧自绘俱乐部盾牌与球衣号码徽章
        const bx = cx + cw - 118;
        const by = cy + 56;
        drawRoundRect(ctx, bx, by, 92, 106, 24);
        ctx.fillStyle = card.clubColor || '#1E293B';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.65)';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 30px sans-serif';
        const numText =
          card.role === 'coach'
            ? '主帅'
            : card.jersey
            ? `#${card.jersey}`
            : card.position;
        ctx.fillText(numText, bx + 46, by + 52);

        ctx.font = 'bold 15px sans-serif';
        ctx.fillText(card.clubBadge || card.clubNameZh.slice(0, 2), bx + 46, by + 84);

        // 6. 中部双语姓名铭牌
        ctx.strokeStyle = meta.isLightBg ? 'rgba(28,10,0,0.22)' : 'rgba(255,255,255,0.24)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx + 20, cy + 186);
        ctx.lineTo(cx + cw - 20, cy + 186);
        ctx.moveTo(cx + 20, cy + 248);
        ctx.lineTo(cx + cw - 20, cy + 248);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = meta.canvasText;
        ctx.font = 'bold 26px sans-serif';
        ctx.fillText(this.data.primaryName, cx + cw / 2, cy + 216);

        ctx.fillStyle = meta.canvasSub;
        ctx.font = '13px sans-serif';
        ctx.fillText(`${card.name} · ${card.clubNameZh}`, cx + cw / 2, cy + 238);

        // 7. 六维属性双列排布
        const rows = this.data.attrRows;
        rows.forEach((attr, idx) => {
          const col = idx % 2;
          const row = Math.floor(idx / 2);
          const ax = col === 0 ? cx + 28 : cx + cw / 2 + 12;
          const ay = cy + 282 + row * 38;

          drawRoundRect(ctx, ax - 8, ay - 20, cw / 2 - 32, 30, 8);
          ctx.fillStyle = meta.isLightBg
            ? 'rgba(255,255,255,0.28)'
            : 'rgba(0,0,0,0.22)';
          ctx.fill();

          ctx.textAlign = 'left';
          ctx.fillStyle = meta.canvasSub;
          ctx.font = 'bold 14px sans-serif';
          ctx.fillText(`${attr.zh} ${attr.code}`, ax, ay);

          ctx.textAlign = 'right';
          ctx.fillStyle = meta.canvasText;
          ctx.font = 'bold 18px sans-serif';
          ctx.fillText(String(attr.val), ax + cw / 2 - 48, ay + 1);
        });

        // 8. 技术特点标签行
        const styles = (card.playStyles || []).slice(0, 3);
        ctx.textAlign = 'center';
        ctx.fillStyle = meta.canvasText;
        ctx.font = 'bold 13px sans-serif';
        const tagLine = styles.length
          ? `技术特点：${styles.join(' · ')}`
          : `当月状态指数：${card.formScore} 分`;
        ctx.fillText(tagLine, cx + cw / 2, cy + 414);

        // 9. 底部水印签名
        ctx.fillStyle = '#94A3B8';
        ctx.font = '12px sans-serif';
        ctx.fillText('绿茵战术图鉴 · 五大联赛球探六维能力档案', W / 2, H - 22);

        wx.canvasToTempFilePath({
          canvas,
          destWidth: W * scale,
          destHeight: H * scale,
          fileType: 'png',
          success: (tmpRes) => {
            wx.hideLoading();
            this.setData({ exporting: false });
            this.saveOrPreviewImage(tmpRes.tempFilePath);
          },
          fail: () => {
            wx.hideLoading();
            this.setData({ exporting: false });
            wx.showToast({ title: '生成图片失败', icon: 'none' });
          },
        });
      });
  },

  saveOrPreviewImage(filePath) {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: '高清卡面已存入相册', icon: 'success' });
      },
      fail: () => {
        // 若用户未授权相册或在开发者工具模拟器中，直接唤起大图预览支持长按保存/发送好友
        wx.previewImage({
          current: filePath,
          urls: [filePath],
        });
      },
    });
  },

  onShareAppMessage() {
    const card = this.data.card;
    return {
      title: card
        ? `${this.data.primaryName} (${card.ovr}) · 六维球探能力档案`
        : '绿茵战术图鉴 · 球探能力档案',
      path: `/pages/card-detail/index?id=${encodeURIComponent(this.cardId)}&month=${encodeURIComponent(
        this.month
      )}`,
    };
  },
});
