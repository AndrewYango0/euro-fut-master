const { getRarityMeta, getAttributeLabels, formatPrimaryName } = require('../../utils/cardTheme');

Component({
  properties: {
    card: {
      type: Object,
      value: null,
    },
    isFav: {
      type: Boolean,
      value: false,
    },
    inPk: {
      type: Boolean,
      value: false,
    },
    showActions: {
      type: Boolean,
      value: true,
    },
  },

  data: {
    skinClass: 'card-skin-gold_common',
    shortTag: 'GOLD',
    isLightBg: true,
    primaryName: '',
    subName: '',
    attrItems: [],
    statusText: '',
    statusType: '',
  },

  observers: {
    card(card) {
      if (!card || !card.id) return;
      const meta = getRarityMeta(card.rarity);
      const labels = getAttributeLabels(card);
      const attrs = card.attributes || {};
      const attrItems = labels.map((lb) => ({
        code: lb.code,
        zh: lb.zh,
        val: attrs[lb.key] || 70,
      }));

      const rs = card.rosterStatus || {};
      let statusText = '';
      let statusType = '';
      if (rs.isSuspended) {
        statusText = '本轮停赛';
        statusType = 'danger';
      } else if (rs.availability === 'injured') {
        statusText = rs.injuryType ? `伤缺·${rs.injuryType.slice(0, 4)}` : '确认伤缺';
        statusType = 'danger';
      } else if (rs.availability === 'doubtful') {
        statusText = '出战存疑';
        statusType = 'warn';
      } else if (rs.yellowWarning) {
        statusText = '差1黄停赛';
        statusType = 'warn';
      }

      const zh = (card.nameZh || '').trim();
      const en = (card.shortName || card.name || '').trim();

      this.setData({
        skinClass: meta.skinClass,
        shortTag: meta.shortTag,
        isLightBg: meta.isLightBg,
        primaryName: formatPrimaryName(card),
        subName: zh && en && zh !== en ? en : card.clubNameZh || '',
        attrItems,
        statusText,
        statusType,
      });
    },
  },

  methods: {
    onTapCard() {
      const card = this.data.card;
      if (!card || !card.id) return;
      this.triggerEvent('select', { card });
    },

    onTapFav() {
      const card = this.data.card;
      if (!card || !card.id) return;
      this.triggerEvent('togglefav', { cardId: card.id, card });
    },

    onTapPk() {
      const card = this.data.card;
      if (!card || !card.id) return;
      this.triggerEvent('togglepk', { cardId: card.id, card });
    },
  },
});
