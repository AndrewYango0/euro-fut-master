import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Filter,
  Info,
  Loader2,
  Pause,
  Play,
  Radar,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  DatasetIndex,
  LeagueId,
  MatchItem,
  MatchLineupBadgeInfo,
  OfficialLineupPhase,
  PredictionStage,
  SystemLogCategory,
  SystemLogEntry,
  SystemLogLevel,
  SystemLogsDataset,
} from '../types/football';
import { DataSourceMode } from '../utils/dataLoader';
import { getMinutesToKickoff, PRE_KICKOFF_PROBE_MINUTES, FINAL_LINEUP_CUTOFF_MINUTES } from '../utils/officialLineupService';
import { formatTimestampBj } from '../utils/predictionTime';
import {
  exportSystemLogsAsCsv,
  exportSystemLogsAsJson,
  useSystemLogs,
} from '../utils/systemLogService';
import { humanizeExperienceBullet, resolveLogCorrectionReason } from '../utils/correctionReason';
import {
  LogCenterLevelFilter,
  LogCenterOriginFilter,
  LogCenterPrefs,
  LogCenterSubTab,
  LogCenterTimeRange,
} from '../utils/userPreferences';

interface SystemLogsViewProps {
  pipelineLogs: SystemLogsDataset | null;
  indexData: DatasetIndex | null;
  dataSource: DataSourceMode;
  matches: MatchItem[];
  lineupBadges: Map<string, MatchLineupBadgeInfo>;
  logPrefs: LogCenterPrefs;
  liveStatus: {
    loading: boolean;
    lastFetchedAt: string | null;
    online: boolean | null;
    autoRefresh: boolean;
    inProgressCount: number;
  };
  onUpdatePrefs: (patch: Partial<LogCenterPrefs>) => void;
  onRefreshLive: () => Promise<void> | void;
  onProbeImminentLineups: () => Promise<void>;
  onProbeSingleMatchLineup: (match: MatchItem) => Promise<void>;
  onSelectMatch: (match: MatchItem) => void;
  onJumpToReview: () => void;
}

const LEAGUE_OPTIONS: { id: 'all' | LeagueId; name: string }[] = [
  { id: 'all', name: '全部五大联赛' },
  { id: 'eng.1', name: '英超' },
  { id: 'esp.1', name: '西甲' },
  { id: 'ita.1', name: '意甲' },
  { id: 'ger.1', name: '德甲' },
  { id: 'fra.1', name: '法甲' },
];

const CATEGORY_META: Record<
  SystemLogCategory,
  { label: string; shortLabel: string; badgeCls: string; icon: React.ComponentType<{ className?: string }> }
> = {
  ai_prediction: {
    label: 'AI 预测更新',
    shortLabel: 'AI预测',
    badgeCls: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-400/35',
    icon: BrainCircuit,
  },
  api_fetch: {
    label: '接口数据获取',
    shortLabel: '接口获取',
    badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-400/35',
    icon: Server,
  },
  prematch_lineup: {
    label: '赛前阵容确定',
    shortLabel: '赛前阵容',
    badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
    icon: Users,
  },
};

const LEVEL_META: Record<
  SystemLogLevel,
  {
    label: string;
    badgeCls: string;
    barCls: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    label: '成功',
    badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
    barCls: 'bg-emerald-400',
    icon: CheckCircle2,
  },
  info: {
    label: '信息',
    badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-400/35',
    barCls: 'bg-sky-400',
    icon: Info,
  },
  warn: {
    label: '预警',
    badgeCls: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
    barCls: 'bg-amber-400',
    icon: AlertTriangle,
  },
  error: {
    label: '异常',
    badgeCls: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
    barCls: 'bg-rose-400',
    icon: AlertCircle,
  },
};

const STAGE_LABELS: Record<PredictionStage, string> = {
  pipeline: '纸面推演',
  official_lineup: '官方首发锁定',
  frozen_prematch: '纸面封存(无首发)',
  walk_forward: '滚动回测',
  live_recalibrated: '临场首发重算',
};

const LINEUP_PHASE_META: Record<OfficialLineupPhase, { label: string; cls: string }> = {
  confirmed: {
    label: '双方首发已确认',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  },
  partial: {
    label: '单边首发已公布',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  },
  awaiting_sheet: {
    label: '等待官方名单',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-400/35',
  },
  far_pre: {
    label: '未到首发窗口',
    cls: 'bg-slate-800 text-slate-300 border-slate-700',
  },
  unavailable: {
    label: '暂未获取',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
  },
};

const PAGE_SIZE = 30;

function formatLogTimeBj(iso: string): { compact: string; full: string } {
  const parsed = formatTimestampBj(iso);
  if (!parsed) return { compact: iso.slice(0, 19), full: iso };
  const bj = new Date(parsed.epochMs + 8 * 3600_000);
  const mo = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mm = String(bj.getUTCMinutes()).padStart(2, '0');
  const ss = String(bj.getUTCSeconds()).padStart(2, '0');
  return {
    compact: `${mo}-${d} ${hh}:${mm}:${ss}`,
    full: parsed.fullBj,
  };
}

function formatCountdown(mins: number): string {
  if (mins <= 0) return `已开赛 ${Math.abs(mins)} 分`;
  if (mins < 60) return `距开赛 ${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m > 0 ? `距开赛 ${h}小时${m}分` : `距开赛 ${h}小时`;
  const days = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `距开赛 ${days}天${remH}小时` : `距开赛 ${days}天`;
}

export const SystemLogsView: React.FC<SystemLogsViewProps> = ({
  pipelineLogs,
  indexData,
  dataSource,
  matches,
  lineupBadges,
  logPrefs,
  liveStatus,
  onUpdatePrefs,
  onRefreshLive,
  onProbeImminentLineups,
  onProbeSingleMatchLineup,
  onSelectMatch,
  onJumpToReview,
}) => {
  const {
    runtimeLogs,
    settings,
    deleteLog,
    deleteLogsByIds,
    clearLogs,
    pruneLogs,
    updateSettings,
  } = useSystemLogs();

  const { subTab, levelFilter, originFilter, leagueFilter, timeRange } = logPrefs;

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [selectedRuntimeIds, setSelectedRuntimeIds] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);
  const [showCleanupMenu, setShowCleanupMenu] = useState(false);
  const [showPipelineRuns, setShowPipelineRuns] = useState(false);
  const [probingAll, setProbingAll] = useState(false);
  const [probingMatchId, setProbingMatchId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3200);
  };

  const matchById = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  // Merge browser runtime logs + backend pipeline snapshot logs (newest first)
  const allEntries = useMemo<SystemLogEntry[]>(() => {
    const map = new Map<string, SystemLogEntry>();
    for (const e of pipelineLogs?.entries || []) {
      map.set(e.id, e);
    }
    for (const e of runtimeLogs) {
      map.set(e.id, e);
    }
    return Array.from(map.values()).sort((a, b) => {
      const ta = Date.parse(a.timestamp);
      const tb = Date.parse(b.timestamp);
      if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) {
        return tb - ta;
      }
      return b.timestamp.localeCompare(a.timestamp);
    });
  }, [runtimeLogs, pipelineLogs]);

  // Category & KPI aggregations
  const kpiStats = useMemo(() => {
    let aiCount = 0;
    let aiPickChanges = 0;
    let aiLatestTs: string | null = null;

    let apiCount = 0;
    let apiSuccess = 0;
    let apiErrors = 0;
    let apiLatencySum = 0;
    let apiLatencyCnt = 0;

    let lineupCount = 0;
    let lineupConfirmed = 0;
    let lineupLocked = 0;
    let lineupAlerts = 0;

    let totalErrors = 0;
    let totalWarns = 0;
    let runtimeCount = 0;
    let pipelineCount = 0;

    for (const e of allEntries) {
      if (e.origin === 'runtime') runtimeCount++;
      else pipelineCount++;
      if (e.level === 'error') totalErrors++;
      else if (e.level === 'warn') totalWarns++;

      if (e.category === 'ai_prediction') {
        aiCount++;
        if (!aiLatestTs) aiLatestTs = e.timestamp;
        if (
          (e.pickBefore && e.pickAfter && e.pickBefore !== e.pickAfter) ||
          e.action.includes('MODIFIED') ||
          e.action.includes('RECALIBRATION')
        ) {
          aiPickChanges++;
        }
      } else if (e.category === 'api_fetch') {
        apiCount++;
        if (e.level === 'error') apiErrors++;
        else apiSuccess++;
        if (typeof e.durationMs === 'number' && Number.isFinite(e.durationMs)) {
          apiLatencySum += e.durationMs;
          apiLatencyCnt++;
        }
      } else if (e.category === 'prematch_lineup') {
        lineupCount++;
        if (e.lineupPhase === 'confirmed') lineupConfirmed++;
        if (e.finalLocked) lineupLocked++;
        if (e.rotationAlert || (e.warmupSwapCount && e.warmupSwapCount > 0)) lineupAlerts++;
      }
    }

    return {
      total: allEntries.length,
      runtimeCount,
      pipelineCount,
      totalErrors,
      totalWarns,
      aiCount,
      aiPickChanges,
      aiLatestTs,
      apiCount,
      apiSuccessRate: apiCount > 0 ? Math.round((apiSuccess / apiCount) * 100) : 100,
      apiErrors,
      apiAvgMs: apiLatencyCnt > 0 ? Math.round(apiLatencySum / apiLatencyCnt) : null,
      lineupCount,
      lineupConfirmed,
      lineupLocked,
      lineupAlerts,
    };
  }, [allEntries]);

  // API Source Health Matrix (grouped by source for api_fetch entries)
  const apiSourceHealth = useMemo(() => {
    const groups = new Map<
      string,
      {
        source: string;
        total: number;
        ok: number;
        warn: number;
        error: number;
        origin: 'runtime' | 'pipeline' | 'mixed';
        avgDurationMs: number | null;
        durSum: number;
        durCnt: number;
        latestTs: string;
        latestLevel: SystemLogLevel;
        latestRecords: number | null;
      }
    >();

    for (const e of allEntries) {
      if (e.category !== 'api_fetch') continue;
      const cur = groups.get(e.source);
      if (!cur) {
        groups.set(e.source, {
          source: e.source,
          total: 1,
          ok: e.level === 'success' || e.level === 'info' ? 1 : 0,
          warn: e.level === 'warn' ? 1 : 0,
          error: e.level === 'error' ? 1 : 0,
          origin: e.origin,
          avgDurationMs: typeof e.durationMs === 'number' ? e.durationMs : null,
          durSum: typeof e.durationMs === 'number' ? e.durationMs : 0,
          durCnt: typeof e.durationMs === 'number' ? 1 : 0,
          latestTs: e.timestamp,
          latestLevel: e.level,
          latestRecords: e.recordCount ?? null,
        });
      } else {
        cur.total += 1;
        if (e.level === 'error') cur.error += 1;
        else if (e.level === 'warn') cur.warn += 1;
        else cur.ok += 1;
        if (cur.origin !== e.origin) cur.origin = 'mixed';
        if (typeof e.durationMs === 'number') {
          cur.durSum += e.durationMs;
          cur.durCnt += 1;
          cur.avgDurationMs = Math.round(cur.durSum / cur.durCnt);
        }
      }
    }

    return Array.from(groups.values()).sort((a, b) => b.latestTs.localeCompare(a.latestTs));
  }, [allEntries]);

  // Upcoming / Live matches for Pre-Kickoff Lineup Monitor Strip
  const monitorMatches = useMemo(() => {
    return matches
      .filter((m) => m.status === 'in' || m.status === 'pre')
      .sort((a, b) => {
        if (a.status === 'in' && b.status !== 'in') return -1;
        if (b.status === 'in' && a.status !== 'in') return 1;
        return a.kickoffUtc.localeCompare(b.kickoffUtc);
      })
      .slice(0, 6);
  }, [matches]);

  // Filtered entries
  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const nowMs = Date.now();
    const cutoffMs =
      timeRange === '1h'
        ? nowMs - 3600_000
        : timeRange === '24h'
        ? nowMs - 24 * 3600_000
        : timeRange === '7d'
        ? nowMs - 7 * 24 * 3600_000
        : 0;

    return allEntries.filter((e) => {
      if (subTab !== 'all' && e.category !== subTab) return false;
      if (levelFilter !== 'all' && e.level !== levelFilter) return false;
      if (originFilter !== 'all' && e.origin !== originFilter) return false;
      if (leagueFilter !== 'all' && e.leagueId !== leagueFilter) return false;
      if (sourceFilter !== 'all' && e.source !== sourceFilter) return false;
      if (cutoffMs > 0) {
        const ts = Date.parse(e.timestamp);
        if (Number.isFinite(ts) && ts < cutoffMs) return false;
      }
      if (q) {
        const linked = e.matchId ? matchById.get(e.matchId) || null : null;
        const readableReason = resolveLogCorrectionReason(e, linked) || '';
        const hay = [
          e.title,
          e.summary,
          readableReason,
          e.source,
          e.action,
          e.matchLabel || '',
          e.matchId || '',
          e.leagueName || '',
          e.endpoint || '',
          e.pickBefore || '',
          e.pickAfter || '',
          e.rotationAlert || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allEntries, subTab, levelFilter, originFilter, leagueFilter, sourceFilter, timeRange, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedEntries = useMemo(
    () => filteredEntries.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredEntries, safePage]
  );

  const pageRuntimeEntries = useMemo(
    () => pagedEntries.filter((e) => e.origin === 'runtime'),
    [pagedEntries]
  );

  const allPageRuntimeSelected =
    pageRuntimeEntries.length > 0 &&
    pageRuntimeEntries.every((e) => selectedRuntimeIds.has(e.id));

  const toggleSelectRuntimeId = (id: string) => {
    setSelectedRuntimeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllPageRuntime = () => {
    setSelectedRuntimeIds((prev) => {
      const next = new Set(prev);
      if (allPageRuntimeSelected) {
        pageRuntimeEntries.forEach((e) => next.delete(e.id));
      } else {
        pageRuntimeEntries.forEach((e) => next.add(e.id));
      }
      return next;
    });
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubTabChange = (nextTab: LogCenterSubTab) => {
    onUpdatePrefs({ subTab: nextTab });
    setSourceFilter('all');
    setPage(1);
  };

  const handleResetFilters = () => {
    onUpdatePrefs({
      levelFilter: 'all',
      originFilter: 'all',
      leagueFilter: 'all',
      timeRange: 'all',
    });
    setSourceFilter('all');
    setSearchQuery('');
    setPage(1);
  };

  const handleProbeImminent = async () => {
    if (probingAll) return;
    setProbingAll(true);
    try {
      await onProbeImminentLineups();
      showToast('已完成赛前官方阵容巡检，结果已写入日志流');
    } finally {
      setProbingAll(false);
    }
  };

  const handleProbeSingle = async (m: MatchItem) => {
    if (probingMatchId) return;
    setProbingMatchId(m.id);
    try {
      await onProbeSingleMatchLineup(m);
      showToast(`已探测 ${m.homeNameZh} vs ${m.awayNameZh} 官方首发，日志已更新`);
    } finally {
      setProbingMatchId(null);
    }
  };

  const handleExport = (fmt: 'json' | 'csv') => {
    const targetList =
      selectedRuntimeIds.size > 0
        ? filteredEntries.filter((e) => selectedRuntimeIds.has(e.id))
        : filteredEntries;
    if (targetList.length === 0) {
      showToast('当前筛选条件下暂无可导出的日志');
      return;
    }
    const scope = selectedRuntimeIds.size > 0 ? 'selected' : subTab;
    const filename =
      fmt === 'json'
        ? exportSystemLogsAsJson(targetList, scope)
        : exportSystemLogsAsCsv(targetList, scope);
    showToast(`已导出 ${targetList.length} 条日志至 ${filename}`);
  };

  const handleBatchDeleteSelected = () => {
    if (selectedRuntimeIds.size === 0) return;
    const removed = deleteLogsByIds(selectedRuntimeIds);
    setSelectedRuntimeIds(new Set());
    showToast(`已删除 ${removed} 条选中的浏览器运行日志`);
  };

  const handleCopyEntryJson = async (entry: SystemLogEntry) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(entry, null, 2));
      setCopiedId(entry.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === entry.id ? null : cur)), 1800);
    } catch {
      showToast('剪贴板复制失败，请手动展开查看');
    }
  };

  const hasActiveFilters =
    levelFilter !== 'all' ||
    originFilter !== 'all' ||
    leagueFilter !== 'all' ||
    timeRange !== 'all' ||
    sourceFilter !== 'all' ||
    searchQuery.trim().length > 0;

  return (
    <div className="space-y-5">
      {/* Toast feedback banner */}
      {toastMsg && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 border border-amber-400/50 text-xs font-bold text-amber-300 shadow-2xl">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Header Banner & Global Operational Controls */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center">
                <ScrollText className="w-4 h-4 text-amber-400" />
              </div>
              <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                系统运行与数据日志中心
              </h1>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                  settings.paused
                    ? 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    settings.paused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
                  }`}
                />
                {settings.paused ? '已暂停记录' : '实时记录中'}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[11px] font-semibold text-slate-300">
                <Database className="w-3 h-3 text-sky-400" />
                {dataSource === 'remote' ? 'GitHub data-live 直连' : '本地静态快照 (./data/)'}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              集中查看、检索与管理 <strong className="text-fuchsia-300">AI 预测更新日志</strong>、
              <strong className="text-sky-300">多源接口获取数据日志</strong> 及{' '}
              <strong className="text-emerald-300">赛前官方阵容确定日志</strong>
              （自动融合浏览器实时记录与数据管线历史快照）。
            </p>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onRefreshLive()}
              disabled={liveStatus.loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-xs font-bold text-sky-300 transition-colors cursor-pointer disabled:opacity-50"
              title="立即调用 ESPN 五大联赛即时比分与盘口接口并记录日志"
            >
              {liveStatus.loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              刷新即时接口
            </button>

            <button
              type="button"
              onClick={() => void handleProbeImminent()}
              disabled={probingAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-xs font-bold text-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
              title="立即巡检进入赛前 T-85m / T-15m 窗口的官方首发并记录日志"
            >
              {probingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radar className="w-3.5 h-3.5" />
              )}
              检测赛前阵容
            </button>

            <button
              type="button"
              onClick={() => {
                updateSettings({ paused: !settings.paused });
                showToast(settings.paused ? '已恢复浏览器实时日志记录' : '已暂停浏览器实时日志记录');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                settings.paused
                  ? 'bg-amber-400 text-slate-950 border-amber-400'
                  : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              {settings.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {settings.paused ? '恢复记录' : '暂停记录'}
            </button>

            <button
              type="button"
              onClick={() => handleExport('json')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              title="导出当前筛选日志为 JSON"
            >
              <FileJson className="w-3.5 h-3.5 text-amber-400" />
              导出JSON
            </button>

            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              title="导出当前筛选日志为 CSV（支持 Excel 打开）"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              导出CSV
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowCleanupMenu((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-xs font-bold text-rose-300 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                清理管理
                <ChevronDown className="w-3 h-3" />
              </button>

              {showCleanupMenu && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setShowCleanupMenu(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-64 rounded-xl bg-[#0c1322] border border-slate-700 shadow-2xl p-2 z-30 space-y-1 text-xs">
                  <div className="px-2 py-1 text-[11px] text-slate-400 border-b border-slate-800">
                    浏览器实时日志管理（当前 {runtimeLogs.length} 条）
                  </div>
                  {subTab !== 'all' && (
                    <button
                      type="button"
                      onClick={() => {
                        const n = clearLogs(subTab);
                        setSelectedRuntimeIds(new Set());
                        setShowCleanupMenu(false);
                        showToast(`已清空「${CATEGORY_META[subTab].label}」浏览器运行日志 ${n} 条`);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-200 cursor-pointer flex items-center justify-between"
                    >
                      <span>清空当前分类运行日志</span>
                      <span className="text-[10px] text-amber-300">{CATEGORY_META[subTab].shortLabel}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const n = pruneLogs(24);
                      setSelectedRuntimeIds(new Set());
                      setShowCleanupMenu(false);
                      showToast(`已清理 24 小时前的运行日志 ${n} 条`);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-200 cursor-pointer"
                  >
                    清理 24 小时前的运行日志
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const n = clearLogs();
                      setSelectedRuntimeIds(new Set());
                      setShowCleanupMenu(false);
                      showToast(`已清空全部浏览器运行日志（共 ${n} 条）`);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300 font-bold cursor-pointer"
                  >
                    清空全部浏览器运行日志
                  </button>
                  <div className="px-2 pt-1.5 text-[10px] text-slate-500 border-t border-slate-800 leading-relaxed">
                    注：服务端管线快照日志来自静态文件 <code>system_logs.json</code>，可通过上方「来源」筛选隐藏。
                  </div>
                </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 4 Interactive KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Card 1: Total */}
          <button
            type="button"
            onClick={() => handleSubTabChange('all')}
            className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer ${
              subTab === 'all'
                ? 'bg-amber-400/10 border-amber-400/60 shadow-[0_0_0_1px_rgba(251,191,36,0.2)]'
                : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-400">全部系统日志</span>
              <Activity className="w-4 h-4 text-amber-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-white">{kpiStats.total}</span>
              <span className="text-[11px] text-slate-400">
                实时 {kpiStats.runtimeCount} · 管线 {kpiStats.pipelineCount}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px]">
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-semibold">
                预警 {kpiStats.totalWarns}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded font-semibold ${
                  kpiStats.totalErrors > 0
                    ? 'bg-rose-500/20 text-rose-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                异常 {kpiStats.totalErrors}
              </span>
            </div>
          </button>

          {/* Card 2: AI Prediction Updates */}
          <button
            type="button"
            onClick={() => handleSubTabChange('ai_prediction')}
            className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer ${
              subTab === 'ai_prediction'
                ? 'bg-fuchsia-500/12 border-fuchsia-400/60 shadow-[0_0_0_1px_rgba(232,121,249,0.2)]'
                : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-400">AI 预测更新日志</span>
              <BrainCircuit className="w-4 h-4 text-fuchsia-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-white">{kpiStats.aiCount}</span>
              <span className="text-[11px] text-fuchsia-300 font-semibold">
                方向调整/重算 {kpiStats.aiPickChanges} 条
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-400 truncate">
              最近更新：
              {kpiStats.aiLatestTs ? formatLogTimeBj(kpiStats.aiLatestTs).compact : '暂无记录'}
            </div>
          </button>

          {/* Card 3: API Data Fetches */}
          <button
            type="button"
            onClick={() => handleSubTabChange('api_fetch')}
            className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer ${
              subTab === 'api_fetch'
                ? 'bg-sky-500/12 border-sky-400/60 shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-400">接口获取数据日志</span>
              <Server className="w-4 h-4 text-sky-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-white">{kpiStats.apiCount}</span>
              <span className="text-[11px] text-emerald-300 font-semibold">
                可用率 {kpiStats.apiSuccessRate}%
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
              <span>
                平均耗时 {kpiStats.apiAvgMs !== null ? `${kpiStats.apiAvgMs}ms` : '--'}
              </span>
              <span>·</span>
              <span>{apiSourceHealth.length} 类数据源</span>
            </div>
          </button>

          {/* Card 4: Pre-Match Lineup Confirmations */}
          <button
            type="button"
            onClick={() => handleSubTabChange('prematch_lineup')}
            className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer ${
              subTab === 'prematch_lineup'
                ? 'bg-emerald-500/12 border-emerald-400/60 shadow-[0_0_0_1px_rgba(52,211,153,0.2)]'
                : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-400">赛前阵容确定日志</span>
              <Users className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-white">{kpiStats.lineupCount}</span>
              <span className="text-[11px] text-emerald-300 font-semibold">
                确认 {kpiStats.lineupConfirmed} · T-15m锁 {kpiStats.lineupLocked}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
              <span>
                轮换/热身换人预警{' '}
                <strong className="text-amber-300">{kpiStats.lineupAlerts}</strong>
              </span>
              <span>·</span>
              <span>已锁徽标 {lineupBadges.size}</span>
            </div>
          </button>
        </div>

        {/* Sub-Tab Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `全部日志流 (${kpiStats.total})`, icon: ScrollText },
                { id: 'ai_prediction', label: `AI预测更新日志 (${kpiStats.aiCount})`, icon: BrainCircuit },
                { id: 'api_fetch', label: `接口数据获取日志 (${kpiStats.apiCount})`, icon: Server },
                { id: 'prematch_lineup', label: `赛前阵容确定日志 (${kpiStats.lineupCount})`, icon: Users },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSubTabChange(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? 'bg-amber-400 text-slate-950 shadow-sm'
                      : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <span>运行日志上限:</span>
            <select
              value={settings.maxEntries}
              onChange={(e) => {
                const cap = Number(e.target.value);
                updateSettings({ maxEntries: cap });
                showToast(`已将浏览器运行日志保留上限调整为 ${cap} 条`);
              }}
              className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-xs font-bold text-slate-200 focus:outline-none cursor-pointer"
            >
              {[100, 300, 500, 1000].map((n) => (
                <option key={n} value={n} className="bg-slate-900 text-white">
                  {n} 条
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Contextual Panel 1: AI Prediction Freshness & Quick Jump (shown on ai_prediction tab) */}
      {subTab === 'ai_prediction' && (
        <section className="rounded-2xl bg-slate-900/85 border border-fuchsia-500/30 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-extrabold text-fuchsia-300">
              <BrainCircuit className="w-4 h-4" />
              AI 预测全链路更新追踪（定时管线校准 → 赛前快照冻结 → 临场首发重算 → 完场自动复盘）
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
              <span>
                最近管线推演：
                <strong className="text-slate-200">
                  {indexData?.matchHubGeneratedAt
                    ? formatLogTimeBj(indexData.matchHubGeneratedAt).full
                    : '未知'}
                </strong>
              </span>
              <span>
                最近复盘台账：
                <strong className="text-slate-200">
                  {indexData?.aiReviewGeneratedAt
                    ? formatLogTimeBj(indexData.aiReviewGeneratedAt).full
                    : '未知'}
                </strong>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onJumpToReview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-fuchsia-500/15 hover:bg-fuchsia-500/25 border border-fuchsia-400/40 text-xs font-bold text-fuchsia-300 cursor-pointer shrink-0"
          >
            打开 AI 复盘与经验库
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Contextual Panel 2: API Source Health Matrix + Pipeline Run History (shown on api_fetch tab) */}
      {subTab === 'api_fetch' && (
        <section className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-sky-400" />
              <h2 className="text-xs sm:text-sm font-extrabold text-white">
                多源接口健康状态矩阵（点击卡片可按接口源筛选）
              </h2>
            </div>
            {(pipelineLogs?.pipelineRuns?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setShowPipelineRuns((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-bold text-sky-300 hover:underline cursor-pointer"
              >
                {showPipelineRuns ? '收起' : '查看'}后端管线运行历史 ({pipelineLogs?.pipelineRuns.length})
                {showPipelineRuns ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {apiSourceHealth.map((src) => {
              const active = sourceFilter === src.source;
              const rate = Math.round(((src.ok + src.warn) / Math.max(1, src.total)) * 100);
              return (
                <button
                  key={src.source}
                  type="button"
                  onClick={() => {
                    setSourceFilter(active ? 'all' : src.source);
                    setPage(1);
                  }}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 border-sky-400/60'
                      : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white truncate">{src.source}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                        LEVEL_META[src.latestLevel].badgeCls
                      }`}
                    >
                      {src.error > 0 ? `异常 ${src.error}` : `${rate}% 正常`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                    <span>调用 {src.total} 次</span>
                    {src.avgDurationMs !== null && <span>均耗 {src.avgDurationMs}ms</span>}
                    {src.latestRecords !== null && <span>最近 {src.latestRecords} 条</span>}
                    <span className="ml-auto text-slate-500">
                      {formatLogTimeBj(src.latestTs).compact}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {showPipelineRuns && pipelineLogs && pipelineLogs.pipelineRuns.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <div className="text-xs font-bold text-slate-300">后端数据管线近期执行档案</div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                      <th className="py-1.5 pr-3">完成时间 (北京时间)</th>
                      <th className="py-1.5 pr-3">管线模块</th>
                      <th className="py-1.5 pr-3">状态</th>
                      <th className="py-1.5 pr-3">耗时</th>
                      <th className="py-1.5">执行摘要</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {pipelineLogs.pipelineRuns.slice(0, 12).map((r) => (
                      <tr key={r.id} className="hover:bg-slate-800/30">
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {formatLogTimeBj(r.finishedAt).compact}
                        </td>
                        <td className="py-2 pr-3 font-bold text-white whitespace-nowrap">
                          {r.pipelineLabel}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              r.status === 'success'
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                                : r.status === 'partial'
                                ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                                : 'bg-rose-500/15 text-rose-300 border-rose-400/35'
                            }`}
                          >
                            {r.status === 'success' ? '成功' : r.status === 'partial' ? '部分成功' : '失败'}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {r.durationMs > 0 ? `${(r.durationMs / 1000).toFixed(1)}s` : '快照记录'}
                        </td>
                        <td className="py-2 text-slate-300">{r.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Contextual Panel 3: Pre-Kickoff Lineup Monitor Strip (shown on prematch_lineup tab) */}
      {subTab === 'prematch_lineup' && (
        <section className="rounded-2xl bg-slate-900/85 border border-emerald-500/30 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                临场赛前官方阵容监控台（T-{PRE_KICKOFF_PROBE_MINUTES}m 自动探测 · T-{FINAL_LINEUP_CUTOFF_MINUTES}m 终版锁定）
              </div>
              <p className="text-[11px] text-slate-400">
                展示近期将开赛或进行中的场次；点击「探测首发」可立即直连 ESPN Summary 接口核验官方 11 人并写入本日志流。
              </p>
            </div>
          </div>

          {monitorMatches.length === 0 ? (
            <div className="text-xs text-slate-400 py-3">当前赛程池中暂无待赛或进行中场次。</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {monitorMatches.map((m) => {
                const mins = getMinutesToKickoff(m.kickoffUtc);
                const badge = lineupBadges.get(m.id);
                const inProbeWindow = m.status === 'in' || mins <= PRE_KICKOFF_PROBE_MINUTES;
                const inLockWindow = m.status === 'in' || mins <= FINAL_LINEUP_CUTOFF_MINUTES;
                const isProbing = probingMatchId === m.id;
                return (
                  <div
                    key={m.id}
                    className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 flex flex-col justify-between gap-2"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold">
                          {m.leagueName} · {m.issueCode}
                        </span>
                        <span
                          className={`font-semibold ${
                            inLockWindow
                              ? 'text-emerald-300'
                              : inProbeWindow
                              ? 'text-amber-300'
                              : 'text-slate-400'
                          }`}
                        >
                          {m.status === 'in' ? `进行中 ${m.statusLabel}` : formatCountdown(mins)}
                        </span>
                      </div>
                      <div className="text-xs font-extrabold text-white truncate">
                        {m.homeNameZh} <span className="text-slate-500 font-normal">vs</span> {m.awayNameZh}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="text-slate-400">
                          {m.dateBj} {m.timeBj}
                        </span>
                        {badge?.finalLocked ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 font-bold">
                            T-15m 终版锁定
                          </span>
                        ) : badge?.confirmed ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 font-bold">
                            双方首发已确认
                          </span>
                        ) : badge?.partial ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/30 font-bold">
                            单边首发确认
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                            {inProbeWindow ? '探测窗口内 · 待公布' : '待进入 T-85m 窗口'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => void handleProbeSingle(m)}
                        disabled={Boolean(probingMatchId)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-[11px] font-bold text-emerald-300 cursor-pointer disabled:opacity-50"
                      >
                        {isProbing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Radar className="w-3 h-3" />
                        )}
                        探测首发
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectMatch(m)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-slate-300 cursor-pointer"
                      >
                        赛事析
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Filter, Search & Batch Management Bar */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="搜索球队、场次、接口URL、动作码、报错关键词..."
              className="w-full pl-8 pr-8 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400/60"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Level Filter Pills */}
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
            {(
              [
                { id: 'all', label: '全级别' },
                { id: 'success', label: '成功' },
                { id: 'info', label: '信息' },
                { id: 'warn', label: '预警' },
                { id: 'error', label: '异常' },
              ] as { id: LogCenterLevelFilter; label: string }[]
            ).map((lv) => (
              <button
                key={lv.id}
                type="button"
                onClick={() => {
                  onUpdatePrefs({ levelFilter: lv.id });
                  setPage(1);
                }}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  levelFilter === lv.id
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {lv.label}
              </button>
            ))}
          </div>

          {/* Origin Filter */}
          <select
            value={originFilter}
            onChange={(e) => {
              onUpdatePrefs({ originFilter: e.target.value as LogCenterOriginFilter });
              setPage(1);
            }}
            className="rounded-xl bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 focus:outline-none cursor-pointer"
          >
            <option value="all" className="bg-slate-900 text-white">全部来源</option>
            <option value="runtime" className="bg-slate-900 text-white">浏览器实时日志</option>
            <option value="pipeline" className="bg-slate-900 text-white">服务端管线快照</option>
          </select>

          {/* League Filter */}
          <select
            value={leagueFilter}
            onChange={(e) => {
              onUpdatePrefs({ leagueFilter: e.target.value as 'all' | LeagueId });
              setPage(1);
            }}
            className="rounded-xl bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 focus:outline-none cursor-pointer"
          >
            {LEAGUE_OPTIONS.map((lg) => (
              <option key={lg.id} value={lg.id} className="bg-slate-900 text-white">
                {lg.name}
              </option>
            ))}
          </select>

          {/* Time Range Filter */}
          <select
            value={timeRange}
            onChange={(e) => {
              onUpdatePrefs({ timeRange: e.target.value as LogCenterTimeRange });
              setPage(1);
            }}
            className="rounded-xl bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 focus:outline-none cursor-pointer"
          >
            <option value="all" className="bg-slate-900 text-white">全部时间</option>
            <option value="1h" className="bg-slate-900 text-white">最近 1 小时</option>
            <option value="24h" className="bg-slate-900 text-white">最近 24 小时</option>
            <option value="7d" className="bg-slate-900 text-white">最近 7 天</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
            >
              <Filter className="w-3 h-3" />
              重置筛选
            </button>
          )}
        </div>

        {/* Active Source Pill & Batch Selection Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {pageRuntimeEntries.length > 0 && (
              <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allPageRuntimeSelected}
                  onChange={toggleSelectAllPageRuntime}
                  className="rounded border-slate-600 accent-amber-400 cursor-pointer"
                />
                <span>全选本页实时日志 ({pageRuntimeEntries.length})</span>
              </label>
            )}

            {sourceFilter !== 'all' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-[11px] font-bold text-sky-300">
                数据源: {sourceFilter}
                <button
                  type="button"
                  onClick={() => setSourceFilter('all')}
                  className="hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {selectedRuntimeIds.size > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-amber-300 font-bold">
                  已选 {selectedRuntimeIds.size} 条
                </span>
                <button
                  type="button"
                  onClick={handleBatchDeleteSelected}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-[11px] font-bold text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  批量删除
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('json')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  导出已选
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRuntimeIds(new Set())}
                  className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  取消选择
                </button>
              </div>
            )}
          </div>

          <div className="text-[11px] text-slate-400">
            匹配 <strong className="text-white">{filteredEntries.length}</strong> 条日志 · 第{' '}
            <strong className="text-amber-300">{safePage}</strong> / {totalPages} 页
          </div>
        </div>
      </section>

      {/* Log Stream List */}
      <section className="space-y-2.5">
        {pagedEntries.length === 0 ? (
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 py-14 px-6 text-center space-y-2">
            <ScrollText className="w-8 h-8 text-slate-500 mx-auto" />
            <p className="text-sm font-bold text-slate-200">当前筛选条件下暂无日志记录</p>
            <p className="text-xs text-slate-400">
              可点击上方「刷新即时接口」或「检测赛前阵容」立即触发真实接口采集，或重置当前筛选条件。
            </p>
          </div>
        ) : (
          pagedEntries.map((entry) => {
            const catMeta = CATEGORY_META[entry.category];
            const lvlMeta = LEVEL_META[entry.level];
            const CatIcon = catMeta.icon;
            const LvlIcon = lvlMeta.icon;
            const timeInfo = formatLogTimeBj(entry.timestamp);
            const isExpanded = expandedIds.has(entry.id);
            const linkedMatch = entry.matchId ? matchById.get(entry.matchId) || null : null;
            const isRuntime = entry.origin === 'runtime';
            const isChecked = selectedRuntimeIds.has(entry.id);

            return (
              <article
                key={entry.id}
                className={`relative overflow-hidden rounded-xl bg-slate-900/90 border transition-colors ${
                  isChecked
                    ? 'border-amber-400/60 bg-amber-400/5'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* Left level color bar */}
                <div className={`absolute left-0 top-0 bottom-0 w-1 ${lvlMeta.barCls}`} />

                <div className="pl-3.5 pr-3.5 py-3 space-y-2">
                  {/* Top Metadata Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {isRuntime && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectRuntimeId(entry.id)}
                          className="rounded border-slate-600 accent-amber-400 cursor-pointer mr-0.5"
                          title="勾选此运行日志以便批量删除或导出"
                        />
                      )}

                      <span
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-slate-300 bg-slate-950 px-2 py-0.5 rounded-md border border-slate-800"
                        title={timeInfo.full}
                      >
                        <Clock className="w-3 h-3 text-slate-500" />
                        {timeInfo.compact}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border ${catMeta.badgeCls}`}
                      >
                        <CatIcon className="w-3 h-3" />
                        {catMeta.shortLabel}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold border ${lvlMeta.badgeCls}`}
                      >
                        <LvlIcon className="w-3 h-3" />
                        {lvlMeta.label}
                      </span>

                      <span
                        className={`px-1.5 py-0.5 rounded-md font-semibold border ${
                          isRuntime
                            ? 'bg-amber-500/10 text-amber-300 border-amber-400/30'
                            : 'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {isRuntime ? '实时' : '管线'}
                      </span>

                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300 font-semibold">
                        {entry.source}
                      </span>

                      {entry.leagueName && (
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-800/90 text-slate-200 font-semibold">
                          {entry.leagueName}
                        </span>
                      )}

                      <span className="hidden sm:inline font-mono text-[10px] text-slate-500">
                        {entry.action}
                      </span>
                    </div>

                    {/* Row Right Controls */}
                    <div className="flex items-center gap-1.5">
                      {linkedMatch && (
                        <button
                          type="button"
                          onClick={() => onSelectMatch(linkedMatch)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-[11px] font-bold text-amber-300 cursor-pointer"
                          title="打开该场次 11v11 阵容、盘路与 AI 预测详情"
                        >
                          赛事析
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleExpand(entry.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-semibold text-slate-300 cursor-pointer"
                      >
                        详情
                        {isExpanded ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>

                      {isRuntime && (
                        <button
                          type="button"
                          onClick={() => {
                            deleteLog(entry.id);
                            setSelectedRuntimeIds((prev) => {
                              const next = new Set(prev);
                              next.delete(entry.id);
                              return next;
                            });
                          }}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title="删除此条实时运行日志"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Title & Summary / Readable Correction Explanation */}
                  {(() => {
                    const correctionReason = resolveLogCorrectionReason(entry, linkedMatch);
                    const detailsObj = entry.details as Record<string, unknown> | undefined;
                    const baseProbs =
                      Array.isArray(detailsObj?.baselineProbs) &&
                      detailsObj.baselineProbs.length === 3
                        ? (detailsObj.baselineProbs as number[])
                        : linkedMatch?.prediction.baselineProbs ?? null;

                    return (
                      <div className="space-y-1.5">
                        <div className="text-xs sm:text-sm font-extrabold text-white">
                          {entry.title}
                        </div>
                        {correctionReason ? (
                          <div className="rounded-lg bg-amber-500/10 border border-amber-400/25 px-3 py-2 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="inline-flex items-center gap-1 font-extrabold text-amber-300">
                                <BrainCircuit className="w-3.5 h-3.5" />
                                修正原因说明
                              </span>
                              {entry.pickBefore && entry.pickAfter && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 border border-amber-400/30 text-amber-200 font-bold text-[10px]">
                                  <span>初判 {entry.pickBefore}</span>
                                  <ArrowRight className="w-2.5 h-2.5" />
                                  <span>修正 {entry.pickAfter}</span>
                                </span>
                              )}
                              {baseProbs && (
                                <span className="text-[10px] text-slate-400 font-mono">
                                  初判概率 主{baseProbs[0]}%/平{baseProbs[1]}%/客{baseProbs[2]}%
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-100 leading-relaxed">
                              {correctionReason}
                            </p>
                          </div>
                        ) : (
                          entry.summary && (
                            <p className="text-xs text-slate-300 leading-relaxed">
                              {entry.summary}
                            </p>
                          )
                        )}
                      </div>
                    );
                  })()}

                  {/* Structured Domain Telemetry Chips */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {entry.matchLabel && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-200 font-bold">
                        {entry.matchLabel}
                      </span>
                    )}

                    {/* API Fetch Badges */}
                    {entry.httpStatus != null && (
                      <span
                        className={`font-mono px-2 py-0.5 rounded-md border font-bold ${
                          entry.httpStatus >= 200 && entry.httpStatus < 300
                            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-400/30'
                            : 'bg-rose-500/15 text-rose-300 border-rose-400/35'
                        }`}
                      >
                        HTTP {entry.httpStatus}
                      </span>
                    )}
                    {entry.durationMs != null && (
                      <span className="font-mono px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-sky-300">
                        耗时 {entry.durationMs >= 1000 ? `${(entry.durationMs / 1000).toFixed(2)}s` : `${entry.durationMs}ms`}
                      </span>
                    )}
                    {entry.recordCount != null && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300">
                        记录 {entry.recordCount} 条
                      </span>
                    )}
                    {entry.cacheHit && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300">
                        缓存命中
                      </span>
                    )}

                    {/* AI Prediction Badges */}
                    {entry.predictionStage && (
                      <span className="px-2 py-0.5 rounded-md bg-fuchsia-500/15 border border-fuchsia-400/30 text-fuchsia-300 font-bold">
                        {STAGE_LABELS[entry.predictionStage] || entry.predictionStage}
                      </span>
                    )}
                    {entry.pickBefore && entry.pickAfter && entry.pickBefore !== entry.pickAfter ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 font-bold">
                        <span>{entry.pickBefore}</span>
                        <ArrowRight className="w-3 h-3" />
                        <span>{entry.pickAfter}</span>
                      </span>
                    ) : entry.pickAfter ? (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-amber-300 font-bold">
                        推荐: {entry.pickAfter}
                      </span>
                    ) : null}
                    {entry.probSummary && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300 font-mono">
                        {entry.probSummary}
                      </span>
                    )}
                    {entry.deltaSummary && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-emerald-300">
                        {entry.deltaSummary}
                      </span>
                    )}

                    {/* Pre-match Lineup Badges */}
                    {entry.lineupPhase && (
                      <span
                        className={`px-2 py-0.5 rounded-md border font-bold ${
                          LINEUP_PHASE_META[entry.lineupPhase]?.cls ||
                          'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {LINEUP_PHASE_META[entry.lineupPhase]?.label || entry.lineupPhase}
                      </span>
                    )}
                    {entry.finalLocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold">
                        <ShieldCheck className="w-3 h-3" />
                        T-15m 终版锁定
                      </span>
                    )}
                    {(entry.homeFormation || entry.awayFormation) && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-sky-300 font-mono font-bold">
                        阵型 {entry.homeFormation || '?'} vs {entry.awayFormation || '?'}
                      </span>
                    )}
                    {entry.rotationAlert && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 font-bold">
                        {entry.rotationAlert}
                      </span>
                    )}
                    {entry.warmupSwapCount && entry.warmupSwapCount > 0 ? (
                      <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/40 text-rose-300 font-bold">
                        热身临阵换人 ×{entry.warmupSwapCount}
                      </span>
                    ) : null}
                    {entry.endpoint && (
                      <span
                        className="font-mono text-[10px] text-slate-500 truncate max-w-[340px]"
                        title={entry.endpoint}
                      >
                        {entry.endpoint}
                      </span>
                    )}
                  </div>

                  {/* Expanded Structured Details Drawer */}
                  {isExpanded && (
                    <div className="mt-2 pt-2.5 border-t border-slate-800 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-400">
                          <span>
                            完整时间: <strong className="text-slate-200">{timeInfo.full}</strong>
                          </span>
                          <span>
                            日志 ID: <code className="text-slate-300">{entry.id}</code>
                          </span>
                          <span>
                            动作码: <code className="text-amber-300">{entry.action}</code>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyEntryJson(entry)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          {copiedId === entry.id ? '已复制 JSON' : '复制详情 JSON'}
                        </button>
                      </div>

                      {entry.endpoint && (
                        <div className="text-[11px] text-slate-400 break-all">
                          接口地址:{' '}
                          <code className="text-sky-300 bg-slate-950 px-1.5 py-0.5 rounded">
                            {entry.endpoint}
                          </code>
                        </div>
                      )}

                      {(() => {
                        const detailsObj = entry.details as Record<string, unknown> | undefined;
                        const appliedList = Array.isArray(detailsObj?.appliedExperiences)
                          ? detailsObj.appliedExperiences.filter(
                              (x): x is string => typeof x === 'string' && x.trim().length > 0
                            )
                          : [];
                        const riskList = Array.isArray(detailsObj?.riskTags)
                          ? detailsObj.riskTags.filter(
                              (x): x is string => typeof x === 'string' && x.trim().length > 0
                            )
                          : [];

                        if (appliedList.length === 0 && riskList.length === 0) return null;

                        return (
                          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2 text-[11px]">
                            {riskList.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-400">风险信号：</span>
                                {riskList.map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/30 text-amber-300 font-semibold text-[10px]"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                            {appliedList.length > 0 && (
                              <div className="space-y-1">
                                <div className="font-bold text-slate-400">
                                  本次校准触发的经验与情报依据：
                                </div>
                                <ul className="list-disc pl-4 space-y-0.5 text-slate-200 leading-relaxed">
                                  {appliedList.map((item, idx) => (
                                    <li key={idx}>{humanizeExperienceBullet(item)}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {entry.details && Object.keys(entry.details).length > 0 && (
                        <details className="group">
                          <summary className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 cursor-pointer select-none">
                            查看原始结构化数据 (JSON)
                          </summary>
                          <pre className="mt-1.5 rounded-xl bg-slate-950 border border-slate-800 p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72">
                            {JSON.stringify(entry.details, null, 2)}
                          </pre>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl bg-slate-900/90 border border-slate-800 px-4 py-2.5 text-xs">
          <span className="text-slate-400">
            显示第 {(safePage - 1) * PAGE_SIZE + 1} -{' '}
            {Math.min(safePage * PAGE_SIZE, filteredEntries.length)} 条，共 {filteredEntries.length} 条
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              上一页
            </button>
            <span className="px-2.5 font-mono font-bold text-amber-300">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold disabled:opacity-40 cursor-pointer"
            >
              下一页
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
