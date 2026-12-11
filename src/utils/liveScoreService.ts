import {
  LeagueId,
  MatchItem,
  MatchSettlement,
  MatchStatus,
  MatchTechStats,
  MatchTimelineEvent,
  SimOutcomeCode,
} from '../types/football';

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

  const tasks: Promise<void>[] = [];
  for (const lid of TOP5_LEAGUE_IDS) {
    for (const ymd of uniqueYmd) {
      tasks.push(
        (async () => {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 7000);
          try {
            const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${lid}/scoreboard?dates=${ymd}`;
            const res = await fetch(url, { signal: controller.signal });
            if (!res.ok) return;
            const data = await res.json();
            anySuccess = true;

            for (const ev of data?.events || []) {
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

              // Live Euro Odds update if provided
              const rawOdds = comp?.odds?.[0];
              if (rawOdds && prev) {
                const ml = rawOdds.moneyline || {};
                const hc = americanToDec(ml?.home?.close?.odds);
                const dc =
                  americanToDec(ml?.draw?.close?.odds) ||
                  americanToDec(rawOdds?.drawOdds?.moneyLine);
                const ac = americanToDec(ml?.away?.close?.odds);
                if (hc && dc && ac) {
                  const inv = 1 / hc + 1 / dc + 1 / ac;
                  patch.odds = {
                    ...prev.odds,
                    source: 'espn_sportsbook',
                    euro: {
                      ...prev.odds.euro,
                      close: [hc, dc, ac],
                      impliedProb: [
                        Number(((1 / hc / inv) * 100).toFixed(1)),
                        Number(((1 / dc / inv) * 100).toFixed(1)),
                        Number(((1 / ac / inv) * 100).toFixed(1)),
                      ],
                      returnRate: Number(((1 / inv) * 100).toFixed(1)),
                    },
                  };
                }
              }

              updatedMatches.set(id, patch);
            }
          } catch {
            // Graceful fallback on network/sandbox/CORS failure
          } finally {
            window.clearTimeout(timer);
          }
        })()
      );
    }
  }

  await Promise.all(tasks);

  return {
    updatedMatches,
    scoreChangedIds,
    liveCount,
    fetchedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    online: anySuccess,
  };
}
