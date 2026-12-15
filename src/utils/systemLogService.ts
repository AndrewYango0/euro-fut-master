import { useCallback, useEffect, useState } from 'react';
import type {
  LeagueId,
  OfficialLineupPhase,
  PredictionStage,
  SystemLogCategory,
  SystemLogEntry,
  SystemLogLevel,
} from '../types/football';

export const RUNTIME_LOGS_STORAGE_KEY = 'efm_system_runtime_logs_v1';
export const RUNTIME_LOG_SETTINGS_KEY = 'efm_system_log_settings_v1';

export interface RuntimeLogSettings {
  maxEntries: number;
  paused: boolean;
}

const DEFAULT_SETTINGS: RuntimeLogSettings = {
  maxEntries: 300,
  paused: false,
};

const VALID_MAX_ENTRIES = new Set([100, 300, 500, 1000]);

export const LEAGUE_NAME_BY_ID: Record<LeagueId, string> = {
  'eng.1': '英超',
  'esp.1': '西甲',
  'ita.1': '意甲',
  'ger.1': '德甲',
  'fra.1': '法甲',
};

type LogListener = () => void;

let seqCounter = 0;
let initialized = false;
let memoryLogs: SystemLogEntry[] = [];
let memorySettings: RuntimeLogSettings = { ...DEFAULT_SETTINGS };
const listeners = new Set<LogListener>();

function emitChange(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
}

function sanitizeStoredEntry(raw: unknown): SystemLogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const category = obj.category;
  const level = obj.level;
  if (
    (category !== 'ai_prediction' &&
      category !== 'api_fetch' &&
      category !== 'prematch_lineup') ||
    (level !== 'info' && level !== 'success' && level !== 'warn' && level !== 'error')
  ) {
    return null;
  }
  const id = typeof obj.id === 'string' && obj.id ? obj.id : '';
  const timestamp = typeof obj.timestamp === 'string' && obj.timestamp ? obj.timestamp : '';
  const title = typeof obj.title === 'string' ? obj.title : '';
  if (!id || !timestamp || !title) return null;

  return {
    id,
    timestamp,
    category,
    level,
    origin: obj.origin === 'pipeline' ? 'pipeline' : 'runtime',
    source: typeof obj.source === 'string' ? obj.source : '系统运行时',
    action: typeof obj.action === 'string' ? obj.action : 'EVENT',
    title,
    summary: typeof obj.summary === 'string' ? obj.summary : '',
    ...(typeof obj.leagueId === 'string' ? { leagueId: obj.leagueId as LeagueId | 'all' } : {}),
    ...(typeof obj.leagueName === 'string' ? { leagueName: obj.leagueName } : {}),
    ...(typeof obj.matchId === 'string' ? { matchId: obj.matchId } : {}),
    ...(typeof obj.matchLabel === 'string' ? { matchLabel: obj.matchLabel } : {}),
    ...(typeof obj.endpoint === 'string' ? { endpoint: obj.endpoint } : {}),
    ...(typeof obj.httpStatus === 'number' || obj.httpStatus === null
      ? { httpStatus: obj.httpStatus as number | null }
      : {}),
    ...(typeof obj.durationMs === 'number' || obj.durationMs === null
      ? { durationMs: obj.durationMs as number | null }
      : {}),
    ...(typeof obj.recordCount === 'number' || obj.recordCount === null
      ? { recordCount: obj.recordCount as number | null }
      : {}),
    ...(typeof obj.cacheHit === 'boolean' ? { cacheHit: obj.cacheHit } : {}),
    ...(typeof obj.predictionStage === 'string'
      ? { predictionStage: obj.predictionStage as PredictionStage }
      : {}),
    ...(typeof obj.pickBefore === 'string' ? { pickBefore: obj.pickBefore } : {}),
    ...(typeof obj.pickAfter === 'string' ? { pickAfter: obj.pickAfter } : {}),
    ...(typeof obj.probSummary === 'string' ? { probSummary: obj.probSummary } : {}),
    ...(typeof obj.deltaSummary === 'string' ? { deltaSummary: obj.deltaSummary } : {}),
    ...(typeof obj.lineupPhase === 'string'
      ? { lineupPhase: obj.lineupPhase as OfficialLineupPhase }
      : {}),
    ...(typeof obj.minutesToKickoff === 'number' || obj.minutesToKickoff === null
      ? { minutesToKickoff: obj.minutesToKickoff as number | null }
      : {}),
    ...(typeof obj.finalLocked === 'boolean' ? { finalLocked: obj.finalLocked } : {}),
    ...(typeof obj.homeFormation === 'string' || obj.homeFormation === null
      ? { homeFormation: obj.homeFormation as string | null }
      : {}),
    ...(typeof obj.awayFormation === 'string' || obj.awayFormation === null
      ? { awayFormation: obj.awayFormation as string | null }
      : {}),
    ...(typeof obj.rotationAlert === 'string' || obj.rotationAlert === null
      ? { rotationAlert: obj.rotationAlert as string | null }
      : {}),
    ...(typeof obj.warmupSwapCount === 'number' ? { warmupSwapCount: obj.warmupSwapCount } : {}),
    ...(obj.details && typeof obj.details === 'object' && !Array.isArray(obj.details)
      ? { details: obj.details as Record<string, unknown> }
      : {}),
  };
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  if (typeof window === 'undefined') return;

  try {
    const rawSettings = window.localStorage.getItem(RUNTIME_LOG_SETTINGS_KEY);
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings);
      if (parsed && typeof parsed === 'object') {
        const cap = Number(parsed.maxEntries);
        memorySettings = {
          maxEntries: VALID_MAX_ENTRIES.has(cap) ? cap : DEFAULT_SETTINGS.maxEntries,
          paused: Boolean(parsed.paused),
        };
      }
    }
  } catch {
    memorySettings = { ...DEFAULT_SETTINGS };
  }

  try {
    const rawLogs = window.localStorage.getItem(RUNTIME_LOGS_STORAGE_KEY);
    if (rawLogs) {
      const parsed = JSON.parse(rawLogs);
      if (Array.isArray(parsed)) {
        memoryLogs = parsed
          .map(sanitizeStoredEntry)
          .filter((x): x is SystemLogEntry => Boolean(x))
          .slice(0, memorySettings.maxEntries);
      }
    }
  } catch {
    memoryLogs = [];
  }
}

function persistLogs(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RUNTIME_LOGS_STORAGE_KEY, JSON.stringify(memoryLogs));
  } catch {
    // If quota exceeded, shrink list and retry once
    try {
      memoryLogs = memoryLogs.slice(0, Math.max(50, Math.floor(memoryLogs.length / 2)));
      window.localStorage.setItem(RUNTIME_LOGS_STORAGE_KEY, JSON.stringify(memoryLogs));
    } catch {
      // ignore storage errors
    }
  }
}

function persistSettings(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RUNTIME_LOG_SETTINGS_KEY, JSON.stringify(memorySettings));
  } catch {
    // ignore storage errors
  }
}

export function sanitizeEndpointUrl(rawUrl: string): string {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('./') || trimmed.startsWith('/')) {
      return trimmed.replace(/([?&])(token|key|secret|auth)=[^&]*/gi, '$1$2=***');
    }
    const u = new URL(trimmed);
    for (const k of Array.from(u.searchParams.keys())) {
      if (/token|key|secret|auth|password/i.test(k)) {
        u.searchParams.set(k, '***');
      }
    }
    return u.toString();
  } catch {
    return rawUrl.replace(/([?&])(token|key|secret|auth)=[^&]*/gi, '$1$2=***');
  }
}

export interface AppendRuntimeLogInput {
  category: SystemLogCategory;
  level: SystemLogLevel;
  source: string;
  action: string;
  title: string;
  summary: string;
  timestamp?: string;
  leagueId?: LeagueId | 'all';
  leagueName?: string;
  matchId?: string;
  matchLabel?: string;
  endpoint?: string;
  httpStatus?: number | null;
  durationMs?: number | null;
  recordCount?: number | null;
  cacheHit?: boolean;
  predictionStage?: PredictionStage;
  pickBefore?: string;
  pickAfter?: string;
  probSummary?: string;
  deltaSummary?: string;
  lineupPhase?: OfficialLineupPhase;
  minutesToKickoff?: number | null;
  finalLocked?: boolean;
  homeFormation?: string | null;
  awayFormation?: string | null;
  rotationAlert?: string | null;
  warmupSwapCount?: number;
  details?: Record<string, unknown>;
  /** Optional dedupe key + window to avoid duplicate entries within a brief burst */
  dedupeKey?: string;
  dedupeWindowMs?: number;
}

const recentDedupeMap = new Map<string, number>();

export function appendRuntimeLog(input: AppendRuntimeLogInput): SystemLogEntry | null {
  ensureInitialized();
  if (memorySettings.paused) return null;

  const nowMs = Date.now();
  if (input.dedupeKey) {
    const windowMs = input.dedupeWindowMs ?? 3000;
    const prevTs = recentDedupeMap.get(input.dedupeKey);
    if (prevTs && nowMs - prevTs < windowMs) {
      return null;
    }
    recentDedupeMap.set(input.dedupeKey, nowMs);
    if (recentDedupeMap.size > 200) {
      for (const [k, ts] of recentDedupeMap.entries()) {
        if (nowMs - ts > 60_000) recentDedupeMap.delete(k);
      }
    }
  }

  seqCounter += 1;
  const resolvedLeagueName =
    input.leagueName ||
    (input.leagueId && input.leagueId !== 'all' ? LEAGUE_NAME_BY_ID[input.leagueId] : undefined);

  const entry: SystemLogEntry = {
    id: `rt_${nowMs}_${seqCounter}`,
    timestamp: input.timestamp || new Date(nowMs).toISOString(),
    category: input.category,
    level: input.level,
    origin: 'runtime',
    source: input.source,
    action: input.action,
    title: input.title,
    summary: input.summary,
    ...(input.leagueId ? { leagueId: input.leagueId } : {}),
    ...(resolvedLeagueName ? { leagueName: resolvedLeagueName } : {}),
    ...(input.matchId ? { matchId: input.matchId } : {}),
    ...(input.matchLabel ? { matchLabel: input.matchLabel } : {}),
    ...(input.endpoint ? { endpoint: sanitizeEndpointUrl(input.endpoint) } : {}),
    ...(input.httpStatus !== undefined ? { httpStatus: input.httpStatus } : {}),
    ...(input.durationMs !== undefined
      ? { durationMs: input.durationMs !== null ? Math.max(0, Math.round(input.durationMs)) : null }
      : {}),
    ...(input.recordCount !== undefined ? { recordCount: input.recordCount } : {}),
    ...(input.cacheHit !== undefined ? { cacheHit: input.cacheHit } : {}),
    ...(input.predictionStage ? { predictionStage: input.predictionStage } : {}),
    ...(input.pickBefore ? { pickBefore: input.pickBefore } : {}),
    ...(input.pickAfter ? { pickAfter: input.pickAfter } : {}),
    ...(input.probSummary ? { probSummary: input.probSummary } : {}),
    ...(input.deltaSummary ? { deltaSummary: input.deltaSummary } : {}),
    ...(input.lineupPhase ? { lineupPhase: input.lineupPhase } : {}),
    ...(input.minutesToKickoff !== undefined ? { minutesToKickoff: input.minutesToKickoff } : {}),
    ...(input.finalLocked !== undefined ? { finalLocked: input.finalLocked } : {}),
    ...(input.homeFormation !== undefined ? { homeFormation: input.homeFormation } : {}),
    ...(input.awayFormation !== undefined ? { awayFormation: input.awayFormation } : {}),
    ...(input.rotationAlert !== undefined ? { rotationAlert: input.rotationAlert } : {}),
    ...(input.warmupSwapCount !== undefined ? { warmupSwapCount: input.warmupSwapCount } : {}),
    ...(input.details ? { details: input.details } : {}),
  };

  memoryLogs = [entry, ...memoryLogs].slice(0, memorySettings.maxEntries);
  persistLogs();
  emitChange();
  return entry;
}

export function logApiFetch(
  input: Omit<AppendRuntimeLogInput, 'category'>
): SystemLogEntry | null {
  return appendRuntimeLog({ ...input, category: 'api_fetch' });
}

export function logAiPredictionUpdate(
  input: Omit<AppendRuntimeLogInput, 'category'>
): SystemLogEntry | null {
  return appendRuntimeLog({ ...input, category: 'ai_prediction' });
}

export function logPrematchLineup(
  input: Omit<AppendRuntimeLogInput, 'category'>
): SystemLogEntry | null {
  return appendRuntimeLog({ ...input, category: 'prematch_lineup' });
}

export function getRuntimeLogs(): SystemLogEntry[] {
  ensureInitialized();
  return memoryLogs;
}

export function getRuntimeLogSettings(): RuntimeLogSettings {
  ensureInitialized();
  return memorySettings;
}

export function updateRuntimeLogSettings(patch: Partial<RuntimeLogSettings>): RuntimeLogSettings {
  ensureInitialized();
  const nextMax =
    patch.maxEntries !== undefined && VALID_MAX_ENTRIES.has(patch.maxEntries)
      ? patch.maxEntries
      : memorySettings.maxEntries;
  const nextPaused =
    typeof patch.paused === 'boolean' ? patch.paused : memorySettings.paused;

  memorySettings = {
    maxEntries: nextMax,
    paused: nextPaused,
  };
  if (memoryLogs.length > nextMax) {
    memoryLogs = memoryLogs.slice(0, nextMax);
    persistLogs();
  }
  persistSettings();
  emitChange();
  return memorySettings;
}

export function deleteRuntimeLog(id: string): boolean {
  ensureInitialized();
  const before = memoryLogs.length;
  memoryLogs = memoryLogs.filter((x) => x.id !== id);
  if (memoryLogs.length === before) return false;
  persistLogs();
  emitChange();
  return true;
}

export function deleteRuntimeLogsByIds(ids: Iterable<string>): number {
  ensureInitialized();
  const idSet = new Set(ids);
  if (idSet.size === 0) return 0;
  const before = memoryLogs.length;
  memoryLogs = memoryLogs.filter((x) => !idSet.has(x.id));
  const removed = before - memoryLogs.length;
  if (removed > 0) {
    persistLogs();
    emitChange();
  }
  return removed;
}

export function clearRuntimeLogs(category?: SystemLogCategory): number {
  ensureInitialized();
  const before = memoryLogs.length;
  if (!category) {
    memoryLogs = [];
  } else {
    memoryLogs = memoryLogs.filter((x) => x.category !== category);
  }
  const removed = before - memoryLogs.length;
  if (removed > 0) {
    persistLogs();
    emitChange();
  }
  return removed;
}

export function pruneRuntimeLogsOlderThan(hours: number): number {
  ensureInitialized();
  const cutoffMs = Date.now() - Math.max(0, hours) * 3600_000;
  const before = memoryLogs.length;
  memoryLogs = memoryLogs.filter((x) => {
    const ms = Date.parse(x.timestamp);
    return !Number.isFinite(ms) || ms >= cutoffMs;
  });
  const removed = before - memoryLogs.length;
  if (removed > 0) {
    persistLogs();
    emitChange();
  }
  return removed;
}

export function subscribeSystemLogs(listener: LogListener): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSystemLogs() {
  const [runtimeLogs, setRuntimeLogs] = useState<SystemLogEntry[]>(() => getRuntimeLogs());
  const [settings, setSettings] = useState<RuntimeLogSettings>(() => getRuntimeLogSettings());

  useEffect(() => {
    const sync = () => {
      setRuntimeLogs([...getRuntimeLogs()]);
      setSettings({ ...getRuntimeLogSettings() });
    };
    const unsub = subscribeSystemLogs(sync);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === RUNTIME_LOGS_STORAGE_KEY || ev.key === RUNTIME_LOG_SETTINGS_KEY) {
        initialized = false;
        ensureInitialized();
        sync();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsub();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const deleteLog = useCallback((id: string) => deleteRuntimeLog(id), []);
  const deleteLogsByIds = useCallback((ids: Iterable<string>) => deleteRuntimeLogsByIds(ids), []);
  const clearLogs = useCallback((category?: SystemLogCategory) => clearRuntimeLogs(category), []);
  const pruneLogs = useCallback((hours: number) => pruneRuntimeLogsOlderThan(hours), []);
  const updateSettings = useCallback(
    (patch: Partial<RuntimeLogSettings>) => updateRuntimeLogSettings(patch),
    []
  );

  return {
    runtimeLogs,
    settings,
    deleteLog,
    deleteLogsByIds,
    clearLogs,
    pruneLogs,
    updateSettings,
  };
}

function buildExportStamp(): string {
  const bj = new Date(Date.now() + 8 * 3600_000);
  const y = bj.getUTCFullYear();
  const mo = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mm = String(bj.getUTCMinutes()).padStart(2, '0');
  return `${y}${mo}${d}-${hh}${mm}`;
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSystemLogsAsJson(
  entries: SystemLogEntry[],
  scopeLabel = 'all'
): string {
  const filename = `euro-fut-master-logs-${scopeLabel}-${buildExportStamp()}.json`;
  const payload = {
    schema: 'euro-fut-master-system-logs',
    version: 1,
    exportedAt: new Date().toISOString(),
    scope: scopeLabel,
    totalEntries: entries.length,
    entries,
  };
  triggerDownload(
    filename,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8'
  );
  return filename;
}

function csvEscape(val: unknown): string {
  const s = val == null ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportSystemLogsAsCsv(
  entries: SystemLogEntry[],
  scopeLabel = 'all'
): string {
  const filename = `euro-fut-master-logs-${scopeLabel}-${buildExportStamp()}.csv`;
  const headers = [
    '时间(UTC)',
    '分类',
    '级别',
    '来源类型',
    '模块/接口源',
    '动作',
    '联赛',
    '场次',
    '标题',
    '摘要',
    'HTTP状态',
    '耗时(ms)',
    '记录数',
    '接口地址',
  ];
  const catLabel: Record<SystemLogCategory, string> = {
    ai_prediction: 'AI预测更新',
    api_fetch: '接口数据获取',
    prematch_lineup: '赛前阵容确定',
  };
  const rows = [headers.map(csvEscape).join(',')];
  for (const e of entries) {
    rows.push(
      [
        e.timestamp,
        catLabel[e.category],
        e.level,
        e.origin === 'runtime' ? '浏览器实时' : '管线快照',
        e.source,
        e.action,
        e.leagueName || e.leagueId || '',
        e.matchLabel || e.matchId || '',
        e.title,
        e.summary,
        e.httpStatus ?? '',
        e.durationMs ?? '',
        e.recordCount ?? '',
        e.endpoint || '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  triggerDownload(filename, `\uFEFF${rows.join('\r\n')}`, 'text/csv;charset=utf-8');
  return filename;
}
