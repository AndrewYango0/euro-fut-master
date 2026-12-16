import {
  ConfirmedStarterEntry,
  FutCard,
  LeagueId,
  MarketOddsSignals,
  MatchItem,
  MatchOfficialLineups,
  MatchPrediction,
  MatchSettlement,
  MatchStatus,
  MatchTechStats,
  MatchTimelineEvent,
  SimOutcomeCode,
  TeamOfficialLineup,
} from '../types/football';
import { logApiFetch, logPrematchLineup } from './systemLogService';

const TOP5_LEAGUE_IDS: LeagueId[] = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];

export interface LiveRefreshResult {
  updatedMatches: Map<string, Partial<MatchItem>>;
  scoreChangedIds: Set<string>;
  liveCount: number;
  fetchedAt: string;
  online: boolean;
}

function americanToDec(raw: unknown): number | null {
  if (raw == null) return null;
  const s = String(raw).trim().toUpperCase();
  if (!s) return null;
  if (s === 'EVEN' || s === 'EV') return 2.0;
  const v = Number(s);
  if (!Number.isFinite(v) || v === 0) return null;
  return v > 0 ? Number((1 + v / 100).toFixed(2)) : Number((1 + 100 / Math.abs(v)).toFixed(2));
}

function settleLiveMatch(
  homeScore: number,
  awayScore: number,
  htHome: number,
  htAway: number,
  asianCloseLine: number,
  ouLine: number
): MatchSettlement {
  const resultCode: SimOutcomeCode =
    homeScore > awayScore ? '3' : homeScore === awayScore ? '1' : '0';
  const ahDiff = homeScore - awayScore + asianCloseLine;
  const asianResult = ahDiff >= 0.2 ? 'win' : ahDiff <= -0.2 ? 'loss' : 'push';
  const ouDiff = homeScore + awayScore - ouLine;
  const ouResult = ouDiff >= 0.2 ? 'over' : ouDiff <= -0.2 ? 'under' : 'push';
  const htZh = htHome > htAway ? '胜' : htHome === htAway ? '平' : '负';
  const ftZh = homeScore > awayScore ? '胜' : homeScore === awayScore ? '平' : '负';
  return {
    resultCode,
    asianResult,
    ouResult,
    htFt: `${htZh}${ftZh}`,
  };
}

function computeMarketSignalsClient(
  openOdds: [number, number, number],
  closeOdds: [number, number, number],
  asianOpenLine: number,
  asianCloseLine: number
): MarketOddsSignals {
  const [oh, od, oa] = openOdds.map((v) => Math.max(1.02, v));
  const [ch, cd, ca] = closeOdds.map((v) => Math.max(1.02, v));
  const invO = 1 / oh + 1 / od + 1 / oa;
  const invC = 1 / ch + 1 / cd + 1 / ca;
  const openImp: [number, number, number] = [
    Number((((1 / oh) / invO) * 100).toFixed(1)),
    Number((((1 / od) / invO) * 100).toFixed(1)),
    Number((((1 / oa) / invO) * 100).toFixed(1)),
  ];
  const closeImp: [number, number, number] = [
    Number((((1 / ch) / invC) * 100).toFixed(1)),
    Number((((1 / cd) / invC) * 100).toFixed(1)),
    Number((((1 / ca) / invC) * 100).toFixed(1)),
  ];
  const shift: [number, number, number] = [
    Number((closeImp[0] - openImp[0]).toFixed(1)),
    Number((closeImp[1] - openImp[1]).toFixed(1)),
    Number((closeImp[2] - openImp[2]).toFixed(1)),
  ];
  const ahShift = Number((asianCloseLine - asianOpenLine).toFixed(2));
  const sides: ('home' | 'draw' | 'away')[] = ['home', 'draw', 'away'];
  const sideZh = { home: '主胜', draw: '平局', away: '客胜' };

  let maxIdx = 0;
  let minIdx = 0;
  for (let i = 1; i < 3; i++) {
    if (shift[i] > shift[maxIdx]) maxIdx = i;
    if (shift[i] < shift[minIdx]) minIdx = i;
  }

  let steamSide: 'home' | 'draw' | 'away' | null = null;
  let fadeSide: 'home' | 'draw' | 'away' | null = null;
  if (shift[maxIdx] >= 1.8 || (maxIdx === 0 && ahShift <= -0.25) || (maxIdx === 2 && ahShift >= 0.25)) {
    steamSide = sides[maxIdx];
  }
  if (shift[minIdx] <= -1.8 || closeOdds[minIdx] - openOdds[minIdx] >= 0.18) {
    fadeSide = sides[minIdx];
  }

  const absMax = Math.max(Math.abs(shift[0]), Math.abs(shift[1]), Math.abs(shift[2]));
  const movementLevel: 'sharp' | 'moderate' | 'stable' =
    absMax >= 3.5 || Math.abs(ahShift) >= 0.5
      ? 'sharp'
      : absMax >= 1.8 || Math.abs(ahShift) >= 0.25
      ? 'moderate'
      : 'stable';

  let summaryZh = '初盘至即盘指数走势平稳，市场共识未见剧烈分歧';
  if (movementLevel !== 'stable') {
    const parts: string[] = [];
    if (steamSide) {
      const idx = sides.indexOf(steamSide);
      parts.push(`${sideZh[steamSide]}临场受捧(隐含概率${shift[idx] >= 0 ? '+' : ''}${shift[idx]}%)`);
    }
    if (fadeSide && fadeSide !== steamSide) {
      const idx = sides.indexOf(fadeSide);
      parts.push(`${sideZh[fadeSide]}逆势升赔退热(${shift[idx] >= 0 ? '+' : ''}${shift[idx]}%)`);
    }
    if (parts.length > 0) summaryZh = parts.join('；');
  }

  return {
    openImpliedProb: openImp,
    probShift: shift,
    asianLineShift: ahShift,
    steamSide,
    fadeSide,
    movementLevel,
    summaryZh,
  };
}

function parseStatMap(compNode: Record<string, any>): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(compNode?.statistics)) return out;
  for (const s of compNode.statistics) {
    const nm = s?.name;
    const dv = s?.displayValue;
    if (nm && dv != null) {
      const num = Number.parseFloat(String(dv).replace('%', ''));
      if (Number.isFinite(num)) out[String(nm)] = num;
    }
  }
  return out;
}

export async function fetchLiveEspnUpdatesForDates(
  datesBj: string[],
  existingMatches: MatchItem[]
): Promise<LiveRefreshResult> {
  const uniqueYmd = Array.from(
    new Set(
      datesBj
        .filter(Boolean)
        .map((d) => d.replace(/-/g, ''))
        .filter((d) => /^\d{8}$/.test(d))
    )
  ).slice(0, 3);

  const existingById = new Map(existingMatches.map((m) => [m.id, m]));
  const updatedMatches = new Map<string, Partial<MatchItem>>();
  const scoreChangedIds = new Set<string>();
  let anySuccess = false;
  let liveCount = 0;
  let oddsUpdatedCount = 0;
  let successReqCount = 0;
  let failedReqCount = 0;
  const batchStart = performance.now();
  const reqBreakdown: {
    leagueId: LeagueId;
    ymd: string;
    ok: boolean;
    status: number | null;
    durationMs: number;
    events: number;
    error?: string;
  }[] = [];

  const tasks: Promise<void>[] = [];
  for (const lid of TOP5_LEAGUE_IDS) {
    for (const ymd of uniqueYmd) {
      tasks.push(
        (async () => {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 7000);
          const reqStart = performance.now();
          const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${lid}/scoreboard?dates=${ymd}`;
          try {
            const res = await fetch(url, { signal: controller.signal });
            const reqDur = Math.round(performance.now() - reqStart);
            if (!res.ok) {
              failedReqCount++;
              reqBreakdown.push({
                leagueId: lid,
                ymd,
                ok: false,
                status: res.status,
                durationMs: reqDur,
                events: 0,
                error: `HTTP ${res.status}`,
              });
              return;
            }
            const data = await res.json();
            anySuccess = true;
            successReqCount++;
            const evList = Array.isArray(data?.events) ? data.events : [];
            reqBreakdown.push({
              leagueId: lid,
              ymd,
              ok: true,
              status: res.status,
              durationMs: reqDur,
              events: evList.length,
            });

            for (const ev of evList) {
              const id = String(ev?.id || '');
              if (!id) continue;
              const comp = ev?.competitions?.[0];
              if (!comp) continue;
              const competitors: Record<string, unknown>[] = comp.competitors || [];
              if (competitors.length !== 2) continue;

              const homeNode: any =
                competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
              const awayNode: any =
                competitors.find((c: any) => c.homeAway === 'away') || competitors[1];

              const stType = comp?.status?.type || ev?.status?.type || {};
              let state: MatchStatus = stType.state || 'pre';
              if (state !== 'pre' && state !== 'in' && state !== 'post') {
                state = stType.completed ? 'post' : 'pre';
              }
              if (state === 'in') liveCount++;

              const dispClock = comp?.status?.displayClock || ev?.status?.displayClock || '';
              const shortDetail = String(stType.shortDetail || '');
              const statusLabel =
                state === 'post'
                  ? '完'
                  : state === 'in'
                  ? shortDetail.toUpperCase().includes('HT')
                    ? '中场'
                    : dispClock || '进行中'
                  : '未';

              const homeScore =
                state === 'in' || state === 'post'
                  ? Number.parseInt(String(homeNode?.score ?? '0'), 10) || 0
                  : null;
              const awayScore =
                state === 'in' || state === 'post'
                  ? Number.parseInt(String(awayNode?.score ?? '0'), 10) || 0
                  : null;

              const prev = existingById.get(id);
              if (
                prev &&
                homeScore !== null &&
                awayScore !== null &&
                ((prev.homeScore !== null && prev.homeScore !== homeScore) ||
                  (prev.awayScore !== null && prev.awayScore !== awayScore) ||
                  (prev.status === 'pre' && state === 'in'))
              ) {
                scoreChangedIds.add(id);
              }

              // Count live red/yellow cards, HT goals & timeline events if details present
              let hRc = prev?.homeRedCards ?? 0;
              let aRc = prev?.awayRedCards ?? 0;
              let hYc = prev?.homeYellowCards ?? 0;
              let aYc = prev?.awayYellowCards ?? 0;
              let htH = prev?.htHomeScore ?? 0;
              let htA = prev?.htAwayScore ?? 0;
              let liveEvents: MatchTimelineEvent[] | undefined;
              const hTid = String(homeNode?.team?.id || '');

              if (Array.isArray(comp.details) && comp.details.length > 0) {
                hRc = 0;
                aRc = 0;
                hYc = 0;
                aYc = 0;
                htH = 0;
                htA = 0;
                liveEvents = [];
                for (const det of comp.details) {
                  const isHome = String(det?.team?.id || '') === hTid;
                  const side: 'home' | 'away' = isHome ? 'home' : 'away';
                  const minuteStr = String(det?.clock?.displayValue || '');
                  const baseMin = Number.parseInt(minuteStr.replace(/[^0-9]/g, ''), 10) || 45;
                  const isFirstHalf = minuteStr.includes('+')
                    ? Number.parseInt(minuteStr.split("'")[0], 10) <= 45
                    : baseMin <= 45;

                  const isScoring = Boolean(det?.scoringPlay) && !Boolean(det?.shootout);
                  const isOwn = Boolean(det?.ownGoal);
                  const isPen = Boolean(det?.penaltyKick);
                  const isRc = Boolean(det?.redCard);
                  const isYc = Boolean(det?.yellowCard) && !isRc;

                  if (isScoring && isFirstHalf) {
                    if (isHome) htH++;
                    else htA++;
                  }
                  if (isRc) {
                    if (isHome) hRc++;
                    else aRc++;
                  } else if (isYc) {
                    if (isHome) hYc++;
                    else aYc++;
                  }

                  if (isScoring || isRc || isYc) {
                    const a0 = det?.athletesInvolved?.[0];
                    const a1 = det?.athletesInvolved?.[1];
                    const pName = String(
                      a0?.shortName || a0?.displayName || (isScoring ? '进球球员' : '球员')
                    );
                    liveEvents.push({
                      minute: minuteStr || "45'",
                      side,
                      type: isScoring
                        ? isOwn
                          ? 'own_goal'
                          : isPen
                          ? 'penalty'
                          : 'goal'
                        : isRc
                        ? 'red'
                        : 'yellow',
                      playerName: pName,
                      playerId: null,
                      assistName:
                        isScoring && !isOwn && a1
                          ? String(a1?.shortName || a1?.displayName || '') || null
                          : null,
                      assistId: null,
                    });
                  }
                }
              }

              if (homeScore !== null && awayScore !== null) {
                htH = Math.min(htH, homeScore);
                htA = Math.min(htA, awayScore);
              }

              // Parse live technical statistics if available
              const hsMap = parseStatMap(homeNode);
              const asMap = parseStatMap(awayNode);
              let liveStats: MatchTechStats | null | undefined;
              if (
                (state === 'in' || state === 'post') &&
                ('possessionPct' in hsMap || 'totalShots' in hsMap)
              ) {
                liveStats = {
                  possession: [
                    Number((hsMap.possessionPct ?? 50).toFixed(1)),
                    Number((asMap.possessionPct ?? 50).toFixed(1)),
                  ],
                  shots: [Math.round(hsMap.totalShots ?? 0), Math.round(asMap.totalShots ?? 0)],
                  shotsOnTarget: [
                    Math.round(hsMap.shotsOnTarget ?? 0),
                    Math.round(asMap.shotsOnTarget ?? 0),
                  ],
                  corners: [Math.round(hsMap.wonCorners ?? 0), Math.round(asMap.wonCorners ?? 0)],
                  fouls: [
                    Math.round(hsMap.foulsCommitted ?? 0),
                    Math.round(asMap.foulsCommitted ?? 0),
                  ],
                };
              }

              const patch: Partial<MatchItem> = {
                status: state,
                statusLabel,
                homeScore,
                awayScore,
                htHomeScore: homeScore !== null ? htH : null,
                htAwayScore: awayScore !== null ? htA : null,
                homeRedCards: hRc,
                awayRedCards: aRc,
                homeYellowCards: hYc,
                awayYellowCards: aYc,
                ...(liveEvents && (!prev?.events?.length || state === 'in')
                  ? { events: liveEvents }
                  : {}),
                ...(liveStats ? { stats: liveStats } : {}),
              };

              if (state === 'post' && homeScore !== null && awayScore !== null && prev) {
                patch.settlement = settleLiveMatch(
                  homeScore,
                  awayScore,
                  htH,
                  htA,
                  prev.odds.asian.closeLine,
                  prev.odds.overUnder.line
                );
              }

              // Live Euro Odds update (STRICTLY pre-kickoff only: once kickoff arrives or state !== 'pre',
              // closing pre-match odds & pre-match AI predictions are permanently locked!)
              const rawOdds = comp?.odds?.[0];
              const prevKickoffMs = prev ? Date.parse(prev.kickoffUtc) : NaN;
              const isStrictlyPreKickoff =
                state === 'pre' && (!Number.isFinite(prevKickoffMs) || Date.now() < prevKickoffMs);
              if (rawOdds && prev && isStrictlyPreKickoff) {
                const ml = rawOdds.moneyline || {};
                const hc = americanToDec(ml?.home?.close?.odds);
                const dc =
                  americanToDec(ml?.draw?.close?.odds) ||
                  americanToDec(rawOdds?.drawOdds?.moneyLine);
                const ac = americanToDec(ml?.away?.close?.odds);
                if (hc && dc && ac) {
                  const ho = americanToDec(ml?.home?.open?.odds) || prev.odds.euro.open[0] || hc;
                  const do_ = americanToDec(ml?.draw?.open?.odds) || prev.odds.euro.open[1] || dc;
                  const ao = americanToDec(ml?.away?.open?.odds) || prev.odds.euro.open[2] || ac;
                  const inv = 1 / hc + 1 / dc + 1 / ac;
                  patch.odds = {
                    ...prev.odds,
                    source: 'espn_sportsbook',
                    euro: {
                      open: [ho, do_, ao],
                      close: [hc, dc, ac],
                      impliedProb: [
                        Number(((1 / hc / inv) * 100).toFixed(1)),
                        Number(((1 / dc / inv) * 100).toFixed(1)),
                        Number(((1 / ac / inv) * 100).toFixed(1)),
                      ],
                      returnRate: Number(((1 / inv) * 100).toFixed(1)),
                    },
                    marketSignals: computeMarketSignalsClient(
                      [ho, do_, ao],
                      [hc, dc, ac],
                      prev.odds.asian.openLine,
                      prev.odds.asian.closeLine
                    ),
                  };
                  oddsUpdatedCount++;
                }
              }

              updatedMatches.set(id, patch);
            }
          } catch (err) {
            failedReqCount++;
            reqBreakdown.push({
              leagueId: lid,
              ymd,
              ok: false,
              status: null,
              durationMs: Math.round(performance.now() - reqStart),
              events: 0,
              error: err instanceof Error ? err.message : '网络异常或超时',
            });
          } finally {
            window.clearTimeout(timer);
          }
        })()
      );
    }
  }

  await Promise.all(tasks);

  const totalDurMs = Math.round(performance.now() - batchStart);
  const totalReq = successReqCount + failedReqCount;
  logApiFetch({
    level: !anySuccess ? 'error' : failedReqCount > 0 ? 'warn' : 'success',
    source: 'ESPN 即时比分与赔率接口',
    action: 'LIVE_SCOREBOARD_SYNC',
    title: anySuccess
      ? `五大联赛即时比分拉取完成（更新 ${updatedMatches.size} 场 · 进行中 ${liveCount} 场）`
      : '五大联赛即时比分拉取失败（网络受限或超时）',
    summary: `请求 ${totalReq} 组联赛日期（成功 ${successReqCount} / 失败 ${failedReqCount}），覆盖日期 ${uniqueYmd.join('、')}；比分变动 ${scoreChangedIds.size} 场，即盘欧赔同步 ${oddsUpdatedCount} 场。`,
    leagueId: 'all',
    leagueName: '五大联赛',
    endpoint: `https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard?dates=${uniqueYmd.join(',')}`,
    httpStatus: anySuccess ? 200 : reqBreakdown.find((r) => r.status)?.status ?? null,
    durationMs: totalDurMs,
    recordCount: updatedMatches.size,
    details: {
      dates: uniqueYmd,
      successReqCount,
      failedReqCount,
      updatedMatchCount: updatedMatches.size,
      liveCount,
      scoreChangedCount: scoreChangedIds.size,
      oddsUpdatedCount,
      breakdown: reqBreakdown,
    },
    dedupeKey: `espn_scoreboard_${uniqueYmd.join('_')}`,
    dedupeWindowMs: 2500,
  });

  return {
    updatedMatches,
    scoreChangedIds,
    liveCount,
    fetchedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    online: anySuccess,
  };
}

function normPlayerName(raw: string | undefined | null): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function buildTeamOfficialLineupClient(
  rosterNode: any,
  clubPlayers: FutCard[]
): TeamOfficialLineup {
  const sorted = [...clubPlayers].sort((a, b) => b.ovr - a.ovr);
  const gks = sorted.filter((p) => p.position === 'GK');
  const outfield = sorted.filter((p) => p.position !== 'GK');
  const bestXi = gks.length > 0 ? [gks[0], ...outfield.slice(0, 10)] : sorted.slice(0, 11);
  const bestAvg =
    bestXi.length > 0
      ? Number((bestXi.reduce((s, p) => s + p.ovr, 0) / bestXi.length).toFixed(1))
      : null;
  const bestIdSet = new Set(bestXi.map((p) => p.id));

  const byEspnId = new Map<string, FutCard>();
  const byName = new Map<string, FutCard>();
  for (const p of clubPlayers) {
    const parts = p.id.split('_');
    if (parts.length >= 3) byEspnId.set(parts[parts.length - 1], p);
    const k1 = normPlayerName(p.name);
    const k2 = normPlayerName(p.shortName);
    if (k1) byName.set(k1, p);
    if (k2) byName.set(k2, p);
  }

  const rawRoster: any[] = Array.isArray(rosterNode?.roster) ? rosterNode.roster : [];
  const rawStarters = rawRoster.filter((x) => Boolean(x?.starter));
  if (rawStarters.length < 9) {
    return {
      confirmed: false,
      formation: rosterNode?.formation || null,
      starters: [],
      confirmedAvgOvr: null,
      bestAvgOvr: bestAvg,
      ovrDrop: 0,
      rotatedCoreCount: 0,
      rotatedCoreNames: [],
      missingKeyRoles: [],
      rotationLevel: 'full_strength',
      summaryZh: '官方首发尚未公布（通常于赛前 45~60 分钟发布）',
    };
  }

  const starters: ConfirmedStarterEntry[] = [];
  const confirmedCardIds = new Set<string>();
  const ovrVals: number[] = [];

  for (const st of rawStarters.slice(0, 11)) {
    const ath = st?.athlete || {};
    const aid = String(ath?.id || '');
    const dispName = String(ath?.displayName || ath?.shortName || '首发球员').trim();
    let posAbbr = String(st?.position?.abbreviation || '').toUpperCase();
    if (posAbbr === 'G') posAbbr = 'GK';
    const jersey = String(st?.jersey || '');

    const matched =
      byEspnId.get(aid) ||
      byName.get(normPlayerName(dispName)) ||
      byName.get(normPlayerName(ath?.shortName)) ||
      null;

    if (matched) {
      confirmedCardIds.add(matched.id);
      ovrVals.push(matched.ovr);
    } else {
      ovrVals.push(Math.max(64, (bestAvg ?? 75) - 7.5));
    }

    starters.push({
      espnId: aid,
      cardId: matched ? matched.id : null,
      name: matched ? matched.nameZh || matched.shortName : dispName,
      position: matched ? matched.position : posAbbr || 'MF',
      jersey,
      ovr: matched ? matched.ovr : null,
      isRegularCore: Boolean(matched && bestIdSet.has(matched.id)),
    });
  }

  const confirmedAvg = Number(
    (ovrVals.reduce((s, v) => s + v, 0) / Math.max(1, ovrVals.length)).toFixed(1)
  );
  const ovrDrop = Number((confirmedAvg - (bestAvg ?? confirmedAvg)).toFixed(1));
  const missingCore = bestXi
    .filter((p) => !confirmedCardIds.has(p.id))
    .sort((a, b) => b.ovr - a.ovr);
  const rotatedCoreNames = missingCore.slice(0, 5).map((p) => p.nameZh || p.shortName);
  const rotatedCoreCount = missingCore.length;

  const missingKeyRoles: string[] = [];
  if (gks[0] && !confirmedCardIds.has(gks[0].id) && gks[0].ovr >= 75) {
    missingKeyRoles.push(`主力门将缺阵(${gks[0].nameZh || gks[0].shortName})`);
  }
  const topAtt = bestXi.find((p) => p.positionGroup === 'FWD');
  if (topAtt && !confirmedCardIds.has(topAtt.id) && topAtt.ovr >= 78) {
    missingKeyRoles.push(`锋线头牌缺席(${topAtt.nameZh || topAtt.shortName})`);
  }
  const topMid = bestXi.find((p) => p.positionGroup === 'MID');
  if (topMid && !confirmedCardIds.has(topMid.id) && topMid.ovr >= 78) {
    missingKeyRoles.push(`中场核心缺席(${topMid.nameZh || topMid.shortName})`);
  }
  const topDef = bestXi.find((p) => p.positionGroup === 'DEF');
  if (topDef && !confirmedCardIds.has(topDef.id) && topDef.ovr >= 78) {
    missingKeyRoles.push(`防线统帅缺席(${topDef.nameZh || topDef.shortName})`);
  }

  let rotationLevel: 'full_strength' | 'minor' | 'heavy' = 'full_strength';
  let summaryZh = `官方首发全主力出战（首发均评 ${confirmedAvg.toFixed(1)} vs 理论最强 ${(bestAvg ?? confirmedAvg).toFixed(1)}）`;
  if (rotatedCoreCount >= 4 || ovrDrop <= -2.4) {
    rotationLevel = 'heavy';
    summaryZh = `官方首发大轮换：${rotatedCoreCount}名常规主力缺席（${rotatedCoreNames.slice(0, 3).join('、')}），首发均评较最强阵降 ${ovrDrop.toFixed(1)}`;
  } else if (rotatedCoreCount >= 2 || ovrDrop <= -1.0 || missingKeyRoles.length >= 1) {
    rotationLevel = 'minor';
    summaryZh = `官方首发局部轮换：${rotatedCoreCount}名主力未首发（${rotatedCoreNames.slice(0, 2).join('、') || '常规微调'}），均评变化 ${ovrDrop >= 0 ? '+' : ''}${ovrDrop.toFixed(1)}`;
  }

  return {
    confirmed: true,
    formation: rosterNode?.formation || null,
    starters,
    confirmedAvgOvr: confirmedAvg,
    bestAvgOvr: bestAvg,
    ovrDrop,
    rotatedCoreCount,
    rotatedCoreNames,
    missingKeyRoles: missingKeyRoles.slice(0, 3),
    rotationLevel,
    summaryZh,
  };
}

/**
 * Fetches confirmed official starting XIs directly from ESPN summary API (typically available 45-60 mins before kickoff).
 */
export async function fetchOfficialLineupForMatch(
  match: MatchItem,
  homeSquad: FutCard[],
  awaySquad: FutCard[]
): Promise<{ lineups: MatchOfficialLineups | null; error?: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  const t0 = performance.now();
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${match.leagueId}/summary?event=${match.id}`;
  const matchLabel = `${match.homeNameZh} vs ${match.awayNameZh}`;
  try {
    const res = await fetch(url, { signal: controller.signal });
    const dur = Math.round(performance.now() - t0);
    if (!res.ok) {
      logApiFetch({
        level: 'error',
        source: 'ESPN 赛事首发详情接口',
        action: 'ESPN_SUMMARY_FAILED',
        title: `拉取 ${matchLabel} 官方首发接口失败`,
        summary: `ESPN 接口返回 HTTP ${res.status}`,
        leagueId: match.leagueId,
        matchId: match.id,
        matchLabel,
        endpoint: url,
        httpStatus: res.status,
        durationMs: dur,
      });
      return { lineups: null, error: `ESPN 接口返回 HTTP ${res.status}` };
    }
    const data = await res.json();
    const rosters: any[] = Array.isArray(data?.rosters) ? data.rosters : [];
    logApiFetch({
      level: rosters.length >= 2 ? 'success' : 'info',
      source: 'ESPN 赛事首发详情接口',
      action: 'ESPN_SUMMARY_FETCHED',
      title: `拉取 ${matchLabel} 赛事 Summary 数据`,
      summary: rosters.length >= 2 ? `返回 ${rosters.length} 支球队大名单节点` : '暂未返回官方首发名单节点',
      leagueId: match.leagueId,
      matchId: match.id,
      matchLabel,
      endpoint: url,
      httpStatus: res.status,
      durationMs: dur,
      recordCount: rosters.length,
    });
    if (rosters.length < 2) {
      logPrematchLineup({
        level: 'info',
        source: '官方首发手动探测',
        action: 'LINEUP_AWAITING_SHEET',
        title: `${matchLabel} 官方首发暂未公布`,
        summary: 'ESPN 暂未发布本场官方首发名单（通常赛前 45~60 分钟公布）',
        leagueId: match.leagueId,
        matchId: match.id,
        matchLabel,
        lineupPhase: 'awaiting_sheet',
      });
      return { lineups: null, error: 'ESPN 暂未发布本场官方首发名单（通常赛前 45~60 分钟公布）' };
    }
    const hNode = rosters.find((r) => r?.homeAway === 'home') || rosters[0];
    const aNode = rosters.find((r) => r?.homeAway === 'away') || rosters[1];

    const home = buildTeamOfficialLineupClient(hNode, homeSquad);
    const away = buildTeamOfficialLineupClient(aNode, awaySquad);
    const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });

    const phase =
      home.confirmed && away.confirmed
        ? 'confirmed'
        : home.confirmed || away.confirmed
        ? 'partial'
        : 'awaiting_sheet';
    logPrematchLineup({
      level: phase === 'confirmed' ? 'success' : 'info',
      source: '官方首发手动探测',
      action: phase === 'confirmed' ? 'LINEUP_CONFIRMED' : phase === 'partial' ? 'LINEUP_PARTIAL' : 'LINEUP_AWAITING_SHEET',
      title: `${matchLabel} ${phase === 'confirmed' ? '双方官方首发已确认' : phase === 'partial' ? '单边官方首发已确认' : '等待首发名单'}`,
      summary: `主队：${home.summaryZh}；客队：${away.summaryZh}`,
      leagueId: match.leagueId,
      matchId: match.id,
      matchLabel,
      lineupPhase: phase,
      homeFormation: home.formation,
      awayFormation: away.formation,
    });

    return {
      lineups: {
        fetchedAt: nowStr,
        source: 'espn_summary',
        home,
        away,
      },
    };
  } catch (err) {
    logApiFetch({
      level: 'error',
      source: 'ESPN 赛事首发详情接口',
      action: 'ESPN_SUMMARY_ERROR',
      title: `拉取 ${matchLabel} 官方首发超时或异常`,
      summary: err instanceof Error ? err.message : '拉取官方首发超时或网络受限',
      leagueId: match.leagueId,
      matchId: match.id,
      matchLabel,
      endpoint: url,
      durationMs: Math.round(performance.now() - t0),
    });
    return { lineups: null, error: '拉取官方首发超时或网络受限，请稍后重试' };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Computes a live client-side AI win-rate adjustment preview when official starting XIs reveal major rotation.
 */
export function computeLiveLineupAdjustedPreview(
  pred: MatchPrediction,
  lineups: MatchOfficialLineups
): {
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  shiftNote: string;
  bankerVetoed: boolean;
} | null {
  if (!lineups.home.confirmed && !lineups.away.confirmed) return null;
  const hDelta = lineups.home.confirmed
    ? Math.max(-14, Math.min(4, lineups.home.ovrDrop * 2.6 - lineups.home.missingKeyRoles.length * 2.0))
    : 0;
  const aDelta = lineups.away.confirmed
    ? Math.max(-14, Math.min(4, lineups.away.ovrDrop * 2.6 - lineups.away.missingKeyRoles.length * 2.0))
    : 0;
  const netShift = Number((hDelta - aDelta).toFixed(1));
  if (Math.abs(netShift) < 0.8 && lineups.home.rotationLevel === 'full_strength' && lineups.away.rotationLevel === 'full_strength') {
    return {
      homeWinProb: pred.homeWinProb,
      drawProb: pred.drawProb,
      awayWinProb: pred.awayWinProb,
      shiftNote: '双方基本全主力出战，临场胜率与赛前推演高度一致',
      bankerVetoed: false,
    };
  }

  const rawH = Math.max(5, pred.homeWinProb + netShift * 0.78);
  const rawA = Math.max(5, pred.awayWinProb - netShift * 0.78);
  const rawD = Math.max(12, pred.drawProb + (Math.abs(netShift) >= 4 ? 1.5 : 0));
  const sum = rawH + rawD + rawA;
  const hw = Number(((rawH / sum) * 100).toFixed(1));
  const dr = Number(((rawD / sum) * 100).toFixed(1));
  const aw = Number((100 - hw - dr).toFixed(1));

  const bankerVetoed =
    Boolean(pred.isBanker) &&
    ((pred.pickCode === '3' && lineups.home.rotationLevel === 'heavy') ||
      (pred.pickCode === '0' && lineups.away.rotationLevel === 'heavy'));

  const shiftNote =
    netShift <= -1.5
      ? `主队轮换折损更重，临场校准主胜胜率 ${hw >= pred.homeWinProb ? '+' : ''}${(hw - pred.homeWinProb).toFixed(1)}%${bankerVetoed ? '（触发稳胆大轮换预警）' : ''}`
      : netShift >= 1.5
      ? `客队轮换折损更重，临场校准主胜胜率 +${(hw - pred.homeWinProb).toFixed(1)}%${bankerVetoed ? '（触发稳胆大轮换预警）' : ''}`
      : '官方首发存在局部轮换，临场胜率微调';

  return {
    homeWinProb: hw,
    drawProb: dr,
    awayWinProb: aw,
    shiftNote,
    bankerVetoed,
  };
}
