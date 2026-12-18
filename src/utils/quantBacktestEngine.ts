import {
  AiReviewLedgerDataset,
  LeagueId,
  MatchHubDataset,
  MatchItem,
  SimMatchSelection,
  SimOutcomeCode,
} from '../types/football';

export type BacktestPickMode =
  | 'all'
  | 'single_only'
  | 'banker_only'
  | 'double_only'
  | 'value_only';

export type BacktestStakingMode = 'flat' | 'quarter_kelly';

export interface StrategyBacktestFilter {
  leagueId: 'all' | LeagueId;
  snapshotScope: 'all' | 'frozen_only';
  pickMode: BacktestPickMode;
  minConfidence: number;
  minOdds: number;
  maxOdds: number;
  onlyExperienceCorrected: boolean;
  excludeMarketFade: boolean;
  excludeEuroFatigue: boolean;
  stakingMode: BacktestStakingMode;
}

export const DEFAULT_BACKTEST_FILTER: StrategyBacktestFilter = {
  leagueId: 'all',
  snapshotScope: 'all',
  pickMode: 'single_only',
  minConfidence: 62,
  minOdds: 1.28,
  maxOdds: 3.6,
  onlyExperienceCorrected: false,
  excludeMarketFade: true,
  excludeEuroFatigue: false,
  stakingMode: 'flat',
};

export interface BacktestTradeItem {
  matchId: string;
  dateBj: string;
  issueCode: string;
  leagueId: LeagueId;
  leagueName: string;
  matchTitle: string;
  pickCode: string;
  pickLabel: string;
  actualScore: string;
  actualCode: SimOutcomeCode;
  aiProbPct: number;
  effectiveOdds: number;
  stakeUnits: number;
  hit: boolean;
  pnlUnits: number;
  cumEquityUnits: number;
}

export interface LeagueBacktestBreakdown {
  leagueId: LeagueId;
  leagueName: string;
  trades: number;
  hits: number;
  winRatePct: number;
  stakedUnits: number;
  netPnlUnits: number;
  roiPct: number;
}

export interface UpcomingQualifiedPick {
  match: MatchItem;
  pickCode: string;
  pickLabel: string;
  aiProbPct: number;
  effectiveOdds: number;
  evPct: number;
  quarterKellyPct: number;
  recommendedUnits: number;
}

export interface StrategyBacktestReport {
  totalTrades: number;
  hits: number;
  misses: number;
  winRatePct: number;
  totalStakedUnits: number;
  netProfitUnits: number;
  roiPct: number;
  avgOdds: number;
  maxDrawdownUnits: number;
  maxWinStreak: number;
  maxLossStreak: number;
  equityCurve: { idx: number; dateBj: string; equity: number }[];
  leagueBreakdown: LeagueBacktestBreakdown[];
  recentTrades: BacktestTradeItem[];
  qualifiedUpcoming: UpcomingQualifiedPick[];
}

export interface SingleSelectionKellyInfo {
  aiProbPct: number;
  effectiveOdds: number;
  evPct: number;
  quarterKellyBankrollPct: number;
  ratingLabel: '高价值正EV' | '稳健正EV' | '中性临界' | '负EV谨慎';
  tone: 'emerald' | 'amber' | 'slate' | 'rose';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Computes exact decimal odds & combined AI probability for single (`3`/`1`/`0`) or
 * Dutching double-chance (`3/1`/`1/0`) selections.
 */
export function computePickOddsAndProb(
  pickCode: string,
  euroClose: [number, number, number],
  probs: [number, number, number]
): { effectiveOdds: number; aiProbPct: number; outcomes: SimOutcomeCode[] } {
  const [oH, oD, oA] = euroClose.map((v) => Math.max(1.04, Number(v) || 2.0));
  const [pH, pD, pA] = probs;

  if (pickCode === '3') {
    return { effectiveOdds: Number(oH.toFixed(2)), aiProbPct: pH, outcomes: ['3'] };
  }
  if (pickCode === '1') {
    return { effectiveOdds: Number(oD.toFixed(2)), aiProbPct: pD, outcomes: ['1'] };
  }
  if (pickCode === '0') {
    return { effectiveOdds: Number(oA.toFixed(2)), aiProbPct: pA, outcomes: ['0'] };
  }
  if (pickCode === '1/0') {
    const dc = (oD * oA) / (oD + oA);
    return {
      effectiveOdds: Number(Math.max(1.05, dc).toFixed(2)),
      aiProbPct: Number(clamp(pD + pA, 5, 97).toFixed(1)),
      outcomes: ['1', '0'],
    };
  }
  // Default '3/1'
  const dc = (oH * oD) / (oH + oD);
  return {
    effectiveOdds: Number(Math.max(1.05, dc).toFixed(2)),
    aiProbPct: Number(clamp(pH + pD, 5, 97).toFixed(1)),
    outcomes: ['3', '1'],
  };
}

export function evaluateKellyAndEv(
  aiProbPct: number,
  effectiveOdds: number
): SingleSelectionKellyInfo {
  const p = clamp(aiProbPct / 100, 0.01, 0.98);
  const b = Math.max(1.03, effectiveOdds);
  const evPct = Number(((p * b - 1) * 100).toFixed(1));
  const fullKelly = b > 1.01 ? Math.max(0, (p * b - 1) / (b - 1)) : 0;
  const quarterKellyPct = Number(clamp(fullKelly * 25, 0, 12.5).toFixed(1));

  if (evPct >= 6.0) {
    return {
      aiProbPct,
      effectiveOdds,
      evPct,
      quarterKellyBankrollPct: quarterKellyPct,
      ratingLabel: '高价值正EV',
      tone: 'emerald',
    };
  }
  if (evPct >= 1.0) {
    return {
      aiProbPct,
      effectiveOdds,
      evPct,
      quarterKellyBankrollPct: quarterKellyPct,
      ratingLabel: '稳健正EV',
      tone: 'amber',
    };
  }
  if (evPct >= -3.5) {
    return {
      aiProbPct,
      effectiveOdds,
      evPct,
      quarterKellyBankrollPct: quarterKellyPct,
      ratingLabel: '中性临界',
      tone: 'slate',
    };
  }
  return {
    aiProbPct,
    effectiveOdds,
    evPct,
    quarterKellyBankrollPct: 0,
    ratingLabel: '负EV谨慎',
    tone: 'rose',
  };
}

export function runHistoricalStrategyBacktest(
  hub: MatchHubDataset,
  ledger: AiReviewLedgerDataset | null,
  filter: StrategyBacktestFilter
): StrategyBacktestReport {
  const matchMap = new Map<string, MatchItem>(hub.matches.map((m) => [m.id, m]));
  const reviewsChrono = [...(ledger?.reviews || [])].sort((a, b) => {
    const dc = a.dateBj.localeCompare(b.dateBj);
    if (dc !== 0) return dc;
    return a.timeBj.localeCompare(b.timeBj);
  });

  const matchesFilter = (
    m: MatchItem,
    pickCode: string,
    pickLabel: string,
    isBanker: boolean,
    confidence: number,
    valuePick: SimOutcomeCode | null,
    valueLabel: string | null,
    probs: [number, number, number],
    baselinePickCode?: string
  ): {
    passed: boolean;
    effPickCode: string;
    effPickLabel: string;
    effectiveOdds: number;
    aiProbPct: number;
  } => {
    if (filter.leagueId !== 'all' && m.leagueId !== filter.leagueId) {
      return { passed: false, effPickCode: pickCode, effPickLabel: pickLabel, effectiveOdds: 1, aiProbPct: 0 };
    }
    if (confidence < filter.minConfidence) {
      return { passed: false, effPickCode: pickCode, effPickLabel: pickLabel, effectiveOdds: 1, aiProbPct: 0 };
    }
    if (filter.onlyExperienceCorrected) {
      if (!baselinePickCode || baselinePickCode === pickCode) {
        return { passed: false, effPickCode: pickCode, effPickLabel: pickLabel, effectiveOdds: 1, aiProbPct: 0 };
      }
    }
    if (filter.excludeEuroFatigue) {
      if (m.scheduleContext?.homeCrossCompAlert || m.scheduleContext?.awayCrossCompAlert) {
        return { passed: false, effPickCode: pickCode, effPickLabel: pickLabel, effectiveOdds: 1, aiProbPct: 0 };
      }
    }

    let effPickCode = pickCode;
    let effPickLabel = pickLabel;

    if (filter.pickMode === 'single_only' && pickCode.includes('/')) {
      return { passed: false, effPickCode, effPickLabel, effectiveOdds: 1, aiProbPct: 0 };
    }
    if (filter.pickMode === 'banker_only' && !isBanker) {
      return { passed: false, effPickCode, effPickLabel, effectiveOdds: 1, aiProbPct: 0 };
    }
    if (filter.pickMode === 'double_only' && !pickCode.includes('/')) {
      return { passed: false, effPickCode, effPickLabel, effectiveOdds: 1, aiProbPct: 0 };
    }
    if (filter.pickMode === 'value_only') {
      if (!valuePick) {
        return { passed: false, effPickCode, effPickLabel, effectiveOdds: 1, aiProbPct: 0 };
      }
      effPickCode = valuePick;
      effPickLabel = `博${valueLabel || valuePick}`;
    }

    if (filter.excludeMarketFade) {
      const fade = m.odds.marketSignals?.fadeSide;
      if (fade === 'home' && effPickCode === '3') {
        return { passed: false, effPickCode, effPickLabel, effectiveOdds: 1, aiProbPct: 0 };
      }
      if (fade === 'away' && effPickCode === '0') {
        return { passed: false, effPickCode, effPickLabel, effectiveOdds: 1, aiProbPct: 0 };
      }
    }

    const { effectiveOdds, aiProbPct } = computePickOddsAndProb(
      effPickCode,
      m.odds.euro.close,
      probs
    );
    if (effectiveOdds < filter.minOdds || effectiveOdds > filter.maxOdds) {
      return { passed: false, effPickCode, effPickLabel, effectiveOdds, aiProbPct };
    }

    return { passed: true, effPickCode, effPickLabel, effectiveOdds, aiProbPct };
  };

  let cumEquity = 0;
  let peakEquity = 0;
  let maxDrawdown = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let hits = 0;
  let totalStaked = 0;
  let sumOdds = 0;

  const equityCurve: { idx: number; dateBj: string; equity: number }[] = [
    { idx: 0, dateBj: '起点', equity: 0 },
  ];
  const allTrades: BacktestTradeItem[] = [];
  const lgAcc = new Map<
    LeagueId,
    { name: string; trades: number; hits: number; staked: number; pnl: number }
  >();

  for (const rev of reviewsChrono) {
    if (filter.snapshotScope === 'frozen_only' && rev.snapshotSource !== 'frozen_prematch') {
      continue;
    }
    const m = matchMap.get(rev.matchId);
    if (!m) continue;

    const p = rev.predicted;
    const check = matchesFilter(
      m,
      p.pickCode,
      p.pickLabel,
      p.isBanker,
      p.confidence,
      p.valuePick,
      p.valueLabel,
      [p.homeWinProb, p.drawProb, p.awayWinProb],
      p.baselinePickCode
    );
    if (!check.passed) continue;

    const probDec = clamp(check.aiProbPct / 100, 0.05, 0.96);
    let stake = 1.0;
    if (filter.stakingMode === 'quarter_kelly') {
      const b = Math.max(1.04, check.effectiveOdds);
      const fk = Math.max(0, (probDec * b - 1) / (b - 1));
      // Scale Quarter-Kelly around ~1.0u standard unit (min 0.4u if positive confidence filter triggered, max 2.4u)
      stake = Number(clamp(fk > 0 ? fk * 6.5 : 0.45, 0.4, 2.4).toFixed(2));
    }

    const actualCode = rev.actual.resultCode;
    const isHit = check.effPickCode.split('/').includes(actualCode);
    const pnl = Number(
      (isHit ? stake * (check.effectiveOdds - 1) : -stake).toFixed(2)
    );

    totalStaked += stake;
    cumEquity = Number((cumEquity + pnl).toFixed(2));
    sumOdds += check.effectiveOdds;

    if (cumEquity > peakEquity) peakEquity = cumEquity;
    const dd = Number((peakEquity - cumEquity).toFixed(2));
    if (dd > maxDrawdown) maxDrawdown = dd;

    if (isHit) {
      hits++;
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
    } else {
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    }

    const lgEntry = lgAcc.get(m.leagueId) || {
      name: m.leagueName,
      trades: 0,
      hits: 0,
      staked: 0,
      pnl: 0,
    };
    lgEntry.trades++;
    if (isHit) lgEntry.hits++;
    lgEntry.staked += stake;
    lgEntry.pnl += pnl;
    lgAcc.set(m.leagueId, lgEntry);

    allTrades.push({
      matchId: m.id,
      dateBj: rev.dateBj,
      issueCode: rev.issueCode,
      leagueId: m.leagueId,
      leagueName: m.leagueName,
      matchTitle: `${rev.homeNameZh} vs ${rev.awayNameZh}`,
      pickCode: check.effPickCode,
      pickLabel: check.effPickLabel,
      actualScore: rev.actual.scoreText,
      actualCode,
      aiProbPct: check.aiProbPct,
      effectiveOdds: check.effectiveOdds,
      stakeUnits: stake,
      hit: isHit,
      pnlUnits: pnl,
      cumEquityUnits: cumEquity,
    });

    equityCurve.push({
      idx: allTrades.length,
      dateBj: rev.dateBj,
      equity: cumEquity,
    });
  }

  // Scan upcoming ('pre') fixtures that qualify under the exact same strategy rules!
  const qualifiedUpcoming: UpcomingQualifiedPick[] = [];
  for (const m of hub.matches) {
    if (m.status !== 'pre') continue;
    const p = m.prediction;
    const check = matchesFilter(
      m,
      p.pickCode,
      p.pickLabel,
      p.isBanker,
      p.confidence,
      p.valuePick,
      p.valueLabel,
      [p.homeWinProb, p.drawProb, p.awayWinProb],
      p.baselinePickCode
    );
    if (!check.passed) continue;

    const kelly = evaluateKellyAndEv(check.aiProbPct, check.effectiveOdds);
    const recUnits =
      filter.stakingMode === 'quarter_kelly'
        ? Number(clamp(kelly.quarterKellyBankrollPct * 0.26 || 0.5, 0.4, 2.4).toFixed(2))
        : 1.0;
    qualifiedUpcoming.push({
      match: m,
      pickCode: check.effPickCode,
      pickLabel: check.effPickLabel,
      aiProbPct: check.aiProbPct,
      effectiveOdds: check.effectiveOdds,
      evPct: kelly.evPct,
      quarterKellyPct: kelly.quarterKellyBankrollPct,
      recommendedUnits: recUnits,
    });
  }
  qualifiedUpcoming.sort((a, b) => b.match.prediction.confidence - a.match.prediction.confidence);

  const n = allTrades.length;
  const leagueBreakdown: LeagueBacktestBreakdown[] = Array.from(lgAcc.entries())
    .map(([lid, v]) => ({
      leagueId: lid,
      leagueName: v.name,
      trades: v.trades,
      hits: v.hits,
      winRatePct: Number(((v.hits / Math.max(1, v.trades)) * 100).toFixed(1)),
      stakedUnits: Number(v.staked.toFixed(1)),
      netPnlUnits: Number(v.pnl.toFixed(2)),
      roiPct: Number(((v.pnl / Math.max(0.01, v.staked)) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.netPnlUnits - a.netPnlUnits);

  return {
    totalTrades: n,
    hits,
    misses: n - hits,
    winRatePct: n > 0 ? Number(((hits / n) * 100).toFixed(1)) : 0,
    totalStakedUnits: Number(totalStaked.toFixed(2)),
    netProfitUnits: cumEquity,
    roiPct: totalStaked > 0 ? Number(((cumEquity / totalStaked) * 100).toFixed(1)) : 0,
    avgOdds: n > 0 ? Number((sumOdds / n).toFixed(2)) : 0,
    maxDrawdownUnits: maxDrawdown,
    maxWinStreak,
    maxLossStreak,
    equityCurve,
    leagueBreakdown,
    recentTrades: [...allTrades].reverse().slice(0, 24),
    qualifiedUpcoming: qualifiedUpcoming.slice(0, 12),
  };
}

export function buildSimSelectionsFromPicks(
  items: { matchId: string; pickCode: string; isBanker?: boolean }[]
): SimMatchSelection[] {
  return items.map((it) => {
    const outcomes = it.pickCode
      .split('/')
      .filter((x): x is SimOutcomeCode => x === '3' || x === '1' || x === '0');
    return {
      matchId: it.matchId,
      outcomes: outcomes.length > 0 ? outcomes : ['3'],
      isBanker: Boolean(it.isBanker),
    };
  });
}
