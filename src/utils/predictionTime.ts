import type {
  MatchItem,
  MatchLineupBadgeInfo,
  MatchReviewRecord,
  PredictionStage,
} from '../types/football';

export interface ResolvedPredictionTimeInfo {
  timestampIso: string | null;
  /** Compact Beijing Time label for table cell: e.g. "12-11 15:23" or "无赛前记录" */
  shortBj: string;
  /** Full Beijing Time label for hover tooltip */
  fullBj: string;
  /** Concise stage tag shown beneath timestamp */
  stageTag: string;
  /** Visual accent tone for the cell */
  tone: 'live' | 'frozen' | 'pipeline' | 'walk_forward';
  /** Human-readable tooltip explaining the last pre-kickoff inference source & lead time */
  tooltip: string;
}

/**
 * Formats an ISO-8601 timestamp (or Beijing YYYY-MM-DD HH:MM string) strictly in UTC+8 (Beijing Time).
 */
export function formatTimestampBj(raw: string | null | undefined): {
  shortBj: string;
  fullBj: string;
  epochMs: number;
} | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}+08:00`
    : trimmed;

  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return null;

  const bj = new Date(ms + 8 * 3600_000);
  const y = bj.getUTCFullYear();
  const mo = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mm = String(bj.getUTCMinutes()).padStart(2, '0');
  const ss = String(bj.getUTCSeconds()).padStart(2, '0');

  return {
    shortBj: `${mo}-${d} ${hh}:${mm}`,
    fullBj: `${y}-${mo}-${d} ${hh}:${mm}:${ss} (北京时间)`,
    epochMs: ms,
  };
}

export function formatLeadBeforeKickoff(epochMs: number, kickoffMs: number): string {
  if (!Number.isFinite(kickoffMs) || epochMs >= kickoffMs) return '';
  const diffMin = Math.max(1, Math.round((kickoffMs - epochMs) / 60_000));
  if (diffMin < 60) return `赛前 ${diffMin} 分钟`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) {
    return mins > 0 ? `赛前 ${hours} 小时 ${mins} 分` : `赛前 ${hours} 小时`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `赛前 ${days} 天 ${remHours} 小时` : `赛前 ${days} 天`;
}

function stageMeta(
  stage: PredictionStage | undefined,
  match: MatchItem,
  hasKickoffPassed: boolean
): { tag: string; desc: string; tone: ResolvedPredictionTimeInfo['tone'] } {
  if (stage === 'live_recalibrated' || stage === 'official_lineup' || match.prediction.lineupAdjusted) {
    return hasKickoffPassed
      ? {
          tag: '首发锁定',
          desc: '开赛前已结合官方首发临场重算并锁定',
          tone: 'live',
        }
      : {
          tag: '首发重算',
          desc: '官方首发确认后 AI 临场重算',
          tone: 'live',
        };
  }
  if (stage === 'frozen_prematch' || hasKickoffPassed) {
    return {
      tag: '纸面封存',
      desc: '开赛前未获取到官方首发，已按该时刻纸面推演快照封存（未含首发）',
      tone: 'frozen',
    };
  }
  return {
    tag: '纸面推演',
    desc: '数据管线赛前纸面推演（赛前 1 小时官方首发公布后将自动重算）',
    tone: 'pipeline',
  };
}

/**
 * Resolves the latest authentic PRE-KICKOFF AI win-probability inference timestamp for a match.
 *
 * Strict integrity invariant:
 * - Every displayed inference timestamp MUST be strictly earlier than `match.kickoffUtc` (`epochMs < kickoffMs`).
 * - Post-kickoff / post-match timestamps (from stale caches or historical walk-forward backfills) are
 *   NEVER displayed as "赛前锁定" — finished matches without an authentic pre-kickoff snapshot honestly
 *   render as `无赛前记录` (`历史回测`).
 */
export function resolveLastAiPredictionTime(params: {
  match: MatchItem;
  hubGeneratedAt?: string | null;
  snapshotCapturedAt?: string | null;
  reviewRecord?: MatchReviewRecord | null;
  xiBadge?: MatchLineupBadgeInfo | null;
}): ResolvedPredictionTimeInfo {
  const { match, hubGeneratedAt, snapshotCapturedAt, reviewRecord, xiBadge } = params;

  const kickoffMs = Date.parse(match.kickoffUtc);
  const hasKickoffMs = Number.isFinite(kickoffMs);
  const isBeforeKickoff = (epochMs: number): boolean =>
    hasKickoffMs ? epochMs < kickoffMs : true;
  const hasKickoffPassed =
    match.status !== 'pre' || (hasKickoffMs && Date.now() >= kickoffMs);

  // Collect all valid strictly-pre-kickoff server/snapshot candidates (never accept >= kickoffMs!)
  const serverCandidatesRaw = hasKickoffPassed
    ? [
        match.prediction.predictedAt,
        snapshotCapturedAt,
        reviewRecord?.predicted?.predictedAt,
      ]
    : [
        match.prediction.predictedAt,
        snapshotCapturedAt,
        reviewRecord?.predicted?.predictedAt,
        hubGeneratedAt,
      ];

  let bestServer: {
    raw: string;
    parsed: NonNullable<ReturnType<typeof formatTimestampBj>>;
  } | null = null;

  for (const raw of serverCandidatesRaw) {
    const parsed = formatTimestampBj(raw);
    if (!parsed || !isBeforeKickoff(parsed.epochMs)) continue;
    if (!bestServer || parsed.epochMs > bestServer.parsed.epochMs) {
      bestServer = { raw: raw!, parsed };
    }
  }

  // Client-side official starting XI recalibration (must also be strictly before kickoff!)
  const liveRaw = xiBadge?.recalibratedAtIso || null;
  const liveParsed = formatTimestampBj(liveRaw);
  const validLive = liveParsed && isBeforeKickoff(liveParsed.epochMs) ? liveParsed : null;

  if (validLive && (!bestServer || validLive.epochMs >= bestServer.parsed.epochMs)) {
    const lead = hasKickoffMs ? formatLeadBeforeKickoff(validLive.epochMs, kickoffMs) : '';
    const leadSuffix = lead ? ` · ${lead}` : '';
    const isFinal = Boolean(xiBadge?.finalLocked || hasKickoffPassed);
    const tag = isFinal ? '首发锁定' : '首发重算';
    const desc = xiBadge?.finalLocked
      ? '开赛前15分钟终版官方首发锁定后重算'
      : hasKickoffPassed
      ? '赛前结合官方首发临场重算并锁定'
      : '官方首发揭晓后浏览器端临场重算';
    return {
      timestampIso: liveRaw,
      shortBj: validLive.shortBj,
      fullBj: validLive.fullBj,
      stageTag: tag,
      tone: 'live',
      tooltip: `最后一次赛前推演：${validLive.fullBj}${leadSuffix} · ${desc}`,
    };
  }

  if (bestServer) {
    const lead = hasKickoffMs
      ? formatLeadBeforeKickoff(bestServer.parsed.epochMs, kickoffMs)
      : '';
    const leadSuffix = lead ? ` · ${lead}` : '';
    const meta = stageMeta(match.prediction.predictionStage, match, hasKickoffPassed);
    return {
      timestampIso: bestServer.raw,
      shortBj: bestServer.parsed.shortBj,
      fullBj: bestServer.parsed.fullBj,
      stageTag: meta.tag,
      tone: meta.tone,
      tooltip: `最后一次赛前推演：${bestServer.parsed.fullBj}${leadSuffix} · ${meta.desc}`,
    };
  }

  if (hasKickoffPassed) {
    return {
      timestampIso: null,
      shortBj: '无赛前记录',
      fullBj: '开赛前未捕获实盘快照',
      stageTag: '历史回测',
      tone: 'walk_forward',
      tooltip:
        '该场开赛前未捕获实盘冻结快照，当前胜率为赛后按比赛日严格滚动回测推演（不展示赛后重算时间）',
    };
  }

  return {
    timestampIso: null,
    shortBj: '待推演',
    fullBj: '等待下一次定时推演',
    stageTag: '待同步',
    tone: 'walk_forward',
    tooltip: '尚未生成该场赛前 AI 胜率推演记录',
  };
}
