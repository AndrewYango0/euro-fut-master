import type {
  MatchItem,
  MatchLineupBadgeInfo,
  MatchReviewRecord,
  PredictionStage,
} from '../types/football';

export interface ResolvedPredictionTimeInfo {
  timestampIso: string | null;
  /** Compact Beijing Time label for table cell: e.g. "12-14 10:09" */
  shortBj: string;
  /** Full Beijing Time label for hover tooltip: e.g. "2026-12-14 10:09:50 (北京时间)" */
  fullBj: string;
  /** Concise stage tag shown beneath timestamp */
  stageTag: string;
  /** Visual accent tone for the cell */
  tone: 'live' | 'frozen' | 'pipeline' | 'walk_forward';
  /** Human-readable tooltip explaining the last inference source */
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

  // Support legacy "YYYY-MM-DD HH:MM" Beijing string if encountered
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

function stageMeta(
  stage: PredictionStage | undefined,
  match: MatchItem,
  hasFrozenSnap: boolean,
  reviewSource?: MatchReviewRecord['snapshotSource']
): { tag: string; desc: string; tone: ResolvedPredictionTimeInfo['tone'] } {
  if (stage === 'live_recalibrated' || stage === 'official_lineup' || match.prediction.lineupAdjusted) {
    return {
      tag: '首发重算',
      desc: '官方首发确认后 AI 临场重算',
      tone: 'live',
    };
  }
  if (stage === 'frozen_prematch' || (match.status === 'post' && (hasFrozenSnap || reviewSource === 'frozen_prematch'))) {
    return {
      tag: '赛前锁定',
      desc: '赛前最后一次推演快照已冻结',
      tone: 'frozen',
    };
  }
  if (stage === 'walk_forward' || (match.status === 'post' && reviewSource === 'walk_forward')) {
    return {
      tag: '回溯推演',
      desc: '按比赛日滚动回测引擎推演',
      tone: 'walk_forward',
    };
  }
  if (match.status === 'post') {
    return {
      tag: '赛前推演',
      desc: 'AI 赛前最后一次胜率推演',
      tone: 'frozen',
    };
  }
  return {
    tag: '定时推演',
    desc: '数据管线最近一次赛前胜率推演',
    tone: 'pipeline',
  };
}

/**
 * Resolves the latest (last executed) AI win-probability inference timestamp for a match,
 * unifying:
 *  1. Client-side official starting XI recalibration (T-85m / T-15m final lock),
 *  2. Per-match `prediction.predictedAt` stamped by the Python pipeline,
 *  3. Frozen pre-match snapshot `prematchSnapshots[matchId].capturedAt` from `ai_review_ledger.json`,
 *  4. Archived review `review.predicted.predictedAt`,
 *  5. Dataset-level `hubGeneratedAt` fallback for legacy `data-live` snapshots without `predictedAt`.
 */
export function resolveLastAiPredictionTime(params: {
  match: MatchItem;
  hubGeneratedAt?: string | null;
  snapshotCapturedAt?: string | null;
  reviewRecord?: MatchReviewRecord | null;
  xiBadge?: MatchLineupBadgeInfo | null;
}): ResolvedPredictionTimeInfo {
  const { match, hubGeneratedAt, snapshotCapturedAt, reviewRecord, xiBadge } = params;

  // Baseline pipeline/snapshot candidate
  const baseRaw =
    match.prediction.predictedAt ||
    snapshotCapturedAt ||
    reviewRecord?.predicted?.predictedAt ||
    hubGeneratedAt ||
    null;

  const baseParsed = formatTimestampBj(baseRaw);
  const liveParsed = formatTimestampBj(xiBadge?.recalibratedAtIso);

  // If client-side official starting XI recalibration occurred AFTER the stored pipeline prediction,
  // it represents the true last AI win-probability inference!
  if (liveParsed && (!baseParsed || liveParsed.epochMs >= baseParsed.epochMs)) {
    const tag = xiBadge?.finalLocked ? '终版首发' : '首发重算';
    const desc = xiBadge?.finalLocked
      ? '开赛前15分钟终版官方首发锁定后重算'
      : '官方首发揭晓后浏览器端临场重算';
    return {
      timestampIso: xiBadge?.recalibratedAtIso || null,
      shortBj: liveParsed.shortBj,
      fullBj: liveParsed.fullBj,
      stageTag: tag,
      tone: 'live',
      tooltip: `最后一次 AI 胜率推演：${liveParsed.fullBj} · ${desc}`,
    };
  }

  if (baseParsed) {
    const meta = stageMeta(
      match.prediction.predictionStage,
      match,
      Boolean(snapshotCapturedAt),
      reviewRecord?.snapshotSource
    );
    return {
      timestampIso: baseRaw,
      shortBj: baseParsed.shortBj,
      fullBj: baseParsed.fullBj,
      stageTag: meta.tag,
      tone: meta.tone,
      tooltip: `最后一次 AI 胜率推演：${baseParsed.fullBj} · ${meta.desc}`,
    };
  }

  return {
    timestampIso: null,
    shortBj: '--',
    fullBj: '暂无推演时间记录',
    stageTag: '待推演',
    tone: 'walk_forward',
    tooltip: '暂无 AI 胜率推演时间记录',
  };
}
