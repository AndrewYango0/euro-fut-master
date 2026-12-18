import {
  LeagueId,
  MatchHubDataset,
} from '../types/football';

export interface MonteCarloClubProjection {
  clubId: string;
  nameZh: string;
  logo: string;
  currentRank: number;
  played: number;
  currentPoints: number;
  currentGd: number;
  remainingGames: number;
  avgSquadOvr: number;
  expectedPoints: number;
  expectedPointsGain: number;
  p10Points: number;
  p90Points: number;
  expectedRank: number;
  titleProbPct: number;
  uclProbPct: number;
  euroProbPct: number;
  relegationProbPct: number;
}

export interface LeagueMonteCarloReport {
  leagueId: LeagueId;
  leagueName: string;
  iterations: number;
  totalSeasonRounds: number;
  remainingFixturesSimulated: number;
  durationMs: number;
  uclSpots: number;
  euroSpots: number;
  relegationSpots: number;
  projectedTitleCutoffPts: number;
  projectedUclCutoffPts: number;
  projectedSurvivalCutoffPts: number;
  clubs: MonteCarloClubProjection[];
}

interface SimFixture {
  hIdx: number;
  aIdx: number;
  pHome: number; // cumulative [0..1]
  pDrawCut: number; // pHome + pDraw
  hXg: number;
  aXg: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Fast Knuth Poisson sampler using Xorshift32 PRNG state.
 */
function samplePoisson(lambda: number, nextRand: () => number): number {
  const L = Math.exp(-clamp(lambda, 0.05, 5.5));
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= nextRand();
  } while (p > L && k < 10);
  return k - 1;
}

/**
 * Runs a full 10,000-iteration double-round-robin Monte Carlo season completion simulation
 * for any Top-5 European League (`eng.1`, `esp.1`, `ita.1`, `ger.1`, `fra.1`).
 *
 * Uses calibrated match predictions for all scheduled fixtures in `hub.matches` and
 * synthesizes remaining unscheduled spring double-round-robin pairs from squad OVR + season PPG form
 * so every club completes its exact 38-match (or 34-match in GER/FRA) season.
 */
export function runLeagueMonteCarloSimulation(
  hub: MatchHubDataset,
  leagueId: LeagueId,
  iterations = 10_000,
  seedOffset = 20261218
): LeagueMonteCarloReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const lHub = hub.leagueHubs[leagueId];
  const standings = lHub?.standings?.total || [];
  const nTeams = standings.length;
  const totalSeasonRounds = Math.max(1, (nTeams - 1) * 2); // 38 for 20-team, 34 for 18-team

  const uclSpots = 4;
  const euroSpots = nTeams >= 20 ? 6 : 6;
  const relegationSpots = nTeams === 18 ? 2 : 3; // Direct + main relegation danger zone (bottom 3 in 20-team, bottom 3 incl playoff in 18-team -> use 3)
  const effectiveRelSpots = 3;

  if (nTeams === 0) {
    return {
      leagueId,
      leagueName: lHub?.leagueName || leagueId,
      iterations,
      totalSeasonRounds: 38,
      remainingFixturesSimulated: 0,
      durationMs: 0,
      uclSpots,
      euroSpots,
      relegationSpots: effectiveRelSpots,
      projectedTitleCutoffPts: 86,
      projectedUclCutoffPts: 70,
      projectedSurvivalCutoffPts: 36,
      clubs: [],
    };
  }

  const clubIdxById = new Map<string, number>();
  const basePts = new Int32Array(nTeams);
  const baseGd = new Int32Array(nTeams);
  const baseGf = new Int32Array(nTeams);
  const basePlayed = new Int32Array(nTeams);
  const clubStrength = new Float64Array(nTeams);

  const avgOvrLeague =
    standings.reduce((s, r) => s + (r.avgSquadOvr ?? 78), 0) / Math.max(1, nTeams);

  standings.forEach((row, idx) => {
    clubIdxById.set(row.clubId, idx);
    basePts[idx] = row.points;
    baseGd[idx] = row.gd;
    baseGf[idx] = row.gf;
    basePlayed[idx] = row.played;

    const ovr = row.avgSquadOvr ?? 78;
    const ppg = row.played > 0 ? row.points / row.played : 1.35;
    const gdPg = row.played > 0 ? row.gd / row.played : 0;
    // Blend 62% FIFA dynamic OVR prior + 38% current-season PPG/GD form
    clubStrength[idx] = (ovr - avgOvrLeague) * 0.105 + (ppg - 1.36) * 0.34 + gdPg * 0.14;
  });

  // Track which ordered pairs (hIdx * nTeams + aIdx) are already completed or scheduled
  const pairSeen = new Uint8Array(nTeams * nTeams);
  const simFixtures: SimFixture[] = [];
  const remGamesPerClub = new Int32Array(nTeams);

  const lgMatches = hub.matches.filter((m) => m.leagueId === leagueId);
  for (const m of lgMatches) {
    const hIdx = clubIdxById.get(m.homeClubId);
    const aIdx = clubIdxById.get(m.awayClubId);
    if (hIdx === undefined || aIdx === undefined || hIdx === aIdx) continue;

    const pairKey = hIdx * nTeams + aIdx;
    if (m.status === 'post') {
      pairSeen[pairKey] = 1;
    } else {
      if (pairSeen[pairKey] === 0) {
        pairSeen[pairKey] = 1;
        const pH = clamp(m.prediction.homeWinProb / 100, 0.03, 0.94);
        const pD = clamp(m.prediction.drawProb / 100, 0.04, 0.55);
        simFixtures.push({
          hIdx,
          aIdx,
          pHome: pH,
          pDrawCut: clamp(pH + pD, 0.08, 0.98),
          hXg: clamp(m.prediction.homeXg, 0.4, 3.6),
          aXg: clamp(m.prediction.awayXg, 0.3, 3.2),
        });
        remGamesPerClub[hIdx]++;
        remGamesPerClub[aIdx]++;
      }
    }
  }

  // Synthesize remaining spring double-round-robin fixtures not yet in active scoreboard window
  const lgAvgGoals = lHub?.deepStats?.avgGoals || 2.82;
  const lgDrawRate = clamp((lHub?.deepStats?.drawPct || 24.5) / 100, 0.18, 0.32);
  const baseHomeLambda = lgAvgGoals * 0.552;
  const baseAwayLambda = lgAvgGoals * 0.448;

  for (let h = 0; h < nTeams; h++) {
    for (let a = 0; a < nTeams; a++) {
      if (h === a) continue;
      const pk = h * nTeams + a;
      if (pairSeen[pk] === 1) continue;
      if (
        basePlayed[h] + remGamesPerClub[h] >= totalSeasonRounds &&
        basePlayed[a] + remGamesPerClub[a] >= totalSeasonRounds
      ) {
        continue;
      }
      pairSeen[pk] = 1;
      const diff = clubStrength[h] - clubStrength[a];
      const hXg = clamp(baseHomeLambda * Math.exp(diff * 0.48), 0.48, 3.35);
      const aXg = clamp(baseAwayLambda * Math.exp(-diff * 0.48), 0.38, 2.95);

      const pDraw = clamp(lgDrawRate * Math.exp(-Math.abs(diff) * 0.32), 0.13, 0.33);
      const winShareHome = 1 / (1 + Math.exp(-(diff * 1.35 + 0.28)));
      const pHome = clamp((1 - pDraw) * winShareHome, 0.05, 0.90);

      simFixtures.push({
        hIdx: h,
        aIdx: a,
        pHome,
        pDrawCut: clamp(pHome + pDraw, 0.10, 0.98),
        hXg,
        aXg,
      });
      remGamesPerClub[h]++;
      remGamesPerClub[a]++;
    }
  }

  // Deterministic fast Xorshift32 PRNG
  let rngState = (seedOffset ^ (leagueId.charCodeAt(0) * 7919 + leagueId.charCodeAt(1) * 104729)) >>> 0;
  if (rngState === 0) rngState = 123456789;
  const nextRand = (): number => {
    let x = rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    rngState = x >>> 0;
    return rngState / 4294967296;
  };

  // Accumulators across `iterations`
  const titleHits = new Int32Array(nTeams);
  const uclHits = new Int32Array(nTeams);
  const euroHits = new Int32Array(nTeams);
  const relHits = new Int32Array(nTeams);
  const sumPts = new Float64Array(nTeams);
  const sumRank = new Float64Array(nTeams);
  // Points histogram [0..114] per team for exact P10 / P90 percentiles without sorting 10,000 arrays!
  const MAX_PTS = 116;
  const ptsHist = new Int32Array(nTeams * MAX_PTS);

  let sumTitleCut = 0;
  let sumUclCut = 0;
  let sumSurvCut = 0;

  const simPts = new Int32Array(nTeams);
  const simGd = new Int32Array(nTeams);
  const simGf = new Int32Array(nTeams);
  const order = Array.from({ length: nTeams }, (_, i) => i);
  const nFix = simFixtures.length;

  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < nTeams; i++) {
      simPts[i] = basePts[i];
      simGd[i] = baseGd[i];
      simGf[i] = baseGf[i];
    }

    for (let f = 0; f < nFix; f++) {
      const fx = simFixtures[f]!;
      const u = nextRand();
      // Sample plausible goals consistent with outcome bucket for authentic GD tiebreakers
      let hg = samplePoisson(fx.hXg, nextRand);
      let ag = samplePoisson(fx.aXg, nextRand);

      if (u < fx.pHome) {
        if (hg <= ag) hg = ag + 1;
        simPts[fx.hIdx] += 3;
      } else if (u < fx.pDrawCut) {
        ag = hg;
        simPts[fx.hIdx] += 1;
        simPts[fx.aIdx] += 1;
      } else {
        if (ag <= hg) ag = hg + 1;
        simPts[fx.aIdx] += 3;
      }

      simGf[fx.hIdx] += hg;
      simGf[fx.aIdx] += ag;
      simGd[fx.hIdx] += hg - ag;
      simGd[fx.aIdx] += ag - hg;
    }

    order.sort((a, b) => {
      const dp = simPts[b]! - simPts[a]!;
      if (dp !== 0) return dp;
      const dgd = simGd[b]! - simGd[a]!;
      if (dgd !== 0) return dgd;
      return simGf[b]! - simGf[a]!;
    });

    sumTitleCut += simPts[order[0]!]!;
    sumUclCut += simPts[order[Math.min(uclSpots - 1, nTeams - 1)]!]!;
    sumSurvCut += simPts[order[Math.max(0, nTeams - effectiveRelSpots - 1)]!]!;

    for (let rk = 0; rk < nTeams; rk++) {
      const cidIdx = order[rk]!;
      const pt = clamp(simPts[cidIdx]!, 0, MAX_PTS - 1);
      sumPts[cidIdx] += pt;
      sumRank[cidIdx] += rk + 1;
      ptsHist[cidIdx * MAX_PTS + pt]++;

      if (rk === 0) titleHits[cidIdx]++;
      if (rk < uclSpots) uclHits[cidIdx]++;
      if (rk < euroSpots) euroHits[cidIdx]++;
      if (rk >= nTeams - effectiveRelSpots) relHits[cidIdx]++;
    }
  }

  const percentileFromHist = (teamIdx: number, q: number): number => {
    const target = Math.max(1, Math.round(iterations * q));
    let acc = 0;
    const offset = teamIdx * MAX_PTS;
    for (let pt = 0; pt < MAX_PTS; pt++) {
      acc += ptsHist[offset + pt]!;
      if (acc >= target) return pt;
    }
    return basePts[teamIdx]!;
  };

  const clubs: MonteCarloClubProjection[] = standings.map((row, idx) => {
    const expPts = Number((sumPts[idx]! / iterations).toFixed(1));
    return {
      clubId: row.clubId,
      nameZh: row.nameZh,
      logo: row.logo,
      currentRank: row.rank,
      played: row.played,
      currentPoints: row.points,
      currentGd: row.gd,
      remainingGames: remGamesPerClub[idx]!,
      avgSquadOvr: row.avgSquadOvr ?? 78,
      expectedPoints: expPts,
      expectedPointsGain: Number((expPts - row.points).toFixed(1)),
      p10Points: percentileFromHist(idx, 0.1),
      p90Points: percentileFromHist(idx, 0.9),
      expectedRank: Number((sumRank[idx]! / iterations).toFixed(1)),
      titleProbPct: Number(((titleHits[idx]! / iterations) * 100).toFixed(1)),
      uclProbPct: Number(((uclHits[idx]! / iterations) * 100).toFixed(1)),
      euroProbPct: Number(((euroHits[idx]! / iterations) * 100).toFixed(1)),
      relegationProbPct: Number(((relHits[idx]! / iterations) * 100).toFixed(1)),
    };
  });

  clubs.sort((a, b) => a.expectedRank - b.expectedRank || b.expectedPoints - a.expectedPoints);

  const dur = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  );

  return {
    leagueId,
    leagueName: lHub?.leagueName || leagueId,
    iterations,
    totalSeasonRounds,
    remainingFixturesSimulated: simFixtures.length,
    durationMs: dur,
    uclSpots,
    euroSpots,
    relegationSpots: effectiveRelSpots,
    projectedTitleCutoffPts: Number((sumTitleCut / iterations).toFixed(1)),
    projectedUclCutoffPts: Number((sumUclCut / iterations).toFixed(1)),
    projectedSurvivalCutoffPts: Number((sumSurvCut / iterations).toFixed(1)),
    clubs,
  };
}
