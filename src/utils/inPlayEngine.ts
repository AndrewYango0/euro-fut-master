import {
  ClubSummary,
  ExactScoreProb,
  FutCard,
  MatchItem,
} from '../types/football';

export interface InPlayScenarioOverride {
  minute: number;
  homeScore: number;
  awayScore: number;
  homeRedCards: number;
  awayRedCards: number;
  /** Manual momentum / shot-pressure slider: -5 (away siege) .. 0 (even) .. +5 (home siege) */
  momentumBias?: number;
}

export interface InPlayAnalysisResult {
  mode: 'live_actual' | 'sandbox_sim';
  minute: number;
  remainingMinutes: number;
  currentScore: [number, number];
  redCards: [number, number];
  /** Locked pre-kickoff probabilities (read-only reference, NEVER mutated) */
  lockedPreMatchProbs: [number, number, number];
  lockedPreMatchPick: string;
  /** Dynamic in-play 1X2 probabilities [Home%, Draw%, Away%] */
  liveProbs: [number, number, number];
  probShiftVsLocked: [number, number, number];
  remHomeXg: number;
  remAwayXg: number;
  projectedTotalGoals: number;
  ouLine: number;
  liveOverProb: number;
  nextGoal: {
    homePct: number;
    nonePct: number;
    awayPct: number;
  };
  /** -100 (away total siege) .. 0 (balanced) .. +100 (home total siege) */
  momentumIndex: number;
  /** 0 .. 100 imminent goal danger meter */
  goalThreatIndex: number;
  highGoalAlert: boolean;
  topFinalScores: ExactScoreProb[];
  liveSummaryZh: string;
  keySignalsZh: string[];
}

export interface LineupWhatIfConfig {
  homeFormation: string;
  awayFormation: string;
  excludedHomeCardIds: string[];
  excludedAwayCardIds: string[];
}

export interface LineupWhatIfResult {
  homeFormation: string;
  awayFormation: string;
  homeSimOvr: number;
  awaySimOvr: number;
  homeBaseOvr: number;
  awayBaseOvr: number;
  homeOvrDelta: number;
  awayOvrDelta: number;
  simHomeXg: number;
  simAwayXg: number;
  simProbs: [number, number, number];
  lockedProbs: [number, number, number];
  probDeltas: [number, number, number];
  simPickLabel: string;
  tacticalNoteZh: string;
  topSimScores: ExactScoreProb[];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let logP = -lambda + k * Math.log(lambda);
  for (let i = 2; i <= k; i++) {
    logP -= Math.log(i);
  }
  return Math.exp(logP);
}

/**
 * Parses ESPN / match statusLabel (e.g. "34'", "45+2'", "中场", "88'", "90+4'") into elapsed minutes [0..94].
 */
export function parseLiveElapsedMinute(match: MatchItem): number {
  if (match.status === 'pre') return 0;
  if (match.status === 'post') return 90;
  const raw = (match.statusLabel || '').trim().toUpperCase();
  if (!raw || raw.includes('中场') || raw === 'HT') return 45;
  const plusMatch = raw.match(/(\d+)\s*\+\s*(\d+)/);
  if (plusMatch) {
    const base = Number(plusMatch[1]);
    const extra = Number(plusMatch[2]);
    if (base === 45) return 45;
    return clamp(base + Math.min(5, extra), 1, 94);
  }
  const numMatch = raw.match(/(\d+)/);
  if (numMatch) {
    return clamp(Number(numMatch[1]), 1, 93);
  }
  // Fallback estimate from kickoffUtc if displayClock is generic "进行中"
  const koMs = Date.parse(match.kickoffUtc);
  if (Number.isFinite(koMs)) {
    const elapsedMin = Math.round((Date.now() - koMs) / 60_000);
    if (elapsedMin <= 47) return clamp(elapsedMin, 1, 45);
    if (elapsedMin <= 63) return 45;
    return clamp(elapsedMin - 17, 46, 92);
  }
  return 45;
}

/**
 * Pure, zero-side-effect In-Play Dynamic Win-Probability & Next-Goal Inference Engine.
 *
 * CRITICAL ARCHITECTURAL INVARIANT:
 * This function treats `match` and `match.prediction` as strictly immutable read-only priors.
 * It NEVER writes to `match.prediction` or any pre-match snapshot.
 */
export function computeInPlayAnalysis(
  match: MatchItem,
  override?: InPlayScenarioOverride | null
): InPlayAnalysisResult {
  const isOverride = Boolean(override);
  const mode: InPlayAnalysisResult['mode'] =
    !isOverride && match.status === 'in' ? 'live_actual' : 'sandbox_sim';

  const minute = clamp(
    override ? override.minute : match.status === 'in' ? parseLiveElapsedMinute(match) : 60,
    0,
    94
  );
  const hScore = Math.max(0, override ? override.homeScore : match.homeScore ?? 0);
  const aScore = Math.max(0, override ? override.awayScore : match.awayScore ?? 0);
  const hRed = Math.max(0, override ? override.homeRedCards : match.homeRedCards ?? 0);
  const aRed = Math.max(0, override ? override.awayRedCards : match.awayRedCards ?? 0);

  const locked = match.prediction;
  const lockedPreMatchProbs: [number, number, number] = [
    locked.homeWinProb,
    locked.drawProb,
    locked.awayWinProb,
  ];

  // Remaining effective time fraction (accounts for 2nd-half & stoppage-time higher goal intensity)
  const totalEffectiveMin = 94;
  const remMinRaw = Math.max(1.5, totalEffectiveMin - minute);
  const remFraction = clamp(Math.pow(remMinRaw / totalEffectiveMin, 0.91), 0.025, 1.0);

  // 1. Red-Card Man-Advantage Asymmetry
  const netHomeManAdv = clamp(aRed - hRed, -2, 2); // >0 means Home has more players on pitch
  let hRedMult = 1.0;
  let aRedMult = 1.0;
  if (netHomeManAdv > 0) {
    hRedMult = Math.pow(1.25, netHomeManAdv);
    aRedMult = Math.pow(0.67, netHomeManAdv);
  } else if (netHomeManAdv < 0) {
    const adv = Math.abs(netHomeManAdv);
    hRedMult = Math.pow(0.67, adv);
    aRedMult = Math.pow(1.25, adv);
  }

  // 2. Live Technical Stats Momentum & Shot-Pressure Signal
  let momentumIndex = 0; // -100 .. +100
  const stats = match.stats;
  if (!isOverride && match.status === 'in' && stats) {
    const [hPoss, aPoss] = stats.possession;
    const [hShots, aShots] = stats.shots;
    const [hSot, aSot] = stats.shotsOnTarget;
    const [hCor, aCor] = stats.corners;
    const sampleWeight = clamp(minute / 30, 0.25, 1.0);
    const rawMom =
      (hSot - aSot) * 11 +
      (hShots - aShots) * 3.8 +
      (hCor - aCor) * 2.6 +
      (hPoss - aPoss) * 0.45 +
      netHomeManAdv * 26;
    momentumIndex = Math.round(clamp(rawMom * sampleWeight, -96, 96));
  } else {
    const bias = override?.momentumBias ?? 0;
    momentumIndex = Math.round(clamp(bias * 16 + netHomeManAdv * 28, -96, 96));
  }

  const momentumTilt = clamp(momentumIndex / 420, -0.22, 0.22);

  // 3. Game-State Trailing Urgency (after 52', trailing pre-match favorite pushes higher lines)
  let hStateMult = 1.0;
  let aStateMult = 1.0;
  const scoreDiff = hScore - aScore;
  if (minute >= 52) {
    if (scoreDiff === -1 && locked.homeWinProb >= 48) {
      hStateMult = 1.13;
      aStateMult = 1.06; // counter-attack space
    } else if (scoreDiff === 1 && locked.awayWinProb >= 45) {
      aStateMult = 1.13;
      hStateMult = 1.06;
    } else if (scoreDiff === 0 && minute >= 75) {
      // Late draw caution unless huge class gap
      const caution = Math.abs(locked.homeWinProb - locked.awayWinProb) >= 28 ? 1.04 : 0.94;
      hStateMult = caution;
      aStateMult = caution;
    }
  }

  const remHomeXg = Number(
    clamp(
      locked.homeXg * remFraction * hRedMult * hStateMult * Math.exp(momentumTilt),
      0.02,
      3.4
    ).toFixed(2)
  );
  const remAwayXg = Number(
    clamp(
      locked.awayXg * remFraction * aRedMult * aStateMult * Math.exp(-momentumTilt),
      0.02,
      3.1
    ).toFixed(2)
  );

  // 4. Convolve Current Score (hScore, aScore) with Remaining Goals [0..5] x [0..5]
  let pH = 0;
  let pD = 0;
  let pA = 0;
  let pOver = 0;
  let totMass = 0;
  const ouLine = match.odds?.overUnder?.line ?? 2.5;
  const finalScores: ExactScoreProb[] = [];

  for (let dh = 0; dh <= 5; dh++) {
    const ph = poissonPmf(dh, remHomeXg);
    for (let da = 0; da <= 5; da++) {
      const p = ph * poissonPmf(da, remAwayXg);
      totMass += p;
      const fh = hScore + dh;
      const fa = aScore + da;
      if (fh > fa) pH += p;
      else if (fh === fa) pD += p;
      else pA += p;

      if (fh + fa > ouLine + 0.05) {
        pOver += p;
      }
      finalScores.push({
        score: `${fh}-${fa}`,
        prob: p,
        home: fh,
        away: fa,
      });
    }
  }

  const norm = totMass || 1;
  const liveH = Number(((pH / norm) * 100).toFixed(1));
  const liveD = Number(((pD / norm) * 100).toFixed(1));
  const liveA = Number(clamp(100 - liveH - liveD, 0, 100).toFixed(1));
  const liveProbs: [number, number, number] = [liveH, liveD, liveA];

  const probShiftVsLocked: [number, number, number] = [
    Number((liveH - lockedPreMatchProbs[0]).toFixed(1)),
    Number((liveD - lockedPreMatchProbs[1]).toFixed(1)),
    Number((liveA - lockedPreMatchProbs[2]).toFixed(1)),
  ];

  finalScores.sort((a, b) => b.prob - a.prob);
  const topFinalScores = finalScores.slice(0, 5).map((s) => ({
    ...s,
    prob: Number(((s.prob / norm) * 100).toFixed(1)),
  }));

  // 5. Competing Poisson Hazard for Next Goal Attribution
  const sumRemXg = remHomeXg + remAwayXg;
  const noMoreProb = Math.exp(-sumRemXg);
  const anyGoalProb = 1 - noMoreProb;
  const homeShare = sumRemXg > 0 ? remHomeXg / sumRemXg : 0.5;
  const nonePct = Number((noMoreProb * 100).toFixed(1));
  const homeNextPct = Number((anyGoalProb * homeShare * 100).toFixed(1));
  const awayNextPct = Number(clamp(100 - nonePct - homeNextPct, 0, 100).toFixed(1));

  // 6. Goal Threat Meter (0..100): high when per-minute attacking intensity or man-advantage surges
  const intensityPer90 = sumRemXg / Math.max(0.08, remFraction);
  const rawThreat =
    34 +
    (intensityPer90 - 2.4) * 18 +
    Math.abs(momentumIndex) * 0.34 +
    (hRed + aRed > 0 ? 12 : 0) +
    (minute >= 75 && Math.abs(scoreDiff) <= 1 ? 10 : 0);
  const goalThreatIndex = Math.round(clamp(rawThreat, 12, 97));
  const highGoalAlert = goalThreatIndex >= 72 && minute < 90;

  // 7. Plain-Chinese Live Tactical Readout
  const signals: string[] = [];
  if (hRed > 0 || aRed > 0) {
    if (hRed > aRed) {
      signals.push(
        `红牌人数劣势：${match.homeNameZh}少打 ${hRed - aRed} 人，剩余预期进球下调、${match.awayNameZh}反扑空间显著放大`
      );
    } else if (aRed > hRed) {
      signals.push(
        `红牌人数优势：${match.awayNameZh}染红少打 ${aRed - hRed} 人，${match.homeNameZh}半场围攻胜率大幅拉升`
      );
    } else {
      signals.push(`双方各有 ${hRed} 张红牌罚下，场上人数重回均势但防线开阔度上升`);
    }
  }
  if (Math.abs(momentumIndex) >= 28) {
    const domName = momentumIndex > 0 ? match.homeNameZh : match.awayNameZh;
    signals.push(
      `场面压制信号：${domName}进攻动量指数达 +${Math.abs(momentumIndex)}，下一球破门倾向 ${
        momentumIndex > 0 ? homeNextPct : awayNextPct
      }%`
    );
  }
  if (highGoalAlert) {
    signals.push(
      `破门高能预警（威胁值 ${goalThreatIndex}/100）：当前攻防转换节奏紧凑，后续改写比分概率达 ${(
        100 - nonePct
      ).toFixed(1)}%`
    );
  }
  if (signals.length === 0) {
    signals.push(
      `场面整体均衡（${minute}' 比分 ${hScore}-${aScore}），剩余时间双方预期还将产生 ${sumRemXg.toFixed(
        2
      )} 球`
    );
  }

  const leaderText =
    liveH >= Math.max(liveD, liveA) + 8
      ? `${match.homeNameZh}实时胜率 ${liveH}% 占据主动`
      : liveA >= Math.max(liveH, liveD) + 8
      ? `${match.awayNameZh}实时客胜率 ${liveA}% 占优`
      : liveD >= Math.max(liveH, liveA)
      ? `平局粘性升至 ${liveD}%，比赛趋向胶着分流`
      : `胜负悬念紧咬（主 ${liveH}% / 平 ${liveD}% / 客 ${liveA}%）`;

  const liveSummaryZh = `${
    mode === 'live_actual' ? `实况 ${minute}'` : `沙盒推演 ${minute}'`
  }（当前 ${hScore}:${aScore}）：${leaderText}；下一球归属【主 ${homeNextPct}% / 无进球 ${nonePct}% / 客 ${awayNextPct}%】。`;

  return {
    mode,
    minute,
    remainingMinutes: Math.max(0, 90 - minute),
    currentScore: [hScore, aScore],
    redCards: [hRed, aRed],
    lockedPreMatchProbs,
    lockedPreMatchPick: locked.pickLabel,
    liveProbs,
    probShiftVsLocked,
    remHomeXg,
    remAwayXg,
    projectedTotalGoals: Number((hScore + aScore + sumRemXg).toFixed(2)),
    ouLine,
    liveOverProb: Number(((pOver / norm) * 100).toFixed(1)),
    nextGoal: {
      homePct: homeNextPct,
      nonePct,
      awayPct: awayNextPct,
    },
    momentumIndex,
    goalThreatIndex,
    highGoalAlert,
    topFinalScores,
    liveSummaryZh,
    keySignalsZh: signals,
  };
}

/**
 * Pure What-If Counterfactual Lineup & Formation Simulator.
 * Lets users or the Agent Copilot test resting/excluding key players or changing formations
 * WITHOUT ever modifying `match.prediction`!
 */
export function computeLineupWhatIfSimulation(params: {
  match: MatchItem;
  homeClub?: ClubSummary | null;
  awayClub?: ClubSummary | null;
  homeSquad: FutCard[];
  awaySquad: FutCard[];
  config: LineupWhatIfConfig;
}): LineupWhatIfResult {
  const { match, homeClub, awayClub, homeSquad, awaySquad, config } = params;
  const locked = match.prediction;
  const lockedProbs: [number, number, number] = [
    locked.homeWinProb,
    locked.drawProb,
    locked.awayWinProb,
  ];

  const top11Avg = (squad: FutCard[], excludedIds: Set<string>): number => {
    const avail = squad
      .filter((p) => p.role === 'player' && !excludedIds.has(p.id))
      .sort((a, b) => b.ovr - a.ovr);
    const gks = avail.filter((p) => p.isGK || p.position === 'GK');
    const out = avail.filter((p) => !p.isGK && p.position !== 'GK');
    const xi = gks.length > 0 ? [gks[0], ...out.slice(0, 10)] : avail.slice(0, 11);
    if (xi.length === 0) return 76.0;
    return Number((xi.reduce((s, p) => s + p.ovr, 0) / xi.length).toFixed(1));
  };

  const hBaseOvr = top11Avg(homeSquad, new Set());
  const aBaseOvr = top11Avg(awaySquad, new Set());
  const hSimOvr = top11Avg(homeSquad, new Set(config.excludedHomeCardIds));
  const aSimOvr = top11Avg(awaySquad, new Set(config.excludedAwayCardIds));

  const hDelta = Number((hSimOvr - hBaseOvr).toFixed(1));
  const aDelta = Number((aSimOvr - aBaseOvr).toFixed(1));

  // Formation tactical posture interaction
  const hFm = config.homeFormation || homeClub?.formation || '4-2-3-1';
  const aFm = config.awayFormation || awayClub?.formation || '4-2-3-1';
  const hLow = hFm.startsWith('5-') || hFm === '4-5-1';
  const aLow = aFm.startsWith('5-') || aFm === '4-5-1';
  const hAttack = hFm === '4-3-3' || hFm === '3-4-3' || hFm === '4-2-3-1';
  const aAttack = aFm === '4-3-3' || aFm === '3-4-3' || aFm === '4-2-3-1';

  let paceMult = 1.0;
  let drawNudge = 1.0;
  let tacticalNoteZh = `沙盒阵型对位：${match.homeNameZh} (${hFm}) vs ${match.awayNameZh} (${aFm})`;

  if (hLow && aLow) {
    paceMult = 0.91;
    drawNudge = 1.10;
    tacticalNoteZh = `双方均改打五后卫/密集低位（${hFm} vs ${aFm}），禁区空间压缩，进球预期下调且平局概率显著上升。`;
  } else if (hAttack && aLow) {
    paceMult = 0.95;
    drawNudge = 1.05;
    tacticalNoteZh = `${match.awayNameZh}摆出 ${aFm} 低位铁桶迎战 ${match.homeNameZh} ${hFm} 高压攻坚，总进球收敛、需防闷平冷门。`;
  } else if (aAttack && hLow) {
    paceMult = 0.95;
    drawNudge = 1.05;
    tacticalNoteZh = `${match.homeNameZh}立足 ${hFm} 稳守反击应对 ${match.awayNameZh} ${aFm}，客队阵地攻坚难度增加。`;
  } else if ((hFm === '4-3-3' || hFm === '3-4-3') && (aFm === '4-3-3' || aFm === '3-4-3')) {
    paceMult = 1.05;
    drawNudge = 0.96;
    tacticalNoteZh = `双方均采用三前锋高压进攻阵型（${hFm} vs ${aFm}），边路转换加快、大球与分胜负倾向增强。`;
  }

  // OVR shift effect on xG
  const netOvrTilt = (hDelta - aDelta) * 0.042;
  const simHomeXg = Number(
    clamp(locked.homeXg * paceMult * Math.exp(netOvrTilt + hDelta * 0.025), 0.35, 3.65).toFixed(2)
  );
  const simAwayXg = Number(
    clamp(locked.awayXg * paceMult * Math.exp(-netOvrTilt + aDelta * 0.025), 0.28, 3.35).toFixed(2)
  );

  // Compute simulated matrix vs baseline matrix delta so locked market/experience calibration prior is respected
  const calcMatrix = (lH: number, lA: number, dScale: number) => {
    let mH = 0;
    let mD = 0;
    let mA = 0;
    const sc: ExactScoreProb[] = [];
    for (let h = 0; h <= 6; h++) {
      const ph = poissonPmf(h, lH);
      for (let a = 0; a <= 6; a++) {
        let p = ph * poissonPmf(a, lA);
        if (h === a) p *= dScale;
        if (h > a) mH += p;
        else if (h === a) mD += p;
        else mA += p;
        sc.push({ score: `${h}-${a}`, prob: p, home: h, away: a });
      }
    }
    const tot = mH + mD + mA || 1;
    sc.sort((x, y) => y.prob - x.prob);
    return {
      hPct: (mH / tot) * 100,
      dPct: (mD / tot) * 100,
      aPct: (mA / tot) * 100,
      topScores: sc.slice(0, 5).map((s) => ({
        ...s,
        prob: Number(((s.prob / tot) * 100).toFixed(1)),
      })),
    };
  };

  const baseMat = calcMatrix(locked.homeXg, locked.awayXg, 1.0);
  const simMat = calcMatrix(simHomeXg, simAwayXg, drawNudge);

  const rawH = clamp(locked.homeWinProb + (simMat.hPct - baseMat.hPct), 4, 92);
  const rawD = clamp(locked.drawProb + (simMat.dPct - baseMat.dPct), 8, 56);
  const rawA = clamp(locked.awayWinProb + (simMat.aPct - baseMat.aPct), 4, 92);
  const sumP = rawH + rawD + rawA;

  const sH = Number(((rawH / sumP) * 100).toFixed(1));
  const sD = Number(((rawD / sumP) * 100).toFixed(1));
  const sA = Number(clamp(100 - sH - sD, 1, 95).toFixed(1));

  let simPickLabel = '主不败 (3/1)';
  if (sH >= 55 && sH >= Math.max(sD, sA)) simPickLabel = '主胜 (3)';
  else if (sA >= 51 && sA >= Math.max(sH, sD)) simPickLabel = '客胜 (0)';
  else if (sA > sH + 1.0) simPickLabel = '客不败 (1/0)';

  return {
    homeFormation: hFm,
    awayFormation: aFm,
    homeSimOvr: hSimOvr,
    awaySimOvr: aSimOvr,
    homeBaseOvr: hBaseOvr,
    awayBaseOvr: aBaseOvr,
    homeOvrDelta: hDelta,
    awayOvrDelta: aDelta,
    simHomeXg,
    simAwayXg,
    simProbs: [sH, sD, sA],
    lockedProbs,
    probDeltas: [
      Number((sH - lockedProbs[0]).toFixed(1)),
      Number((sD - lockedProbs[1]).toFixed(1)),
      Number((sA - lockedProbs[2]).toFixed(1)),
    ],
    simPickLabel,
    tacticalNoteZh,
    topSimScores: simMat.topScores,
  };
}
