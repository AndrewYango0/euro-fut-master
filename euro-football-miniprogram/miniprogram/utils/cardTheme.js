const LEAGUES = [
  { id: 'all', name: '五大联赛', short: '全部', accent: '#F59E0B' },
  { id: 'eng.1', name: '英超', short: '英超', accent: '#A855F7' },
  { id: 'esp.1', name: '西甲', short: '西甲', accent: '#F43F5E' },
  { id: 'ita.1', name: '意甲', short: '意甲', accent: '#38BDF8' },
  { id: 'ger.1', name: '德甲', short: '德甲', accent: '#EF4444' },
  { id: 'fra.1', name: '法甲', short: '法甲', accent: '#10B981' },
];

const RARITY_META = {
  potm: {
    label: '月度之星 · 紫金卡',
    shortTag: 'STAR',
    skinClass: 'card-skin-potm',
    isLightBg: false,
    canvasStops: ['#3B0764', '#701A75', '#B45309'],
    canvasBorder: '#F0ABFC',
    canvasText: '#FEF3C7',
    canvasSub: '#F5D0FE',
  },
  totw: {
    label: '高光状态 · 黑金卡',
    shortTag: 'FORM',
    skinClass: 'card-skin-totw',
    isLightBg: false,
    canvasStops: ['#090D16', '#1E293B', '#422006'],
    canvasBorder: '#FACC15',
    canvasText: '#FDE68A',
    canvasSub: '#CBD5E1',
  },
  gold_rare: {
    label: '精英闪金卡',
    shortTag: 'ELITE',
    skinClass: 'card-skin-gold_rare',
    isLightBg: true,
    canvasStops: ['#FEF08A', '#F59E0B', '#B45309'],
    canvasBorder: '#FEF9C3',
    canvasText: '#291502',
    canvasSub: '#451A03',
  },
  gold_common: {
    label: '常规金卡',
    shortTag: 'GOLD',
    skinClass: 'card-skin-gold_common',
    isLightBg: true,
    canvasStops: ['#FDE68A', '#D97706', '#92400E'],
    canvasBorder: '#FDE047',
    canvasText: '#291502',
    canvasSub: '#451A03',
  },
  silver_rare: {
    label: '锐意银卡',
    shortTag: 'SILVER',
    skinClass: 'card-skin-silver_rare',
    isLightBg: true,
    canvasStops: ['#F1F5F9', '#94A3B8', '#475569'],
    canvasBorder: '#F8FAFC',
    canvasText: '#0F172A',
    canvasSub: '#1E293B',
  },
  bronze_rare: {
    label: '新秀铜卡',
    shortTag: 'BRONZE',
    skinClass: 'card-skin-bronze_rare',
    isLightBg: true,
    canvasStops: ['#FED7AA', '#C2410C', '#7C2D12'],
    canvasBorder: '#FFEDD5',
    canvasText: '#1C0A00',
    canvasSub: '#431407',
  },
  coach_elite: {
    label: '殿堂名帅卡',
    shortTag: 'MASTER',
    skinClass: 'card-skin-coach_elite',
    isLightBg: false,
    canvasStops: ['#082F49', '#0369A1', '#1E1B4B'],
    canvasBorder: '#38BDF8',
    canvasText: '#E0F2FE',
    canvasSub: '#BAE6FD',
  },
  coach_pro: {
    label: '职业主帅卡',
    shortTag: 'COACH',
    skinClass: 'card-skin-coach_pro',
    isLightBg: false,
    canvasStops: ['#1E293B', '#334155', '#0F172A'],
    canvasBorder: '#94A3B8',
    canvasText: '#F1F5F9',
    canvasSub: '#CBD5E1',
  },
};

function getRarityMeta(rarity) {
  return RARITY_META[rarity] || RARITY_META.gold_common;
}

function getAttributeLabels(card) {
  if (!card) {
    return [
      { key: 's1', code: 'PAC', zh: '速度' },
      { key: 's2', code: 'SHO', zh: '射门' },
      { key: 's3', code: 'PAS', zh: '传球' },
      { key: 's4', code: 'DRI', zh: '盘带' },
      { key: 's5', code: 'DEF', zh: '防守' },
      { key: 's6', code: 'PHY', zh: '身体' },
    ];
  }
  if (card.role === 'coach') {
    return [
      { key: 's1', code: 'TAC', zh: '战术' },
      { key: 's2', code: 'ATT', zh: '进攻' },
      { key: 's3', code: 'ORG', zh: '防线' },
      { key: 's4', code: 'MGT', zh: '管理' },
      { key: 's5', code: 'ADP', zh: '临场' },
      { key: 's6', code: 'DEV', zh: '培养' },
    ];
  }
  if (card.isGK) {
    return [
      { key: 's1', code: 'DIV', zh: '扑救' },
      { key: 's2', code: 'HAN', zh: '手型' },
      { key: 's3', code: 'KIC', zh: '开球' },
      { key: 's4', code: 'REF', zh: '反应' },
      { key: 's5', code: 'SPD', zh: '速度' },
      { key: 's6', code: 'POS', zh: '站位' },
    ];
  }
  return [
    { key: 's1', code: 'PAC', zh: '速度' },
    { key: 's2', code: 'SHO', zh: '射门' },
    { key: 's3', code: 'PAS', zh: '传球' },
    { key: 's4', code: 'DRI', zh: '盘带' },
    { key: 's5', code: 'DEF', zh: '防守' },
    { key: 's6', code: 'PHY', zh: '身体' },
  ];
}

function formatDisplayName(card) {
  if (!card) return '';
  const zh = (card.nameZh || '').trim();
  const en = (card.shortName || card.name || '').trim();
  if (zh && en && zh !== en) {
    return `${zh} · ${en}`;
  }
  return zh || en;
}

function formatPrimaryName(card) {
  if (!card) return '';
  const zh = (card.nameZh || '').trim();
  const en = (card.shortName || card.name || '').trim();
  if (zh) return zh;
  return en.replace(/^[A-Z]\.\s+/i, '');
}

module.exports = {
  LEAGUES,
  RARITY_META,
  getRarityMeta,
  getAttributeLabels,
  formatDisplayName,
  formatPrimaryName,
};
