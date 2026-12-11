import { CardRarity, FutCard } from '../types/football';

export interface RarityTheme {
  label: string;
  shortTag: string;
  bgClass: string;
  textPrimary: string;
  textSecondary: string;
  dividerColor: string;
  borderStroke: string;
  glowClass: string;
  badgeBg: string;
}

export const RARITY_THEMES: Record<CardRarity, RarityTheme> = {
  potm: {
    label: 'POTM 月度最佳',
    shortTag: 'POTM',
    bgClass: 'fut-bg-potm',
    textPrimary: 'text-amber-200',
    textSecondary: 'text-fuchsia-200/90',
    dividerColor: 'border-fuchsia-300/40',
    borderStroke: '#f0abfc',
    glowClass: 'shadow-[0_10px_32px_-6px_rgba(217,70,239,0.55)]',
    badgeBg: 'bg-gradient-to-r from-fuchsia-600 to-amber-500 text-white',
  },
  totw: {
    label: 'TOTW 月度黑卡',
    shortTag: 'IF',
    bgClass: 'fut-bg-totw',
    textPrimary: 'text-amber-300',
    textSecondary: 'text-amber-100/85',
    dividerColor: 'border-amber-400/35',
    borderStroke: '#facc15',
    glowClass: 'shadow-[0_10px_30px_-6px_rgba(250,204,21,0.4)]',
    badgeBg: 'bg-amber-400 text-zinc-950',
  },
  gold_rare: {
    label: '闪金球员卡',
    shortTag: 'RARE GOLD',
    bgClass: 'fut-bg-gold-rare',
    textPrimary: 'text-amber-950',
    textSecondary: 'text-amber-950/80',
    dividerColor: 'border-amber-900/30',
    borderStroke: '#fef08a',
    glowClass: 'shadow-[0_10px_26px_-8px_rgba(234,179,8,0.45)]',
    badgeBg: 'bg-amber-950/85 text-amber-200',
  },
  gold_common: {
    label: '普通金卡',
    shortTag: 'GOLD',
    bgClass: 'fut-bg-gold-common',
    textPrimary: 'text-amber-950',
    textSecondary: 'text-amber-950/80',
    dividerColor: 'border-amber-950/25',
    borderStroke: '#fde047',
    glowClass: 'shadow-[0_8px_20px_-8px_rgba(202,138,4,0.3)]',
    badgeBg: 'bg-amber-950/75 text-amber-100',
  },
  silver_rare: {
    label: '闪银球员卡',
    shortTag: 'SILVER',
    bgClass: 'fut-bg-silver-rare',
    textPrimary: 'text-slate-900',
    textSecondary: 'text-slate-800/80',
    dividerColor: 'border-slate-700/25',
    borderStroke: '#f8fafc',
    glowClass: 'shadow-[0_8px_22px_-8px_rgba(148,163,184,0.35)]',
    badgeBg: 'bg-slate-900/80 text-slate-100',
  },
  bronze_rare: {
    label: '铜卡球员',
    shortTag: 'BRONZE',
    bgClass: 'fut-bg-bronze-rare',
    textPrimary: 'text-stone-950',
    textSecondary: 'text-stone-900/80',
    dividerColor: 'border-stone-900/25',
    borderStroke: '#fed7aa',
    glowClass: 'shadow-[0_8px_20px_-8px_rgba(180,83,9,0.35)]',
    badgeBg: 'bg-stone-950/80 text-orange-100',
  },
  coach_elite: {
    label: '传奇名帅卡',
    shortTag: 'ELITE MGR',
    bgClass: 'fut-bg-coach-elite',
    textPrimary: 'text-amber-300',
    textSecondary: 'text-sky-100/90',
    dividerColor: 'border-sky-300/30',
    borderStroke: '#38bdf8',
    glowClass: 'shadow-[0_10px_28px_-6px_rgba(56,189,248,0.4)]',
    badgeBg: 'bg-sky-500 text-slate-950',
  },
  coach_pro: {
    label: '职业主帅卡',
    shortTag: 'MANAGER',
    bgClass: 'fut-bg-coach-pro',
    textPrimary: 'text-slate-100',
    textSecondary: 'text-slate-300',
    dividerColor: 'border-slate-400/25',
    borderStroke: '#94a3b8',
    glowClass: 'shadow-[0_8px_22px_-8px_rgba(100,116,139,0.35)]',
    badgeBg: 'bg-slate-700 text-slate-100',
  },
};

export interface AttributeMeta {
  key: 's1' | 's2' | 's3' | 's4' | 's5' | 's6';
  code: string;
  zh: string;
}

export function getAttributeLabels(card: Pick<FutCard, 'role' | 'isGK'>): AttributeMeta[] {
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

export const LEAGUE_COLORS: Record<string, { badge: string; accent: string }> = {
  'eng.1': { badge: 'bg-purple-600/25 text-purple-300 border-purple-500/40', accent: '#a855f7' },
  'esp.1': { badge: 'bg-rose-600/25 text-rose-300 border-rose-500/40', accent: '#f43f5e' },
  'ita.1': { badge: 'bg-sky-600/25 text-sky-300 border-sky-500/40', accent: '#0ea5e9' },
  'ger.1': { badge: 'bg-red-600/25 text-red-300 border-red-500/40', accent: '#ef4444' },
  'fra.1': { badge: 'bg-emerald-600/25 text-emerald-300 border-emerald-500/40', accent: '#10b981' },
};
