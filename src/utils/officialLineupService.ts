import {
  ClubSummary,
  ExactScoreProb,
  FutCard,
  LateWarmupSwap,
  LeagueId,
  MatchItem,
  MatchLineupBadgeInfo,
  OfficialBenchEntry,
  OfficialLineupPhase,
  OfficialMatchLineupSnapshot,
  OfficialPlayerMatchMeta,
  OfficialRotationDiff,
  OfficialTeamLineup,
  PositionGroup,
  RecalibratedPredictionResult,
} from '../types/football';
import { buildBestLineupForClub, FORMATIONS, PitchSlot } from './lineupBuilder';
import { logAiPredictionUpdate, logApiFetch, logPrematchLineup } from './systemLogService';

export type LineupProbeTrigger =
  | 'auto_scheduler'
  | 'modal_open'
  | 'manual_probe'
  | 'live_refresh'
  | 'log_center_probe';

/** Official team sheets typically drop 55-75m before kickoff; start auto-probing at T-85m */
export const PRE_KICKOFF_PROBE_MINUTES = 85;

/** Final mandatory pre-kickoff official lineup pull & freeze cutoff: T-15m before kickoff */
export const FINAL_LINEUP_CUTOFF_MINUTES = 15;

interface RawEspnSideRoster {
  isOfficial: boolean;
  formation: string | null;
  starters: OfficialPlayerMatchMeta[];
  bench: OfficialPlayerMatchMeta[];
}

interface CachedRawEntry {
  fetchedAtMs: number;
  fetchedAtLabel: string;
  fetchedMinutesToKickoff: number;
  home: RawEspnSideRoster | null;
  away: RawEspnSideRoster | null;
  networkOk: boolean;
  /** Recorded from an earlier T>15m pull to detect warm-up replacements at T-15m */
  initialHomeStarterIds?: string[];
  initialAwayStarterIds?: string[];
  /** True once the T<=15m final pre-kickoff pull has succeeded; halts further pre-match polling */
  finalPreKickoffLocked: boolean;
  finalLockedAt: string | null;
  /** Epoch ms when official XI last recalibrated pre-match AI win-rate (never overwritten post-kickoff) */
  recalibratedAtMs?: number;
  /** Frozen pre-kickoff official-XI recalibrated prediction (strictly locked before kickoff; never mutated in-play/post-match) */
  frozenRecalibratedPrediction?: RecalibratedPredictionResult | null;
  /** True once post-match summary with final sub minutes has been archived */
  postMatchArchived?: boolean;
}

const rawRosterCache = new Map<string, CachedRawEntry>();
const STORAGE_KEY = 'efm_official_xi_locks_v2';

const FORMATION_ALIASES: Record<string, string> = {
  '4-1-2-1-2': '4-3-1-2',
  '4-4-2-diamond': '4-3-1-2',
  '4-2-3-1-wide': '4-2-3-1',
  '4-3-3-attack': '4-3-3',
  '4-3-3-defend': '4-3-3',
};

function stripAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim();
}

function formatNowHhMmSs(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

export function getMinutesToKickoff(kickoffUtc: string): number {
  const ts = Date.parse(kickoffUtc);
  if (!Number.isFinite(ts)) return 9999;
  return Math.round((ts - Date.now()) / 60_000);
}

export function getMsUntilPreKickoffMark(kickoffUtc: string, minutesBefore: number): number {
  const ts = Date.parse(kickoffUtc);
  if (!Number.isFinite(ts)) return -1;
  return ts - minutesBefore * 60_000 - Date.now();
}

function loadPersistedCacheMap(): Record<string, CachedRawEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // ignore storage errors
  }
  return {};
}

function readCachedEntry(matchId: string): CachedRawEntry | null {
  const mem = rawRosterCache.get(matchId);
  if (mem) return mem;
  const disk = loadPersistedCacheMap()[matchId];
  if (disk && typeof disk.fetchedAtMs === 'number') {
    rawRosterCache.set(matchId, disk);
    return disk;
  }
  return null;
}

function persistCachedEntry(matchId: string, entry: CachedRawEntry): void {
  rawRosterCache.set(matchId, entry);
  if (typeof window === 'undefined') return;
  if (!entry.home?.isOfficial && !entry.away?.isOfficial && !entry.finalPreKickoffLocked) {
    return;
  }
  try {
    const map = loadPersistedCacheMap();
    map[matchId] = entry;
    // Keep most recent 36 match snapshots so localStorage stays compact
    const keys = Object.keys(map);
    if (keys.length > 36) {
      keys
        .sort((a, b) => (map[a]?.fetchedAtMs || 0) - (map[b]?.fetchedAtMs || 0))
        .slice(0, keys.length - 36)
        .forEach((k) => delete map[k]);
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

/**
 * Determines whether we can reuse `existing` or MUST perform a network pull:
 * - T > 15m (`pre`):
 *   - If both teams' initial official XI are already cached, reuse until T <= 15m (saves redundant calls!).
 *   - If still awaiting/partial, re-poll every 60s.
 * - T <= 15m (`pre`, i.e. T-15m final pull cutoff reached!):
 *   - If `!existing.finalPreKickoffLocked`: MUST perform the FINAL fresh pull right now (even if an earlier T-60m cache existed!), then lock!
 *   - Once `existing.finalPreKickoffLocked === true`: STOP all further automatic pre-kickoff pulls!
 * - `post` (finished): fetch once if not yet archived with post-match substitution minutes, then lock permanently.
 */
function shouldReuseCachedEntry(
  match: MatchItem,
  minutesToKickoff: number,
  existing: CachedRawEntry | null,
  forceRefresh: boolean
): boolean {
  if (!existing || forceRefresh) return false;

  if (match.status === 'post') {
    return Boolean(existing.postMatchArchived && existing.home?.isOfficial && existing.away?.isOfficial);
  }

  if (match.status === 'in') {
    // Once final pre-kickoff starters were locked, do not re-poll pre-match lineup;
    // if user never opened pre-match, fetch once when opening live match (TTL 5m for sub minutes)
    if (existing.finalPreKickoffLocked && Date.now() - existing.fetchedAtMs < 5 * 60_000) {
      return true;
    }
    return false;
  }

  // match.status === 'pre'
  if (minutesToKickoff <= FINAL_LINEUP_CUTOFF_MINUTES) {
    // Inside [T-15m .. Kickoff]: reuse ONLY if the T-15m final pull has already been executed & locked!
    return existing.finalPreKickoffLocked;
  }

  // Inside [T-85m .. T-16m] pre-warmup window:
  const bothConfirmed = Boolean(existing.home?.isOfficial && existing.away?.isOfficial);
  if (bothConfirmed) {
    // Initial sheet already captured; hold until T-15m final mandatory check
    return true;
  }
  return Date.now() - existing.fetchedAtMs < 60_000;
}

/* ============================================================================
 * 1. Parse ESPN Match Summary `rosters` Node
 * ========================================================================== */

function extractSubInfo(
  rawFlag: unknown,
  plays: any[] | undefined,
  kind: 'in' | 'out'
): { flag: boolean; minute: string | null } {
  let flag = false;
  let minute: string | null = null;

  if (typeof rawFlag === 'boolean') {
    flag = rawFlag;
  } else if (rawFlag && typeof rawFlag === 'object') {
    const obj = rawFlag as Record<string, any>;
    flag = Boolean(obj.didSub ?? true);
    if (obj.clock?.displayValue) {
      minute = String(obj.clock.displayValue);
    }
  }

  if (Array.isArray(plays)) {
    for (const p of plays) {
      if (!p || !p.substitution) continue;
      if (kind === 'in' && p.subbedIn) {
        flag = true;
        minute = String(p.clock?.displayValue || minute || '');
      }
      if (kind === 'out' && p.subbedOut) {
        flag = true;
        minute = String(p.clock?.displayValue || minute || '');
      }
    }
  }

  return { flag, minute: minute || null };
}

function parseSingleSideRoster(node: Record<string, any> | undefined): RawEspnSideRoster | null {
  if (!node || !Array.isArray(node.roster) || node.roster.length === 0) {
    return null;
  }

  const rawFormation = node.formation ? String(node.formation).trim() : null;
  const starters: OfficialPlayerMatchMeta[] = [];
  const bench: OfficialPlayerMatchMeta[] = [];

  for (const item of node.roster) {
    const ath = item?.athlete || {};
    const aid = String(ath?.id || '').trim();
    const displayName = String(
      ath?.displayName || ath?.fullName || ath?.shortName || item?.displayName || ''
    ).trim();
    if (!aid && !displayName) continue;

    const isStarter = Boolean(item?.starter);
    const fpRaw = Number.parseInt(String(item?.formationPlace ?? ''), 10);
    const formationPlace = Number.isFinite(fpRaw) && fpRaw >= 1 && fpRaw <= 11 ? fpRaw : null;
    const jersey = String(item?.jersey || ath?.jersey || '').trim();
    const espnPosition = String(
      item?.position?.abbreviation || ath?.position?.abbreviation || ''
    )
      .trim()
      .toUpperCase();

    const plays = Array.isArray(item?.plays) ? item.plays : undefined;
    const subIn = extractSubInfo(item?.subbedIn, plays, 'in');
    const subOut = extractSubInfo(item?.subbedOut, plays, 'out');

    let yellowCard = false;
    let redCard = false;
    let goals = 0;
    if (Array.isArray(plays)) {
      for (const p of plays) {
        if (p?.yellowCard) yellowCard = true;
        if (p?.redCard) redCard = true;
        if (p?.scoringPlay && !p?.shootout && !p?.ownGoal) goals++;
      }
    }

    const meta: OfficialPlayerMatchMeta = {
      espnAthleteId: aid,
      displayName,
      jersey,
      espnPosition,
      formationPlace,
      isStarter,
      subbedIn: subIn.flag,
      subInMinute: subIn.minute,
      subbedOut: subOut.flag,
      subOutMinute: subOut.minute,
      yellowCard,
      redCard,
      goals,
    };

    if (isStarter) starters.push(meta);
    else bench.push(meta);
  }

  starters.sort((a, b) => (a.formationPlace ?? 99) - (b.formationPlace ?? 99));
  bench.sort((a, b) => Number(b.subbedIn) - Number(a.subbedIn));

  return {
    isOfficial: starters.length === 11,
    formation: rawFormation,
    starters,
    bench,
  };
}

function starterTokenList(side: RawEspnSideRoster | null): string[] | undefined {
  if (!side || !side.isOfficial) return undefined;
  return side.starters.map((s) => s.espnAthleteId || stripAccents(s.displayName)).filter(Boolean);
}

async function fetchRawEspnMatchRosters(
  match: MatchItem,
  minutesToKickoff: number,
  forceRefresh = false,
  trigger: LineupProbeTrigger = 'auto_scheduler'
): Promise<{ entry: CachedRawEntry; fromNetwork: boolean; prevEntry: CachedRawEntry | null }> {
  const prev = readCachedEntry(match.id);
  if (shouldReuseCachedEntry(match, minutesToKickoff, prev, forceRefresh)) {
    return { entry: prev!, fromNetwork: false, prevEntry: prev };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 7500);
  const homeEspnTeamId = match.homeClubId.split('_')[1] || '';
  const awayEspnTeamId = match.awayClubId.split('_')[1] || '';
  const isAtOrPastFinalCutoff =
    match.status !== 'pre' || minutesToKickoff <= FINAL_LINEUP_CUTOFF_MINUTES;
  const matchLabel = `${match.homeNameZh} vs ${match.awayNameZh}`;
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${match.leagueId}/summary?event=${match.id}`;
  const t0 = performance.now();

  try {
    const res = await fetch(url, { signal: controller.signal });
    const durMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      logApiFetch({
        level: 'error',
        source: 'ESPN 赛事阵容 Summary 接口',
        action: 'ESPN_SUMMARY_HTTP_ERROR',
        title: `${matchLabel} 官方阵容接口请求失败 (HTTP ${res.status})`,
        summary: `触发来源：${trigger}，返回状态码 HTTP ${res.status}`,
        leagueId: match.leagueId,
        matchId: match.id,
        matchLabel,
        endpoint: url,
        httpStatus: res.status,
        durationMs: durMs,
        details: { trigger, minutesToKickoff, matchStatus: match.status },
      });
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const rosters: Record<string, any>[] = Array.isArray(data?.rosters) ? data.rosters : [];

    const homeNode =
      rosters.find((r) => r?.homeAway === 'home') ||
      rosters.find((r) => String(r?.team?.id || '') === homeEspnTeamId);
    const awayNode =
      rosters.find((r) => r?.homeAway === 'away') ||
      rosters.find((r) => String(r?.team?.id || '') === awayEspnTeamId);

    const homeParsed = parseSingleSideRoster(homeNode);
    const awayParsed = parseSingleSideRoster(awayNode);
    const nowLabel = formatNowHhMmSs();

    const confirmedSides =
      (homeParsed?.isOfficial ? 1 : 0) + (awayParsed?.isOfficial ? 1 : 0);
    logApiFetch({
      level: confirmedSides > 0 ? 'success' : 'info',
      source: 'ESPN 赛事阵容 Summary 接口',
      action: 'ESPN_SUMMARY_FETCHED',
      title: `${matchLabel} 赛事大名单接口响应（${confirmedSides === 2 ? '双边首发就绪' : confirmedSides === 1 ? '单边首发就绪' : '暂未公布首发'}）`,
      summary: `触发源 ${trigger} · 返回 ${rosters.length} 队名单节点，主队首发 ${homeParsed?.starters.length ?? 0} 人 / 客队首发 ${awayParsed?.starters.length ?? 0} 人`,
      leagueId: match.leagueId,
      matchId: match.id,
      matchLabel,
      endpoint: url,
      httpStatus: res.status,
      durationMs: durMs,
      recordCount: (homeParsed?.starters.length ?? 0) + (awayParsed?.starters.length ?? 0),
      cacheHit: false,
      details: {
        trigger,
        matchStatus: match.status,
        minutesToKickoff,
        homeFormation: homeParsed?.formation ?? null,
        awayFormation: awayParsed?.formation ?? null,
        homeStarters: homeParsed?.starters.length ?? 0,
        awayStarters: awayParsed?.starters.length ?? 0,
      },
      dedupeKey: `espn_summary_${match.id}_${confirmedSides}`,
      dedupeWindowMs: 2500,
    });

    // Preserve first T>15m confirmed starter list so T-15m final pull can detect warm-up changes!
    const initialHomeStarterIds =
      prev?.initialHomeStarterIds ||
      (!isAtOrPastFinalCutoff ? starterTokenList(homeParsed) : undefined);
    const initialAwayStarterIds =
      prev?.initialAwayStarterIds ||
      (!isAtOrPastFinalCutoff ? starterTokenList(awayParsed) : undefined);

    const nowMs = Date.now();
    const kickoffMs = Date.parse(match.kickoffUtc);
    const isBeforeKickoff = Number.isFinite(kickoffMs) ? nowMs < kickoffMs : match.status === 'pre';
    const hasAnyOfficial = Boolean(homeParsed?.isOfficial || awayParsed?.isOfficial);
    const recalibratedAtMs =
      match.status === 'pre' && isBeforeKickoff && hasAnyOfficial
        ? nowMs
        : prev?.recalibratedAtMs && (!Number.isFinite(kickoffMs) || prev.recalibratedAtMs < kickoffMs)
        ? prev.recalibratedAtMs
        : undefined;

    const entry: CachedRawEntry = {
      fetchedAtMs: nowMs,
      fetchedAtLabel: nowLabel,
      fetchedMinutesToKickoff: minutesToKickoff,
      home: homeParsed,
      away: awayParsed,
      networkOk: true,
      initialHomeStarterIds,
      initialAwayStarterIds,
      finalPreKickoffLocked: isBeforeKickoff
        ? isAtOrPastFinalCutoff
        : Boolean(prev?.finalPreKickoffLocked),
      finalLockedAt: isBeforeKickoff && isAtOrPastFinalCutoff
        ? prev?.finalLockedAt || nowLabel
        : prev?.finalLockedAt || null,
      recalibratedAtMs,
      frozenRecalibratedPrediction: prev?.frozenRecalibratedPrediction,
      postMatchArchived: match.status === 'post',
    };
    persistCachedEntry(match.id, entry);
    return { entry, fromNetwork: true, prevEntry: prev };
  } catch (err) {
    const durMs = Math.round(performance.now() - t0);
    if (!(err instanceof Error && err.message.startsWith('HTTP '))) {
      logApiFetch({
        level: 'error',
        source: 'ESPN 赛事阵容 Summary 接口',
        action: 'ESPN_SUMMARY_NETWORK_ERROR',
        title: `${matchLabel} 官方阵容接口请求异常`,
        summary: `触发来源：${trigger}，错误：${err instanceof Error ? err.message : '网络超时或受限'}`,
        leagueId: match.leagueId,
        matchId: match.id,
        matchLabel,
        endpoint: url,
        httpStatus: null,
        durationMs: durMs,
        details: { trigger, minutesToKickoff, matchStatus: match.status },
      });
    }
    if (prev) {
      return { entry: prev, fromNetwork: false, prevEntry: prev };
    }
    const fallback: CachedRawEntry = {
      fetchedAtMs: Date.now(),
      fetchedAtLabel: formatNowHhMmSs(),
      fetchedMinutesToKickoff: minutesToKickoff,
      home: null,
      away: null,
      networkOk: false,
      finalPreKickoffLocked: false,
      finalLockedAt: null,
    };
    rawRosterCache.set(match.id, fallback);
    return { entry: fallback, fromNetwork: true, prevEntry: prev };
  } finally {
    window.clearTimeout(timer);
  }
}

/* ============================================================================
 * 2. Dynamic Formation Coordinate Generator + Global Optimal 11-Slot Assignment
 * ========================================================================== */

export function resolveFormationSlots(
  rawFormation: string | null | undefined,
  fallbackFormation?: string | null
): { formationLabel: string; slots: PitchSlot[] } {
  const cleaned = (rawFormation || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^0-9-]/g, '');
  const aliased = FORMATION_ALIASES[cleaned] || cleaned;

  if (aliased && FORMATIONS[aliased]) {
    return { formationLabel: aliased, slots: FORMATIONS[aliased] };
  }

  const parts = aliased
    .split('-')
    .map((n) => Number.parseInt(n, 10))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 6);
  const outfieldSum = parts.reduce((s, n) => s + n, 0);

  if (parts.length >= 2 && parts.length <= 5 && outfieldSum === 10) {
    const dynamicSlots: PitchSlot[] = [];
    const lineCount = parts.length;
    for (let li = lineCount - 1; li >= 0; li--) {
      const count = parts[li];
      const progress = lineCount === 1 ? 0.5 : li / (lineCount - 1);
      const y = Math.round(73 - progress * 60);
      const group: 'DEF' | 'MID' | 'FWD' =
        li === 0 ? 'DEF' : li === lineCount - 1 ? 'FWD' : 'MID';

      for (let ci = 0; ci < count; ci++) {
        const x =
          count === 1
            ? 50
            : count === 2
            ? ci === 0
              ? 36
              : 64
            : Math.round(13 + (ci * 74) / (count - 1));

        const isLeft = x < 34;
        const isRight = x > 66;
        let role = 'CM';
        let preferPos = ['CM', 'CDM', 'CAM'];

        if (group === 'DEF') {
          if (isLeft) {
            role = count >= 5 ? 'LWB' : 'LB';
            preferPos = ['LB', 'LWB', 'CB'];
          } else if (isRight) {
            role = count >= 5 ? 'RWB' : 'RB';
            preferPos = ['RB', 'RWB', 'CB'];
          } else {
            role = 'CB';
            preferPos = ['CB', 'CDM'];
          }
        } else if (group === 'FWD') {
          if (isLeft && count >= 3) {
            role = 'LW';
            preferPos = ['LW', 'LM', 'ST', 'CF'];
          } else if (isRight && count >= 3) {
            role = 'RW';
            preferPos = ['RW', 'RM', 'ST', 'CF'];
          } else {
            role = 'ST';
            preferPos = ['ST', 'CF', 'CAM'];
          }
        } else {
          const isHolding = li === 1 && lineCount >= 4;
          const isAttacking = li === lineCount - 2 && lineCount >= 4;
          if (isLeft) {
            role = isAttacking ? 'LAM' : 'LM';
            preferPos = ['LM', 'LW', 'CAM', 'CM'];
          } else if (isRight) {
            role = isAttacking ? 'RAM' : 'RM';
            preferPos = ['RM', 'RW', 'CAM', 'CM'];
          } else if (isHolding) {
            role = 'CDM';
            preferPos = ['CDM', 'CM'];
          } else if (isAttacking) {
            role = 'CAM';
            preferPos = ['CAM', 'CF', 'CM'];
          } else {
            role = 'CM';
            preferPos = ['CM', 'CDM', 'CAM'];
          }
        }

        dynamicSlots.push({ role, preferPos, preferGroup: group, x, y });
      }
    }
    dynamicSlots.push({ role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 });
    return { formationLabel: aliased, slots: dynamicSlots };
  }

  const fb =
    fallbackFormation && FORMATIONS[fallbackFormation] ? fallbackFormation : '4-2-3-1';
  return { formationLabel: fb, slots: FORMATIONS[fb] };
}

function inferPositionFromEspn(
  espnPos: string,
  formationPlace: number | null
): {
  pos: string;
  group: PositionGroup;
  isGK: boolean;
} {
  if (espnPos === 'G' || espnPos === 'GK' || formationPlace === 1) {
    return { pos: 'GK', group: 'GK', isGK: true };
  }
  if (['LB', 'LWB'].includes(espnPos) || formationPlace === 3) {
    return { pos: 'LB', group: 'DEF', isGK: false };
  }
  if (['RB', 'RWB'].includes(espnPos) || formationPlace === 2) {
    return { pos: 'RB', group: 'DEF', isGK: false };
  }
  if (espnPos.startsWith('CD') || espnPos === 'D' || espnPos === 'CB' || espnPos === 'SW') {
    return { pos: 'CB', group: 'DEF', isGK: false };
  }
  if (espnPos === 'DM' || espnPos === 'CDM' || formationPlace === 4) {
    return { pos: 'CDM', group: 'MID', isGK: false };
  }
  if (espnPos === 'AM' || espnPos === 'CAM' || formationPlace === 10) {
    return { pos: 'CAM', group: 'MID', isGK: false };
  }
  if (espnPos === 'LM') return { pos: 'LM', group: 'MID', isGK: false };
  if (espnPos === 'RM') return { pos: 'RM', group: 'MID', isGK: false };
  if (espnPos === 'LW' || espnPos === 'LF') return { pos: 'LW', group: 'FWD', isGK: false };
  if (espnPos === 'RW' || espnPos === 'RF') return { pos: 'RW', group: 'FWD', isGK: false };
  if (['F', 'CF', 'ST'].includes(espnPos) || formationPlace === 9) {
    return { pos: 'ST', group: 'FWD', isGK: false };
  }
  return { pos: 'CM', group: 'MID', isGK: false };
}

function resolvePlayerCard(
  meta: OfficialPlayerMatchMeta,
  leagueId: LeagueId,
  club: ClubSummary | null,
  clubSquad: FutCard[],
  globalCardById: Map<string, FutCard>
): { card: FutCard; synthesized: boolean } {
  if (meta.espnAthleteId) {
    const exactId = `p_${leagueId}_${meta.espnAthleteId}`;
    const clubHit = clubSquad.find((c) => c.id === exactId);
    if (clubHit) return { card: clubHit, synthesized: false };
    const globalHit = globalCardById.get(exactId);
    if (globalHit) return { card: globalHit, synthesized: false };
  }

  if (meta.jersey) {
    const jerseyHit = clubSquad.find((c) => c.jersey && String(c.jersey) === meta.jersey);
    if (jerseyHit) return { card: jerseyHit, synthesized: false };
  }

  const targetNorm = stripAccents(meta.displayName);
  if (targetNorm) {
    const targetTokens = targetNorm.split(' ').filter(Boolean);
    const targetLast = targetTokens[targetTokens.length - 1] || '';

    for (const c of clubSquad) {
      const cFull = stripAccents(c.name);
      const cShort = stripAccents(c.shortName);
      if (cFull === targetNorm || cShort === targetNorm) {
        return { card: c, synthesized: false };
      }
      if (targetLast.length >= 4 && (cFull.endsWith(` ${targetLast}`) || cFull === targetLast)) {
        return { card: c, synthesized: false };
      }
    }
  }

  const inferred = inferPositionFromEspn(meta.espnPosition, meta.formationPlace);
  const fallbackOvr = Math.max(66, Math.min(76, Math.round((club?.avgSquadOvr ?? 78) - 7)));
  const shortParts = meta.displayName.split(/\s+/);
  const shortLabel =
    shortParts.length > 1
      ? `${shortParts[0][0]}. ${shortParts[shortParts.length - 1]}`
      : meta.displayName;

  const synthCard: FutCard = {
    id: `p_${leagueId}_live_${
      meta.espnAthleteId || stripAccents(meta.displayName).replace(/\s+/g, '_')
    }`,
    role: 'player',
    name: meta.displayName || '临场征召球员',
    nameZh: undefined,
    shortName: shortLabel || '青训球员',
    leagueId,
    leagueName: club?.leagueName || '',
    clubId: club?.id || '',
    clubName: club?.name || '',
    clubNameZh: club?.nameZh || '',
    clubLogo: club?.logo || '',
    clubColor: club?.primaryColor || '#334155',
    nationality: '联赛注册',
    nationalityCode: 'EUR',
    age: 20,
    jersey: meta.jersey || undefined,
    position: inferred.pos,
    positionGroup: inferred.group,
    isGK: inferred.isGK,
    baseOvr: fallbackOvr,
    ovr: fallbackOvr,
    ovrDelta: 0,
    baseDelta: 0,
    rarity: fallbackOvr >= 75 ? 'gold_common' : 'silver_rare',
    attributes: {
      s1: fallbackOvr + 2,
      s2: inferred.group === 'FWD' ? fallbackOvr + 1 : fallbackOvr - 4,
      s3: fallbackOvr - 1,
      s4: fallbackOvr,
      s5: inferred.group === 'DEF' || inferred.isGK ? fallbackOvr + 1 : fallbackOvr - 8,
      s6: fallbackOvr - 2,
    },
    attributeDeltas: { s1: 0, s2: 0, s3: 0, s4: 0, s5: 0, s6: 0 },
    playStyles: ['临场征召 / 梯队新星'],
    weakFoot: 3,
    skillMoves: inferred.isGK ? 1 : 3,
    preferredFoot: 'Right',
    month: '',
    formScore: 70,
    scoutReport:
      '本场进入赛事官方正式大名单的青年梯队或新近征召球员，尚未累积足量月度样本，按俱乐部梯队基准能力建模。',
    history: [],
  };

  return { card: synthCard, synthesized: true };
}

function scoreStarterForSlot(
  player: FutCard,
  meta: OfficialPlayerMatchMeta,
  slot: PitchSlot
): number {
  let score = 0;

  const exactIdx = slot.preferPos.indexOf(player.position);
  if (exactIdx === 0) score += 34;
  else if (exactIdx > 0) score += 24;
  else if (player.positionGroup === slot.preferGroup) score += 12;
  else score -= 18;

  const ep = meta.espnPosition;
  if (ep) {
    const inferred = inferPositionFromEspn(ep, null);
    if (inferred.group === slot.preferGroup) score += 10;
    if (['LB', 'LWB', 'CD-L', 'LM', 'LW', 'LF'].includes(ep) && slot.x < 40) score += 12;
    if (['RB', 'RWB', 'CD-R', 'RM', 'RW', 'RF'].includes(ep) && slot.x > 60) score += 12;
    if (['CD', 'CB', 'DM', 'CM', 'AM', 'CF', 'ST'].includes(ep) && slot.x >= 32 && slot.x <= 68) {
      score += 8;
    }
  }

  const fp = meta.formationPlace;
  if (fp !== null) {
    if (fp === 2 && slot.preferGroup !== 'FWD' && slot.x > 65) score += 14;
    if (fp === 3 && slot.preferGroup !== 'FWD' && slot.x < 35) score += 14;
    if ((fp === 5 || fp === 6) && slot.preferGroup === 'DEF' && slot.x >= 24 && slot.x <= 76) {
      score += 12;
    }
    if (fp === 4 && (slot.role.includes('DM') || slot.preferGroup === 'DEF')) score += 10;
    if (fp === 7 && slot.x > 60 && slot.y < 52) score += 11;
    if (fp === 11 && slot.x < 40 && slot.y < 52) score += 11;
    if (fp === 9 && slot.preferGroup === 'FWD' && slot.y <= 18) score += 15;
    if (fp === 10 && slot.y <= 36 && slot.x >= 28 && slot.x <= 72) score += 11;
  }

  return score;
}

function assignOfficialStartersToSlots(
  resolvedStarters: { player: FutCard; meta: OfficialPlayerMatchMeta }[],
  slots: PitchSlot[]
): { slot: PitchSlot; player: FutCard; meta: OfficialPlayerMatchMeta }[] {
  const gkSlotIdx = slots.findIndex((s) => s.preferGroup === 'GK');
  let gkStarterIdx = resolvedStarters.findIndex(
    (s) => s.meta.formationPlace === 1 || s.meta.espnPosition === 'G' || s.player.isGK
  );
  if (gkStarterIdx < 0) gkStarterIdx = resolvedStarters.length - 1;

  const outfieldSlots = slots
    .map((slot, idx) => ({ slot, origIdx: idx }))
    .filter((s) => s.origIdx !== gkSlotIdx);
  const outfieldPlayers = resolvedStarters.filter((_, idx) => idx !== gkStarterIdx);

  const n = Math.min(outfieldSlots.length, outfieldPlayers.length);
  const totalMasks = 1 << n;
  const dp = new Float64Array(totalMasks).fill(-1e9);
  const choice = new Int8Array(totalMasks).fill(-1);
  dp[0] = 0;

  const weights: number[][] = Array.from({ length: n }, (_, slotI) =>
    Array.from({ length: n }, (__, playerJ) =>
      scoreStarterForSlot(
        outfieldPlayers[playerJ].player,
        outfieldPlayers[playerJ].meta,
        outfieldSlots[slotI].slot
      )
    )
  );

  for (let mask = 0; mask < totalMasks; mask++) {
    if (dp[mask] < -1e8) continue;
    let m = mask;
    let slotI = 0;
    while (m) {
      m &= m - 1;
      slotI++;
    }
    if (slotI >= n) continue;

    for (let pj = 0; pj < n; pj++) {
      if (mask & (1 << pj)) continue;
      const nextMask = mask | (1 << pj);
      const cand = dp[mask] + weights[slotI][pj];
      if (cand > dp[nextMask]) {
        dp[nextMask] = cand;
        choice[nextMask] = pj;
      }
    }
  }

  const assignedByOrigSlot = new Map<
    number,
    { slot: PitchSlot; player: FutCard; meta: OfficialPlayerMatchMeta }
  >();
  if (gkSlotIdx >= 0 && resolvedStarters[gkStarterIdx]) {
    assignedByOrigSlot.set(gkSlotIdx, {
      slot: slots[gkSlotIdx],
      player: resolvedStarters[gkStarterIdx].player,
      meta: resolvedStarters[gkStarterIdx].meta,
    });
  }

  let curMask = totalMasks - 1;
  for (let slotI = n - 1; slotI >= 0; slotI--) {
    const pj = choice[curMask];
    if (pj >= 0) {
      const origSlot = outfieldSlots[slotI];
      assignedByOrigSlot.set(origSlot.origIdx, {
        slot: origSlot.slot,
        player: outfieldPlayers[pj].player,
        meta: outfieldPlayers[pj].meta,
      });
      curMask ^= 1 << pj;
    }
  }

  const ordered: { slot: PitchSlot; player: FutCard; meta: OfficialPlayerMatchMeta }[] = [];
  slots.forEach((_, idx) => {
    const item = assignedByOrigSlot.get(idx);
    if (item) ordered.push(item);
  });
  return ordered;
}

/* ============================================================================
 * 3. Rotation Audit, Warm-Up Change Detection & 3-Line Strength Computation
 * ========================================================================== */

function computeLineRatings(
  starters: { slot: PitchSlot; player: FutCard }[],
  clubFallback: ClubSummary | null
): { avgOvr: number; att: number; mid: number; def: number } {
  if (starters.length === 0) {
    return {
      avgOvr: clubFallback?.avgSquadOvr ?? 78,
      att: clubFallback?.attRating ?? 78,
      mid: clubFallback?.midRating ?? 78,
      def: clubFallback?.defRating ?? 78,
    };
  }
  const avg = (list: number[], fb: number) =>
    list.length > 0 ? Number((list.reduce((a, b) => a + b, 0) / list.length).toFixed(1)) : fb;

  const allOvrs = starters.map((s) => s.player.ovr);
  const fwdOvrs = starters.filter((s) => s.slot.preferGroup === 'FWD').map((s) => s.player.ovr);
  const midOvrs = starters.filter((s) => s.slot.preferGroup === 'MID').map((s) => s.player.ovr);
  const defOvrs = starters
    .filter((s) => s.slot.preferGroup === 'DEF' || s.slot.preferGroup === 'GK')
    .map((s) => s.player.ovr);

  const avgOvr = avg(allOvrs, clubFallback?.avgSquadOvr ?? 78);
  return {
    avgOvr,
    att: Math.round(avg(fwdOvrs, avgOvr)),
    mid: Math.round(avg(midOvrs, avgOvr)),
    def: Math.round(avg(defOvrs, avgOvr)),
  };
}

function buildSideOfficialLineup(
  rawSide: RawEspnSideRoster | null,
  leagueId: LeagueId,
  club: ClubSummary | null,
  clubSquad: FutCard[],
  fallbackFormation: string | null | undefined,
  globalCardById: Map<string, FutCard>
): OfficialTeamLineup {
  const projected = buildBestLineupForClub(clubSquad, fallbackFormation);
  const projMetrics = computeLineRatings(projected.starters, club);
  const projectedIds = new Set(projected.starters.map((s) => s.player.id));

  if (!rawSide || !rawSide.isOfficial) {
    return {
      isOfficial: false,
      formation: projected.formation,
      starters: projected.starters,
      bench: projected.bench.map((bp) => ({
        player: bp,
        meta: {
          espnAthleteId: '',
          displayName: bp.name,
          jersey: bp.jersey || '',
          espnPosition: bp.position,
          formationPlace: null,
          isStarter: false,
          subbedIn: false,
          subInMinute: null,
          subbedOut: false,
          subOutMinute: null,
          yellowCard: false,
          redCard: false,
          goals: 0,
        },
      })),
      avgStarterOvr: projMetrics.avgOvr,
      rotation: {
        projectedAvgOvr: projMetrics.avgOvr,
        officialAvgOvr: projMetrics.avgOvr,
        ovrDelta: 0,
        attRating: projMetrics.att,
        midRating: projMetrics.mid,
        defRating: projMetrics.def,
        projectedAttRating: projMetrics.att,
        projectedMidRating: projMetrics.mid,
        projectedDefRating: projMetrics.def,
        rotatedToBench: [],
        rotatedOutOfSquad: [],
        surpriseStarters: [],
        severity: 'full_strength',
        summaryText: '当前展示剔除已知伤停后的纸面最佳推演阵容',
      },
    };
  }

  const { formationLabel, slots } = resolveFormationSlots(rawSide.formation, projected.formation);

  const resolvedStarters = rawSide.starters.map((meta) => {
    const { card, synthesized } = resolvePlayerCard(
      meta,
      leagueId,
      club,
      clubSquad,
      globalCardById
    );
    const isSurprise = !projectedIds.has(card.id);
    return {
      player: card,
      meta: {
        ...meta,
        isSynthesizedCard: synthesized,
        isSurpriseStarter: isSurprise,
      },
    };
  });

  const resolvedBench: OfficialBenchEntry[] = rawSide.bench.map((meta) => {
    const { card, synthesized } = resolvePlayerCard(
      meta,
      leagueId,
      club,
      clubSquad,
      globalCardById
    );
    return {
      player: card,
      meta: { ...meta, isSynthesizedCard: synthesized },
    };
  });

  const positionedStarters = assignOfficialStartersToSlots(resolvedStarters, slots);
  const offMetrics = computeLineRatings(positionedStarters, club);

  const officialStarterIds = new Set(positionedStarters.map((s) => s.player.id));
  const officialBenchIds = new Set(resolvedBench.map((b) => b.player.id));

  const rotatedToBench = projected.starters
    .map((s) => s.player)
    .filter((p) => !officialStarterIds.has(p.id) && officialBenchIds.has(p.id))
    .sort((a, b) => b.ovr - a.ovr);

  const rotatedOutOfSquad = projected.starters
    .map((s) => s.player)
    .filter(
      (p) =>
        !officialStarterIds.has(p.id) &&
        !officialBenchIds.has(p.id) &&
        p.weeklyIntel?.availability !== 'injured' &&
        !p.weeklyIntel?.isSuspended
    )
    .sort((a, b) => b.ovr - a.ovr);

  const surpriseStarters = positionedStarters
    .map((s) => s.player)
    .filter((p) => !projectedIds.has(p.id))
    .sort((a, b) => b.ovr - a.ovr);

  const ovrDelta = Number((offMetrics.avgOvr - projMetrics.avgOvr).toFixed(1));
  const missingKeyCount = [...rotatedToBench, ...rotatedOutOfSquad].filter(
    (p) => p.ovr >= projMetrics.avgOvr
  ).length;

  const severity: OfficialRotationDiff['severity'] =
    ovrDelta <= -1.3 || missingKeyCount >= 3
      ? 'heavy_rotation'
      : ovrDelta <= -0.5 || rotatedToBench.length + rotatedOutOfSquad.length >= 2
      ? 'minor_rotation'
      : 'full_strength';

  let summaryText = `全主力尽出（真实首发均评 ${offMetrics.avgOvr}）`;
  if (severity !== 'full_strength') {
    const parts: string[] = [];
    if (rotatedToBench.length > 0) {
      const names = rotatedToBench
        .slice(0, 3)
        .map((p) => `${p.nameZh || p.shortName}(${p.ovr})`)
        .join('、');
      parts.push(`${names} 替补留力`);
    }
    if (rotatedOutOfSquad.length > 0) {
      const names = rotatedOutOfSquad
        .slice(0, 2)
        .map((p) => `${p.nameZh || p.shortName}(${p.ovr})`)
        .join('、');
      parts.push(`${names} 未进大名单`);
    }
    summaryText = `${
      severity === 'heavy_rotation' ? '大幅轮换预警' : '局部轮换调整'
    }（均评 ${ovrDelta >= 0 ? `+${ovrDelta}` : ovrDelta}）：${parts.join('；')}`;
  }

  return {
    isOfficial: true,
    formation: formationLabel,
    starters: positionedStarters,
    bench: resolvedBench,
    avgStarterOvr: offMetrics.avgOvr,
    rotation: {
      projectedAvgOvr: projMetrics.avgOvr,
      officialAvgOvr: offMetrics.avgOvr,
      ovrDelta,
      attRating: offMetrics.att,
      midRating: offMetrics.mid,
      defRating: offMetrics.def,
      projectedAttRating: projMetrics.att,
      projectedMidRating: projMetrics.mid,
      projectedDefRating: projMetrics.def,
      rotatedToBench,
      rotatedOutOfSquad,
      surpriseStarters,
      severity,
      summaryText,
    },
  };
}

function detectLateWarmupSwaps(params: {
  side: 'home' | 'away';
  clubNameZh: string;
  initialTokens?: string[];
  teamLineup: OfficialTeamLineup;
  leagueId: LeagueId;
  clubSquad: FutCard[];
  globalCardById: Map<string, FutCard>;
}): LateWarmupSwap[] {
  const { side, clubNameZh, initialTokens, teamLineup, leagueId, clubSquad, globalCardById } =
    params;
  if (!initialTokens || initialTokens.length !== 11 || !teamLineup.isOfficial) return [];

  const initialSet = new Set(initialTokens);
  const finalTokens = teamLineup.starters.map(
    (s) => s.meta?.espnAthleteId || stripAccents(s.meta?.displayName || s.player.name)
  );
  const finalSet = new Set(finalTokens);

  const addedStarters = teamLineup.starters.filter((s, idx) => !initialSet.has(finalTokens[idx]));
  const removedTokens = initialTokens.filter((tk) => !finalSet.has(tk));

  const swaps: LateWarmupSwap[] = [];
  const pairCount = Math.min(addedStarters.length, removedTokens.length);
  for (let i = 0; i < pairCount; i++) {
    const tk = removedTokens[i];
    const outCard =
      clubSquad.find((c) => c.id === `p_${leagueId}_${tk}` || stripAccents(c.name) === tk) ||
      globalCardById.get(`p_${leagueId}_${tk}`) ||
      teamLineup.bench.find(
        (b) => b.meta.espnAthleteId === tk || stripAccents(b.meta.displayName) === tk
      )?.player;
    if (outCard) {
      swaps.push({
        side,
        clubNameZh,
        inPlayer: addedStarters[i].player,
        outPlayer: outCard,
      });
    }
  }
  return swaps;
}

/* ============================================================================
 * 4. Dixon-Coles Poisson xG & Win/Draw/Loss Recalibration from Real Starters
 * ========================================================================== */

function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let logP = -lambda + k * Math.log(lambda);
  for (let i = 2; i <= k; i++) logP -= Math.log(i);
  return Math.exp(logP);
}

function dixonColesTau(h: number, a: number, lh: number, la: number, rho = -0.08): number {
  if (h === 0 && a === 0) return 1 - lh * la * rho;
  if (h === 0 && a === 1) return 1 + lh * rho;
  if (h === 1 && a === 0) return 1 + la * rho;
  if (h === 1 && a === 1) return 1 - rho;
  return 1;
}

function recalculatePredictionFromOfficial(
  match: MatchItem,
  home: OfficialTeamLineup,
  away: OfficialTeamLineup
): RecalibratedPredictionResult | null {
  if (!home.isOfficial && !away.isOfficial) return null;

  const base = match.prediction;
  const hRot = home.rotation;
  const aRot = away.rotation;

  const hAttDelta = hRot.attRating - hRot.projectedAttRating;
  const hMidDelta = hRot.midRating - hRot.projectedMidRating;
  const hDefDelta = hRot.defRating - hRot.projectedDefRating;

  const aAttDelta = aRot.attRating - aRot.projectedAttRating;
  const aMidDelta = aRot.midRating - aRot.projectedMidRating;
  const aDefDelta = aRot.defRating - aRot.projectedDefRating;

  // Extra structural penalty when #1 GK or top ATT/MID/DEF core (>=78 OVR) is rotated out
  const countKeyRoleLoss = (rot: OfficialRotationDiff): number => {
    const missing = [...rot.rotatedToBench, ...rot.rotatedOutOfSquad];
    let penalty = 0;
    if (missing.some((p) => p.position === 'GK' && p.ovr >= 75)) penalty += 1.4;
    if (missing.some((p) => p.positionGroup === 'FWD' && p.ovr >= 79)) penalty += 1.1;
    if (missing.some((p) => p.positionGroup === 'MID' && p.ovr >= 79)) penalty += 0.9;
    if (missing.some((p) => p.positionGroup === 'DEF' && p.ovr >= 79)) penalty += 0.8;
    return Math.min(3.5, penalty);
  };
  const hKeyLoss = countKeyRoleLoss(hRot);
  const aKeyLoss = countKeyRoleLoss(aRot);

  const homeGoalDriver =
    hRot.ovrDelta * 0.45 +
    hAttDelta * 0.3 +
    hMidDelta * 0.15 -
    aDefDelta * 0.22 -
    hKeyLoss * 0.42 +
    aKeyLoss * 0.25;
  const awayGoalDriver =
    aRot.ovrDelta * 0.45 +
    aAttDelta * 0.3 +
    aMidDelta * 0.15 -
    hDefDelta * 0.22 -
    aKeyLoss * 0.42 +
    hKeyLoss * 0.25;

  const homeXg = Number(
    Math.max(0.28, Math.min(4.2, base.homeXg * Math.exp(homeGoalDriver * 0.055))).toFixed(2)
  );
  const awayXg = Number(
    Math.max(0.22, Math.min(3.9, base.awayXg * Math.exp(awayGoalDriver * 0.055))).toFixed(2)
  );

  let pHome = 0;
  let pDraw = 0;
  let pAway = 0;
  let pOver25 = 0;
  let pBtts = 0;
  const scores: ExactScoreProb[] = [];

  for (let h = 0; h <= 6; h++) {
    const ph = poissonPmf(h, homeXg);
    for (let a = 0; a <= 6; a++) {
      const pa = poissonPmf(a, awayXg);
      const p = Math.max(0, ph * pa * dixonColesTau(h, a, homeXg, awayXg));
      if (h > a) pHome += p;
      else if (h === a) pDraw += p;
      else pAway += p;
      if (h + a >= 3) pOver25 += p;
      if (h >= 1 && a >= 1) pBtts += p;
      scores.push({ score: `${h}-${a}`, prob: p, home: h, away: a });
    }
  }

  const totalP = pHome + pDraw + pAway || 1;
  const netShift = Number((hRot.ovrDelta - aRot.ovrDelta).toFixed(1));
  const absImpact =
    Math.abs(hRot.ovrDelta) +
    Math.abs(aRot.ovrDelta) +
    Math.abs(hAttDelta) * 0.2 +
    Math.abs(aAttDelta) * 0.2;

  let homeWinProb: number;
  let drawProb: number;
  let awayWinProb: number;

  if (absImpact < 0.15) {
    homeWinProb = base.homeWinProb;
    drawProb = base.drawProb;
    awayWinProb = base.awayWinProb;
  } else {
    const rawH = (pHome / totalP) * 100;
    const rawD = (pDraw / totalP) * 100;
    const rawA = (pAway / totalP) * 100;

    let bH = 0;
    let bD = 0;
    let bA = 0;
    for (let h = 0; h <= 6; h++) {
      const ph = poissonPmf(h, base.homeXg);
      for (let a = 0; a <= 6; a++) {
        const p = Math.max(
          0,
          ph * poissonPmf(a, base.awayXg) * dixonColesTau(h, a, base.homeXg, base.awayXg)
        );
        if (h > a) bH += p;
        else if (h === a) bD += p;
        else bA += p;
      }
    }
    const bTot = bH + bD + bA || 1;
    const dH = rawH - (bH / bTot) * 100;
    const dD = rawD - (bD / bTot) * 100;
    const dA = rawA - (bA / bTot) * 100;

    const adjH = Math.max(4, Math.min(90, base.homeWinProb + dH));
    const adjD = Math.max(6, Math.min(55, base.drawProb + dD));
    const adjA = Math.max(4, Math.min(90, base.awayWinProb + dA));
    const sumAdj = adjH + adjD + adjA;

    homeWinProb = Number(((adjH / sumAdj) * 100).toFixed(1));
    drawProb = Number(((adjD / sumAdj) * 100).toFixed(1));
    awayWinProb = Number(Math.max(1, 100 - homeWinProb - drawProb).toFixed(1));
  }

  scores.sort((x, y) => y.prob - x.prob);
  const topScores: ExactScoreProb[] = scores.slice(0, 6).map((s) => ({
    ...s,
    prob: Number(((s.prob / totalP) * 100).toFixed(1)),
  }));

  let pickCode = base.pickCode;
  let pickLabel = base.pickLabel;
  if (absImpact >= 0.4) {
    if (homeWinProb >= 58) {
      pickCode = '3';
      pickLabel = '主胜 (3)';
    } else if (awayWinProb >= 55) {
      pickCode = '0';
      pickLabel = '客胜 (0)';
    } else if (homeWinProb >= awayWinProb + 7) {
      pickCode = drawProb >= 26 ? '3/1' : '3';
      pickLabel = drawProb >= 26 ? '主不败 (3/1)' : '博主胜 (3)';
    } else if (awayWinProb >= homeWinProb + 7) {
      pickCode = drawProb >= 26 ? '1/0' : '0';
      pickLabel = drawProb >= 26 ? '客不败 (1/0)' : '博客胜 (0)';
    } else {
      pickCode = homeWinProb >= awayWinProb ? '3/1' : '1/0';
      pickLabel = homeWinProb >= awayWinProb ? '防平主不败 (3/1)' : '防平客不败 (1/0)';
    }
  }

  const pickChanged = pickCode !== base.pickCode;
  let adjustmentNote = '两队真实首发与赛前主力预期基本一致，维持原模型战力评估。';
  if (Math.abs(netShift) >= 1.2) {
    const favored = netShift > 0 ? match.homeNameZh : match.awayNameZh;
    const weakened = netShift > 0 ? match.awayNameZh : match.homeNameZh;
    adjustmentNote = `官方首发揭晓后，${weakened}出现明显主力轮换/缺阵，${favored}获得 ${
      netShift > 0 ? `+${netShift}` : Math.abs(netShift)
    } 点真实首发均评倾斜${
      pickChanged ? `，AI 推荐由【${base.pickLabel}】实时调整为【${pickLabel}】` : ''
    }。`;
  } else if (
    home.rotation.severity !== 'full_strength' &&
    away.rotation.severity !== 'full_strength'
  ) {
    adjustmentNote =
      '两队官方首发均存在一定轮换调整，双方战力折损相互抵消，建议结合临场节奏谨慎防平。';
  } else if (home.rotation.severity !== 'full_strength') {
    adjustmentNote = `${match.homeNameZh}官方首发有所保留（均评 ${hRot.ovrDelta}），主胜预期进球微调至 ${homeXg}。`;
  } else if (away.rotation.severity !== 'full_strength') {
    adjustmentNote = `${match.awayNameZh}官方首发有所保留（均评 ${aRot.ovrDelta}），客队预期进球微调至 ${awayXg}。`;
  }

  return {
    homeXg,
    awayXg,
    homeWinProb,
    drawProb,
    awayWinProb,
    over25Prob: Number(((pOver25 / totalP) * 100).toFixed(1)),
    bttsProb: Number(((pBtts / totalP) * 100).toFixed(1)),
    pickCode,
    pickLabel,
    topScores,
    netHomeOvrEdgeShift: netShift,
    pickChanged,
    adjustmentNote,
  };
}

/* ============================================================================
 * 5. Public Entrypoints & Exact T-15m Pre-Kickoff Scheduler Helpers
 * ========================================================================== */

export async function loadOfficialMatchLineupSnapshot(params: {
  match: MatchItem;
  clubs: ClubSummary[];
  cards: FutCard[];
  forceProbe?: boolean;
  trigger?: LineupProbeTrigger;
}): Promise<OfficialMatchLineupSnapshot> {
  const { match, clubs, cards, forceProbe = false, trigger = forceProbe ? 'manual_probe' : 'auto_scheduler' } = params;
  const minutesToKickoff = getMinutesToKickoff(match.kickoffUtc);

  const homeClub = clubs.find((c) => c.id === match.homeClubId) || null;
  const awayClub = clubs.find((c) => c.id === match.awayClubId) || null;
  const homeCoach =
    cards.find((c) => c.clubId === match.homeClubId && c.role === 'coach') || null;
  const awayCoach =
    cards.find((c) => c.clubId === match.awayClubId && c.role === 'coach') || null;
  const homeSquad = cards.filter((c) => c.clubId === match.homeClubId && c.role === 'player');
  const awaySquad = cards.filter((c) => c.clubId === match.awayClubId && c.role === 'player');
  const globalCardById = new Map(cards.map((c) => [c.id, c]));

  const shouldProbeNetwork =
    forceProbe ||
    match.status === 'in' ||
    match.status === 'post' ||
    minutesToKickoff <= PRE_KICKOFF_PROBE_MINUTES;

  if (!shouldProbeNetwork) {
    const homeProj = buildSideOfficialLineup(
      null,
      match.leagueId,
      homeClub,
      homeSquad,
      homeCoach?.formation || homeClub?.formation,
      globalCardById
    );
    const awayProj = buildSideOfficialLineup(
      null,
      match.leagueId,
      awayClub,
      awaySquad,
      awayCoach?.formation || awayClub?.formation,
      globalCardById
    );
    return {
      matchId: match.id,
      leagueId: match.leagueId,
      phase: 'far_pre',
      minutesToKickoff,
      fetchedAt: formatNowHhMmSs(),
      finalPreKickoffLocked: false,
      finalLockedAt: null,
      lateWarmupSwaps: [],
      home: homeProj,
      away: awayProj,
      recalibratedPrediction: null,
    };
  }

  const { entry: raw, fromNetwork, prevEntry } = await fetchRawEspnMatchRosters(
    match,
    minutesToKickoff,
    forceProbe,
    trigger
  );
  const homeTeam = buildSideOfficialLineup(
    raw.home,
    match.leagueId,
    homeClub,
    homeSquad,
    homeCoach?.formation || homeClub?.formation,
    globalCardById
  );
  const awayTeam = buildSideOfficialLineup(
    raw.away,
    match.leagueId,
    awayClub,
    awaySquad,
    awayCoach?.formation || awayClub?.formation,
    globalCardById
  );

  let phase: OfficialLineupPhase = 'awaiting_sheet';
  if (homeTeam.isOfficial && awayTeam.isOfficial) {
    phase = 'confirmed';
  } else if (homeTeam.isOfficial || awayTeam.isOfficial) {
    phase = 'partial';
  } else if (!raw.networkOk || match.status === 'post') {
    phase = 'unavailable';
  } else if (minutesToKickoff > PRE_KICKOFF_PROBE_MINUTES) {
    phase = 'far_pre';
  }

  const lateWarmupSwaps: LateWarmupSwap[] = [
    ...detectLateWarmupSwaps({
      side: 'home',
      clubNameZh: match.homeNameZh,
      initialTokens: raw.initialHomeStarterIds,
      teamLineup: homeTeam,
      leagueId: match.leagueId,
      clubSquad: homeSquad,
      globalCardById,
    }),
    ...detectLateWarmupSwaps({
      side: 'away',
      clubNameZh: match.awayNameZh,
      initialTokens: raw.initialAwayStarterIds,
      teamLineup: awayTeam,
      leagueId: match.leagueId,
      clubSquad: awaySquad,
      globalCardById,
    }),
  ];

  const kickoffMs = Date.parse(match.kickoffUtc);
  const isStrictlyBeforeKickoff =
    match.status === 'pre' && (!Number.isFinite(kickoffMs) || Date.now() < kickoffMs);
  const hasValidPreKickoffRecalTs =
    typeof raw.recalibratedAtMs === 'number' &&
    Number.isFinite(raw.recalibratedAtMs) &&
    (!Number.isFinite(kickoffMs) || raw.recalibratedAtMs < kickoffMs);

  // HARD PRE-KICKOFF LOCK INVARIANT:
  // Once kickoff arrives (`!isStrictlyBeforeKickoff`), NEVER recalculate or mutate pre-match AI win-rate!
  // Only return a previously frozen pre-kickoff recalibration if it was genuinely captured before kickoff.
  let recalibratedPrediction: RecalibratedPredictionResult | null = null;
  if (isStrictlyBeforeKickoff) {
    if (
      raw.finalPreKickoffLocked &&
      !fromNetwork &&
      raw.frozenRecalibratedPrediction !== undefined
    ) {
      recalibratedPrediction = raw.frozenRecalibratedPrediction ?? null;
    } else {
      recalibratedPrediction = recalculatePredictionFromOfficial(match, homeTeam, awayTeam);
      if (raw.frozenRecalibratedPrediction !== recalibratedPrediction) {
        raw.frozenRecalibratedPrediction = recalibratedPrediction;
        persistCachedEntry(match.id, raw);
      }
    }
  } else if (hasValidPreKickoffRecalTs && raw.frozenRecalibratedPrediction) {
    recalibratedPrediction = raw.frozenRecalibratedPrediction;
  }

  const effectiveRecalibratedMs = hasValidPreKickoffRecalTs
    ? raw.recalibratedAtMs!
    : isStrictlyBeforeKickoff && (homeTeam.isOfficial || awayTeam.isOfficial) && raw.fetchedAtMs < kickoffMs
    ? raw.fetchedAtMs
    : null;

  // Record structured Pre-Match Lineup Confirmation & Live AI Prediction Recalibration logs
  if (fromNetwork) {
    const matchLabel = `${match.homeNameZh} vs ${match.awayNameZh}`;
    const triggerLabelMap: Record<LineupProbeTrigger, string> = {
      auto_scheduler: 'T-85m/T-15m 自动调度器',
      modal_open: '赛事弹窗自动核验',
      manual_probe: '手动核验官方首发',
      live_refresh: '即时比分联动探测',
      log_center_probe: '日志中心一键检测',
    };
    const srcLabel = triggerLabelMap[trigger] || '赛前阵容监控';
    const isHeavy =
      homeTeam.rotation.severity === 'heavy_rotation' ||
      awayTeam.rotation.severity === 'heavy_rotation';
    const isMinor =
      homeTeam.rotation.severity === 'minor_rotation' ||
      awayTeam.rotation.severity === 'minor_rotation';
    const rotationAlert =
      lateWarmupSwaps.length > 0
        ? `热身临时换人 ${lateWarmupSwaps.length} 处`
        : isHeavy
        ? '主力大幅轮换预警'
        : isMinor
        ? '局部轮换微调'
        : null;

    const justLocked = Boolean(raw.finalPreKickoffLocked && !prevEntry?.finalPreKickoffLocked);
    const lineupAction =
      match.status === 'post'
        ? 'POST_MATCH_XI_ARCHIVED'
        : lateWarmupSwaps.length > 0
        ? 'WARMUP_SWAP_DETECTED'
        : justLocked && phase === 'confirmed'
        ? 'FINAL_T15_LOCKED'
        : phase === 'confirmed'
        ? 'OFFICIAL_XI_CONFIRMED'
        : phase === 'partial'
        ? 'OFFICIAL_XI_PARTIAL'
        : phase === 'unavailable'
        ? 'OFFICIAL_XI_UNAVAILABLE'
        : 'OFFICIAL_XI_AWAITING';

    const lineupLevel =
      phase === 'unavailable'
        ? 'warn'
        : lateWarmupSwaps.length > 0 || isHeavy
        ? 'warn'
        : phase === 'confirmed'
        ? 'success'
        : 'info';

    const titleText =
      match.status === 'post'
        ? `${matchLabel} 完场官方首发已归档`
        : lateWarmupSwaps.length > 0
        ? `${matchLabel} 检测到赛前热身临阵换人（${lateWarmupSwaps.length}人）`
        : justLocked && phase === 'confirmed'
        ? `${matchLabel} T-15m 终版官方首发锁定`
        : phase === 'confirmed'
        ? `${matchLabel} 双方赛前官方 11 人首发已确定`
        : phase === 'partial'
        ? `${matchLabel} 单边官方首发已公布（${homeTeam.isOfficial ? match.homeNameZh : match.awayNameZh}）`
        : phase === 'unavailable'
        ? `${matchLabel} 暂未获取到官方阵容（网络受限或无数据）`
        : `${matchLabel} 赛前探测：官方首发尚未公布（距开赛约 ${minutesToKickoff} 分钟）`;

    const summaryParts: string[] = [];
    if (homeTeam.isOfficial) {
      summaryParts.push(
        `${match.homeNameZh}(${homeTeam.formation} · 均评${homeTeam.avgStarterOvr}, Δ${homeTeam.rotation.ovrDelta >= 0 ? '+' : ''}${homeTeam.rotation.ovrDelta})`
      );
    } else {
      summaryParts.push(`${match.homeNameZh}(待公布)`);
    }
    if (awayTeam.isOfficial) {
      summaryParts.push(
        `${match.awayNameZh}(${awayTeam.formation} · 均评${awayTeam.avgStarterOvr}, Δ${awayTeam.rotation.ovrDelta >= 0 ? '+' : ''}${awayTeam.rotation.ovrDelta})`
      );
    } else {
      summaryParts.push(`${match.awayNameZh}(待公布)`);
    }
    if (lateWarmupSwaps.length > 0) {
      summaryParts.push(
        `热身换人：${lateWarmupSwaps
          .map((s) => `${s.clubNameZh} ${s.outPlayer.nameZh || s.outPlayer.shortName}→${s.inPlayer.nameZh || s.inPlayer.shortName}`)
          .join('；')}`
      );
    }

    logPrematchLineup({
      level: lineupLevel,
      source: srcLabel,
      action: lineupAction,
      title: titleText,
      summary: summaryParts.join(' ｜ '),
      leagueId: match.leagueId,
      matchId: match.id,
      matchLabel,
      lineupPhase: phase,
      minutesToKickoff,
      finalLocked: raw.finalPreKickoffLocked,
      homeFormation: homeTeam.isOfficial ? homeTeam.formation : null,
      awayFormation: awayTeam.isOfficial ? awayTeam.formation : null,
      rotationAlert,
      warmupSwapCount: lateWarmupSwaps.length,
      details: {
        trigger,
        matchStatus: match.status,
        kickoffUtc: match.kickoffUtc,
        homeConfirmed: homeTeam.isOfficial,
        awayConfirmed: awayTeam.isOfficial,
        homeAvgOvr: homeTeam.avgStarterOvr,
        homeOvrDelta: homeTeam.rotation.ovrDelta,
        homeSeverity: homeTeam.rotation.severity,
        homeRotationSummary: homeTeam.rotation.summaryText,
        awayAvgOvr: awayTeam.avgStarterOvr,
        awayOvrDelta: awayTeam.rotation.ovrDelta,
        awaySeverity: awayTeam.rotation.severity,
        awayRotationSummary: awayTeam.rotation.summaryText,
        finalLockedAt: raw.finalLockedAt,
        lateWarmupSwaps: lateWarmupSwaps.map((s) => ({
          side: s.side,
          club: s.clubNameZh,
          out: s.outPlayer.nameZh || s.outPlayer.shortName,
          in: s.inPlayer.nameZh || s.inPlayer.shortName,
        })),
      },
      dedupeKey: `lineup_${match.id}_${lineupAction}_${raw.finalPreKickoffLocked}`,
      dedupeWindowMs: 4000,
    });

    if (recalibratedPrediction && isStrictlyBeforeKickoff) {
      const base = match.prediction;
      const dH = Number((recalibratedPrediction.homeWinProb - base.homeWinProb).toFixed(1));
      const dD = Number((recalibratedPrediction.drawProb - base.drawProb).toFixed(1));
      const dA = Number((recalibratedPrediction.awayWinProb - base.awayWinProb).toFixed(1));
      logAiPredictionUpdate({
        level: recalibratedPrediction.pickChanged ? 'warn' : 'success',
        source: 'AI 临场首发重算引擎',
        action: raw.finalPreKickoffLocked
          ? 'AI_T15_FINAL_RECALIBRATION'
          : 'AI_LINEUP_RECALIBRATION',
        title: `${matchLabel} 官方首发触发 AI 胜率重算${recalibratedPrediction.pickChanged ? '（推荐方向变更）' : ''}`,
        summary: recalibratedPrediction.adjustmentNote,
        leagueId: match.leagueId,
        matchId: match.id,
        matchLabel,
        predictionStage: raw.finalPreKickoffLocked ? 'official_lineup' : 'live_recalibrated',
        pickBefore: base.pickLabel,
        pickAfter: recalibratedPrediction.pickLabel,
        probSummary: `主 ${recalibratedPrediction.homeWinProb}% / 平 ${recalibratedPrediction.drawProb}% / 客 ${recalibratedPrediction.awayWinProb}%`,
        deltaSummary: `Δ胜率 ${dH >= 0 ? '+' : ''}${dH}% / ${dD >= 0 ? '+' : ''}${dD}% / ${dA >= 0 ? '+' : ''}${dA}% · 均评差 ${recalibratedPrediction.netHomeOvrEdgeShift >= 0 ? '+' : ''}${recalibratedPrediction.netHomeOvrEdgeShift}`,
        minutesToKickoff,
        finalLocked: raw.finalPreKickoffLocked,
        details: {
          trigger,
          baselineXg: [base.homeXg, base.awayXg],
          recalibratedXg: [recalibratedPrediction.homeXg, recalibratedPrediction.awayXg],
          baselineProbs: [base.homeWinProb, base.drawProb, base.awayWinProb],
          recalibratedProbs: [
            recalibratedPrediction.homeWinProb,
            recalibratedPrediction.drawProb,
            recalibratedPrediction.awayWinProb,
          ],
          pickChanged: recalibratedPrediction.pickChanged,
          netHomeOvrEdgeShift: recalibratedPrediction.netHomeOvrEdgeShift,
          topScore: recalibratedPrediction.topScores[0]?.score || null,
        },
        dedupeKey: `ai_recal_${match.id}_${recalibratedPrediction.pickCode}_${raw.finalPreKickoffLocked}`,
        dedupeWindowMs: 5000,
      });
    }
  }

  return {
    matchId: match.id,
    leagueId: match.leagueId,
    phase,
    minutesToKickoff,
    fetchedAt: raw.fetchedAtLabel,
    fetchedAtIso: new Date(raw.fetchedAtMs).toISOString(),
    recalibratedAtIso:
      effectiveRecalibratedMs !== null ? new Date(effectiveRecalibratedMs).toISOString() : null,
    finalPreKickoffLocked: raw.finalPreKickoffLocked,
    finalLockedAt: raw.finalLockedAt,
    lateWarmupSwaps,
    home: homeTeam,
    away: awayTeam,
    recalibratedPrediction,
  };
}

export function buildLineupBadgeFromSnapshot(
  snap: OfficialMatchLineupSnapshot
): MatchLineupBadgeInfo | null {
  if (!snap.home.isOfficial && !snap.away.isOfficial) return null;
  const hHeavy = snap.home.rotation.severity === 'heavy_rotation';
  const aHeavy = snap.away.rotation.severity === 'heavy_rotation';
  const heavyRotationSide: MatchLineupBadgeInfo['heavyRotationSide'] =
    hHeavy && aHeavy ? 'both' : hHeavy ? 'home' : aHeavy ? 'away' : null;

  return {
    matchId: snap.matchId,
    confirmed: snap.home.isOfficial && snap.away.isOfficial,
    partial: snap.home.isOfficial !== snap.away.isOfficial,
    finalLocked: snap.finalPreKickoffLocked,
    hasWarmupSwap: snap.lateWarmupSwaps.length > 0,
    heavyRotationSide,
    homeOvrDelta: snap.home.rotation.ovrDelta,
    awayOvrDelta: snap.away.rotation.ovrDelta,
    fetchedAt: snap.fetchedAt,
    fetchedAtIso: snap.fetchedAtIso,
    recalibratedAtIso: snap.recalibratedAtIso ?? undefined,
  };
}

/**
 * Synchronously restores persisted official-XI recalibration timestamps from localStorage
 * so the match table immediately reflects prior T-85m / T-15m recalibrations across reloads.
 */
export function getPersistedLineupBadges(): Map<string, MatchLineupBadgeInfo> {
  const out = new Map<string, MatchLineupBadgeInfo>();
  const map = loadPersistedCacheMap();
  for (const [matchId, entry] of Object.entries(map)) {
    if (!entry || typeof entry.fetchedAtMs !== 'number') continue;
    const hOff = Boolean(entry.home?.isOfficial);
    const aOff = Boolean(entry.away?.isOfficial);
    if (!hOff && !aOff) continue;
    const recalMs =
      typeof entry.recalibratedAtMs === 'number' && Number.isFinite(entry.recalibratedAtMs)
        ? entry.recalibratedAtMs
        : !entry.postMatchArchived
        ? entry.fetchedAtMs
        : null;
    if (recalMs === null) continue;

    out.set(matchId, {
      matchId,
      confirmed: hOff && aOff,
      partial: hOff !== aOff,
      finalLocked: Boolean(entry.finalPreKickoffLocked),
      hasWarmupSwap: false,
      heavyRotationSide: null,
      homeOvrDelta: 0,
      awayOvrDelta: 0,
      fetchedAt: entry.fetchedAtLabel || '',
      fetchedAtIso: new Date(entry.fetchedAtMs).toISOString(),
      recalibratedAtIso: new Date(recalMs).toISOString(),
    });
  }
  return out;
}

/**
 * Computes the exact milliseconds until the next critical lineup event across all matches:
 * - T-85m (entering pre-match lineup release window)
 * - 90s retry while inside [T-85m .. T-16m] and awaiting initial sheets
 * - Exact T-15m (`kickoffUtc - 15 min`) mandatory final pre-kickoff pull & lock!
 * Returns `null` if no future pre-kickoff pulls are pending within the next 6 hours.
 */
export function getNextPreKickoffScheduleDelayMs(matches: MatchItem[]): number | null {
  let minDelay = Number.POSITIVE_INFINITY;

  for (const m of matches) {
    if (m.status !== 'pre') continue;
    const cached = readCachedEntry(m.id);
    if (cached?.finalPreKickoffLocked) {
      // Final T-15m pull already done for this match -> never auto-pull again!
      continue;
    }

    const msToT85 = getMsUntilPreKickoffMark(m.kickoffUtc, PRE_KICKOFF_PROBE_MINUTES);
    const msToT15 = getMsUntilPreKickoffMark(m.kickoffUtc, FINAL_LINEUP_CUTOFF_MINUTES);
    const msToKickoff = getMsUntilPreKickoffMark(m.kickoffUtc, 0);

    if (msToKickoff < -15 * 60_000) continue; // Already well past kickoff

    if (msToT85 > 0 && msToT85 <= 6 * 3600_000) {
      minDelay = Math.min(minDelay, msToT85 + 500);
    }
    if (msToT15 > 0 && msToT15 <= 6 * 3600_000) {
      // Wake up right at T-15m (+500ms buffer) for the final pre-kickoff pull!
      minDelay = Math.min(minDelay, msToT15 + 500);
    }
    if (msToT85 <= 0 && msToT15 > 0) {
      // Currently inside [T-85m .. T-15m]: if initial sheet not confirmed yet, poll every 90s until T-15m
      const bothConfirmed = Boolean(cached?.home?.isOfficial && cached?.away?.isOfficial);
      if (!bothConfirmed) {
        minDelay = Math.min(minDelay, Math.min(90_000, msToT15 + 500));
      }
    }
  }

  return Number.isFinite(minDelay) ? Math.max(1500, Math.round(minDelay)) : null;
}

/**
 * Probes all matches inside the [T-85m .. Kickoff] window (plus live matches not yet locked),
 * automatically executing the T-15m final mandatory pull & lock when `T <= 15m` is reached.
 */
export async function prefetchImminentMatchLineupBadges(params: {
  matches: MatchItem[];
  clubs: ClubSummary[];
  cards: FutCard[];
  trigger?: LineupProbeTrigger;
  forceProbe?: boolean;
}): Promise<Map<string, MatchLineupBadgeInfo>> {
  const { matches, clubs, cards, trigger = 'auto_scheduler', forceProbe = false } = params;
  const out = new Map<string, MatchLineupBadgeInfo>();
  if (!matches.length || !cards.length) return out;

  const candidates = matches
    .filter((m) => {
      if (m.status === 'in') return true;
      if (m.status !== 'pre') return false;
      const mins = getMinutesToKickoff(m.kickoffUtc);
      return mins >= -30 && mins <= PRE_KICKOFF_PROBE_MINUTES;
    })
    .sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc))
    .slice(0, 12);

  if (candidates.length === 0 && trigger === 'log_center_probe') {
    const nextPre = matches
      .filter((m) => m.status === 'pre')
      .sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc))[0];
    logPrematchLineup({
      level: 'info',
      source: '日志中心一键检测',
      action: 'IMMINENT_SWEEP_EMPTY',
      title: '当前暂无进入 T-85m 赛前阵容发布窗口的比赛',
      summary: nextPre
        ? `最近一场待赛为 ${nextPre.homeNameZh} vs ${nextPre.awayNameZh}（北京时间 ${nextPre.dateBj} ${nextPre.timeBj}，距开赛约 ${getMinutesToKickoff(nextPre.kickoffUtc)} 分钟），进入赛前 85 分钟后将自动触发官方首发探测。`
        : '当前赛程池中暂无待赛场次。',
      leagueId: nextPre?.leagueId || 'all',
      matchId: nextPre?.id,
      matchLabel: nextPre ? `${nextPre.homeNameZh} vs ${nextPre.awayNameZh}` : undefined,
      lineupPhase: 'far_pre',
      minutesToKickoff: nextPre ? getMinutesToKickoff(nextPre.kickoffUtc) : null,
    });
    return out;
  }

  await Promise.all(
    candidates.map(async (m) => {
      const snap = await loadOfficialMatchLineupSnapshot({
        match: m,
        clubs,
        cards,
        forceProbe,
        trigger,
      });
      const badge = buildLineupBadgeFromSnapshot(snap);
      if (badge) {
        out.set(m.id, badge);
      }
    })
  );

  return out;
}
