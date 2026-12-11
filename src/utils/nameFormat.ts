import { FutCard } from '../types/football';

function hasCjk(text?: string): boolean {
  return Boolean(text && /[\u4e00-\u9fff]/.test(text));
}

/**
 * Resolves the English short label and trailing Chinese label for FIFA card nameplates,
 * ensuring every player and coach card displays `<English Name> <中文名>`.
 */
export function getCardNameParts(
  card: Pick<FutCard, 'name' | 'shortName' | 'nameZh'>,
  compact = false
): { en: string; zh: string; weightedLen: number } {
  const rawEn = (card.shortName || card.name || '').trim();
  const zh =
    card.nameZh && card.nameZh.trim() && card.nameZh.trim() !== rawEn
      ? card.nameZh.trim()
      : '';

  let en = rawEn;
  if (compact) {
    // Strip leading initial like "M. Salah" -> "Salah" on compact 104px pitch cards
    en = rawEn.replace(/^[A-ZÀ-ÖØ-Þ]\.\s+/i, '').trim() || rawEn;
    if (en.includes('-') && en.length > 10) {
      const segs = en.split('-');
      en = segs[segs.length - 1];
    }
  } else if (rawEn.length + zh.length * 1.8 > 21) {
    // On md/lg cards with very long compound names (e.g. "K. Kvaratskhelia" + "克瓦拉茨赫利亚"), drop leading initial
    en = rawEn.replace(/^[A-ZÀ-ÖØ-Þ]\.\s+/i, '').trim() || rawEn;
  }

  // If rawEn is already CJK, avoid duplicating
  if (hasCjk(en) && en === zh) {
    return { en, zh: '', weightedLen: en.length * 1.8 };
  }

  const weightedLen = en.length + (zh ? zh.length * 1.85 + 1 : 0);
  return { en, zh, weightedLen };
}

/** Formats `<shortName> (<nameZh>)`, e.g. `M. Salah (萨拉赫)` or `P. Guardiola (瓜迪奥拉)` */
export function formatShortBilingualName(
  card: Pick<FutCard, 'name' | 'shortName' | 'nameZh'>
): string {
  const en = (card.shortName || card.name || '').trim();
  const zh = (card.nameZh || '').trim();
  if (!zh || zh === en) return en;
  return `${en} (${zh})`;
}

/** Formats `<fullName> (<nameZh>)`, e.g. `Mohamed Salah (萨拉赫)` or `Mikel Arteta (阿尔特塔)` */
export function formatFullBilingualName(
  card: Pick<FutCard, 'name' | 'shortName' | 'nameZh'>
): string {
  const en = (card.name || card.shortName || '').trim();
  const zh = (card.nameZh || '').trim();
  if (!zh || zh === en) return en;
  return `${en} (${zh})`;
}
