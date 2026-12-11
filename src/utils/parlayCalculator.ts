import { MatchItem, SavedSimSlip, SimMatchSelection, SimOutcomeCode } from '../types/football';

export interface ParlayCalcInputItem {
  matchId: string;
  outcomes: SimOutcomeCode[];
  oddsMap: Record<SimOutcomeCode, number>;
  isBanker: boolean;
}

export interface ParlayCalcSummary {
  availablePassTypes: number[];  // e.g. [1, 2, 3, 4]
  totalNotes: number;            // 总注数
  totalPoints: number;           // 模拟消耗总积分 (2 积分/注 * multiplier)
  minReturn: number;             // 理论最低命中回报积分
  maxReturn: number;             // 理论最高全中回报积分
}

function chooseSubsets<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  if (k === items.length) return [items];

  const results: T[][] = [];
  function backtrack(start: number, acc: T[]) {
    if (acc.length === k) {
      results.push([...acc]);
      return;
    }
    const needed = k - acc.length;
    for (let i = start; i <= items.length - needed; i++) {
      acc.push(items[i]);
      backtrack(i + 1, acc);
      acc.pop();
    }
  }
  backtrack(0, []);
  return results;
}

export function getMatchEuroOddsMap(match: MatchItem): Record<SimOutcomeCode, number> {
  const [h, d, a] = match.odds.euro.close;
  return {
    '3': h || 2.1,
    '1': d || 3.3,
    '0': a || 3.1,
  };
}

export function calculateParlaySlip(
  selections: ParlayCalcInputItem[],
  activePassTypes: number[],
  multiplier: number = 1
): ParlayCalcSummary {
  const valid = selections.filter((s) => s.outcomes.length > 0);
  const n = valid.length;
  if (n === 0) {
    return {
      availablePassTypes: [],
      totalNotes: 0,
      totalPoints: 0,
      minReturn: 0,
      maxReturn: 0,
    };
  }

  const maxPass = Math.min(8, n);
  const bankers = valid.filter((s) => s.isBanker && n > 1);
  const others = valid.filter((s) => !(s.isBanker && n > 1));
  const minPass = Math.max(1, bankers.length);

  const availablePassTypes: number[] = [];
  for (let k = minPass; k <= maxPass; k++) {
    availablePassTypes.push(k);
  }

  const chosenPasses = activePassTypes.filter((k) => availablePassTypes.includes(k));
  if (chosenPasses.length === 0) {
    return {
      availablePassTypes,
      totalNotes: 0,
      totalPoints: 0,
      minReturn: 0,
      maxReturn: 0,
    };
  }

  const safeMult = Math.max(1, Math.min(999, Math.round(multiplier)));
  let totalNotes = 0;
  let maxReturnRaw = 0;
  let minSingleTicketReturn = Number.POSITIVE_INFINITY;

  for (const k of chosenPasses) {
    const needFromOthers = k - bankers.length;
    if (needFromOthers < 0 || needFromOthers > others.length) continue;

    const otherCombos = chooseSubsets(others, needFromOthers);
    for (const oc of otherCombos) {
      const legGroup = [...bankers, ...oc];
      // Number of expanded tickets for this k-leg match group = product of outcome counts
      let comboNotes = 1;
      let comboMaxOddsProd = 1;
      let comboMinOddsProd = 1;

      for (const leg of legGroup) {
        const legOdds = leg.outcomes.map((code) => leg.oddsMap[code] || 1.5);
        comboNotes *= leg.outcomes.length;
        comboMaxOddsProd *= Math.max(...legOdds);
        comboMinOddsProd *= Math.min(...legOdds);
      }

      totalNotes += comboNotes;
      // Note: On any real match outcome, at most 1 outcome per match hits!
      // So the maximum possible payout from this legGroup is 2 * safeMult * comboMaxOddsProd
      maxReturnRaw += 2 * safeMult * comboMaxOddsProd;

      const ticketMin = 2 * safeMult * comboMinOddsProd;
      if (ticketMin < minSingleTicketReturn) {
        minSingleTicketReturn = ticketMin;
      }
    }
  }

  return {
    availablePassTypes,
    totalNotes,
    totalPoints: totalNotes * 2 * safeMult,
    minReturn: totalNotes > 0 && Number.isFinite(minSingleTicketReturn) ? Number(minSingleTicketReturn.toFixed(2)) : 0,
    maxReturn: Number(maxReturnRaw.toFixed(2)),
  };
}

export function evaluateSavedSlip(
  slip: SavedSimSlip,
  matchMap: Map<string, MatchItem>
): {
  status: 'pending' | 'won' | 'lost';
  hitLegs: number;
  settledLegs: number;
  totalLegs: number;
  actualReturn: number;
} {
  let settledLegs = 0;
  let hitLegs = 0;
  const hitLegMap = new Map<string, number>();

  for (const sel of slip.selections) {
    const m = matchMap.get(sel.matchId);
    const resCode = m?.settlement?.resultCode;
    if (resCode) {
      settledLegs++;
      if (sel.outcomes.includes(resCode)) {
        hitLegs++;
        hitLegMap.set(sel.matchId, sel.oddsMap[resCode] || 1.8);
      }
    }
  }

  if (settledLegs < slip.selections.length) {
    return {
      status: 'pending',
      hitLegs,
      settledLegs,
      totalLegs: slip.selections.length,
      actualReturn: 0,
    };
  }

  const bankers = slip.selections.filter((s) => s.isBanker && slip.selections.length > 1);
  for (const b of bankers) {
    if (!hitLegMap.has(b.matchId)) {
      return {
        status: 'lost',
        hitLegs,
        settledLegs,
        totalLegs: slip.selections.length,
        actualReturn: 0,
      };
    }
  }

  const others = slip.selections.filter((s) => !(s.isBanker && slip.selections.length > 1));
  let actualReturn = 0;

  for (const k of slip.passTypes) {
    const need = k - bankers.length;
    if (need < 0 || need > others.length) continue;
    const combos = chooseSubsets(others, need);
    for (const oc of combos) {
      const group = [...bankers, ...oc];
      if (group.every((leg) => hitLegMap.has(leg.matchId))) {
        const prod = group.reduce((acc, leg) => acc * (hitLegMap.get(leg.matchId) || 1), 1);
        actualReturn += 2 * slip.multiplier * prod;
      }
    }
  }

  return {
    status: actualReturn > 0 ? 'won' : 'lost',
    hitLegs,
    settledLegs,
    totalLegs: slip.selections.length,
    actualReturn: Number(actualReturn.toFixed(2)),
  };
}

export function buildSelectionFromPickCode(
  matchId: string,
  pickCode: string
): SimMatchSelection {
  const parts = pickCode
    .split('/')
    .map((x) => x.trim())
    .filter((x): x is SimOutcomeCode => x === '3' || x === '1' || x === '0');
  return {
    matchId,
    outcomes: parts.length > 0 ? parts : ['3'],
    isBanker: false,
  };
}
