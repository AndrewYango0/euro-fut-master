import type {
  AiReviewLedgerDataset,
  DatasetIndex,
  EuroCupsDataset,
  MatchHubDataset,
  MonthlyDataset,
  SystemLogsDataset,
  TeamFormationsDataset,
} from '../types/football';
import { logApiFetch } from './systemLogService';

export type DataSourceMode = 'remote' | 'local';

export const DEFAULT_REMOTE_DATA_BASE =
  'https://raw.githubusercontent.com/AndrewYango0/euro-fut-master/data-live/public/data';
export const LOCAL_DATA_BASE = './data';

function resolveRemoteBase(): string | null {
  const envVal = (import.meta.env.VITE_REMOTE_DATA_BASE as string | undefined)?.trim();
  if (envVal && ['local', 'off', 'false', '0'].includes(envVal.toLowerCase())) {
    return null;
  }
  const base = envVal || DEFAULT_REMOTE_DATA_BASE;
  return base.replace(/\/+$/, '');
}

/**
 * Pure CORS Simple GET request with AbortController timeout.
 * Avoids custom HTTP headers so raw.githubusercontent.com never requires an OPTIONS preflight.
 */
async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number
): Promise<{ data: T; status: number; durationMs: number }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as T;
    return {
      data,
      status: res.status,
      durationMs: Math.round(performance.now() - t0),
    };
  } finally {
    window.clearTimeout(timer);
  }
}

function isValidDatasetIndex(data: unknown): data is DatasetIndex {
  return (
    Boolean(data) &&
    typeof data === 'object' &&
    Array.isArray((data as DatasetIndex).availableMonths)
  );
}

function getIndexFreshnessMs(idx: DatasetIndex): number {
  const hubTs = idx.matchHubGeneratedAt ? Date.parse(idx.matchHubGeneratedAt) : 0;
  const revTs = idx.aiReviewGeneratedAt ? Date.parse(idx.aiReviewGeneratedAt) : 0;
  const fmtTs = idx.teamFormationsGeneratedAt ? Date.parse(idx.teamFormationsGeneratedAt) : 0;
  const logTs = idx.systemLogsGeneratedAt ? Date.parse(idx.systemLogsGeneratedAt) : 0;
  const monthTs = idx.availableMonths?.[0]?.generatedAt
    ? Date.parse(idx.availableMonths[0].generatedAt)
    : 0;
  return Math.max(
    Number.isFinite(hubTs) ? hubTs : 0,
    Number.isFinite(revTs) ? revTs : 0,
    Number.isFinite(fmtTs) ? fmtTs : 0,
    Number.isFinite(logTs) ? logTs : 0,
    Number.isFinite(monthTs) ? monthTs : 0
  );
}

export interface BootstrapDatasetsResult {
  index: DatasetIndex;
  matchHub: MatchHubDataset | null;
  aiReviewLedger: AiReviewLedgerDataset | null;
  teamFormations: TeamFormationsDataset | null;
  systemLogs: SystemLogsDataset | null;
  euroCups: EuroCupsDataset | null;
  source: DataSourceMode;
}

/**
 * Loads `index.json` and `match_hub.json`:
 * - Production: tries remote `data-live` branch first, using `generatedAt` version query strings
 *   for instant cache invalidation on update + zero-cost browser cache hits between updates.
 *   Automatically falls back to bundled `./data/` on timeout, 404, or offline errors.
 * - Local Dev (`pnpm run dev`): compares local `./data/index.json` vs remote `data-live` timestamps
 *   so local `.bat` updates take immediate effect while still pulling newer remote snapshots otherwise.
 */
export async function loadBootstrapDatasets(): Promise<BootstrapDatasetsResult> {
  const remoteBase = resolveRemoteBase();
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const fiveMinBucket = Math.floor(Date.now() / 300_000);
  const bootStart = performance.now();

  let chosenIndex: DatasetIndex | null = null;
  let chosenSource: DataSourceMode = 'local';
  let indexUrl = `${LOCAL_DATA_BASE}/index.json?t=${minuteBucket}`;
  let indexDurationMs = 0;
  let indexStatus: number | null = 200;
  let remoteIndexFallbackReason: string | null = null;

  if (remoteBase && import.meta.env.DEV) {
    const remoteUrl = `${remoteBase}/index.json?t=${minuteBucket}`;
    const localUrl = `${LOCAL_DATA_BASE}/index.json?t=${minuteBucket}`;
    const [remoteSettled, localSettled] = await Promise.allSettled([
      fetchJsonWithTimeout<DatasetIndex>(remoteUrl, 4500),
      fetchJsonWithTimeout<DatasetIndex>(localUrl, 4500),
    ]);

    const remoteRes =
      remoteSettled.status === 'fulfilled' && isValidDatasetIndex(remoteSettled.value.data)
        ? remoteSettled.value
        : null;
    const localRes =
      localSettled.status === 'fulfilled' && isValidDatasetIndex(localSettled.value.data)
        ? localSettled.value
        : null;

    if (remoteRes && localRes) {
      if (getIndexFreshnessMs(remoteRes.data) > getIndexFreshnessMs(localRes.data)) {
        chosenIndex = remoteRes.data;
        chosenSource = 'remote';
        indexUrl = remoteUrl;
        indexDurationMs = remoteRes.durationMs;
        indexStatus = remoteRes.status;
      } else {
        chosenIndex = localRes.data;
        chosenSource = 'local';
        indexUrl = localUrl;
        indexDurationMs = localRes.durationMs;
        indexStatus = localRes.status;
      }
    } else if (localRes) {
      chosenIndex = localRes.data;
      chosenSource = 'local';
      indexUrl = localUrl;
      indexDurationMs = localRes.durationMs;
      indexStatus = localRes.status;
      if (remoteSettled.status === 'rejected') {
        remoteIndexFallbackReason =
          remoteSettled.reason instanceof Error
            ? remoteSettled.reason.message
            : '远端 data-live 超时或不可达';
      }
    } else if (remoteRes) {
      chosenIndex = remoteRes.data;
      chosenSource = 'remote';
      indexUrl = remoteUrl;
      indexDurationMs = remoteRes.durationMs;
      indexStatus = remoteRes.status;
    }
  } else if (remoteBase) {
    const remoteUrl = `${remoteBase}/index.json?t=${minuteBucket}`;
    try {
      const remoteRes = await fetchJsonWithTimeout<DatasetIndex>(remoteUrl, 6000);
      if (!isValidDatasetIndex(remoteRes.data)) {
        throw new Error('Invalid remote index.json schema');
      }
      chosenIndex = remoteRes.data;
      chosenSource = 'remote';
      indexUrl = remoteUrl;
      indexDurationMs = remoteRes.durationMs;
      indexStatus = remoteRes.status;
    } catch (err) {
      remoteIndexFallbackReason = err instanceof Error ? err.message : String(err);
      console.warn('[DataLoader] Remote data-live branch unreachable, falling back to ./data/:', err);
    }
  }

  if (!chosenIndex) {
    const localUrl = `${LOCAL_DATA_BASE}/index.json?t=${minuteBucket}`;
    try {
      const localRes = await fetchJsonWithTimeout<DatasetIndex>(localUrl, 8000);
      if (!isValidDatasetIndex(localRes.data)) {
        throw new Error('无法解析月度索引数据 (index.json)');
      }
      chosenIndex = localRes.data;
      chosenSource = 'local';
      indexUrl = localUrl;
      indexDurationMs = localRes.durationMs;
      indexStatus = localRes.status;
    } catch (err) {
      logApiFetch({
        level: 'error',
        source: '静态数据通道 (DataLoader)',
        action: 'INDEX_LOAD_FAILED',
        title: '索引清单 index.json 加载失败',
        summary: err instanceof Error ? err.message : '无法获取数据索引',
        endpoint: localUrl,
        durationMs: Math.round(performance.now() - bootStart),
      });
      throw err;
    }
  }

  logApiFetch({
    level: remoteIndexFallbackReason ? 'warn' : 'success',
    source: chosenSource === 'remote' ? 'GitHub data-live 通道' : '本地静态快照 (./data/)',
    action: remoteIndexFallbackReason ? 'INDEX_LOADED_FALLBACK' : 'INDEX_LOADED',
    title: `数据索引加载完成 · 最新期数 ${chosenIndex.latestMonth}`,
    summary: remoteIndexFallbackReason
      ? `远端 data-live 不可达（${remoteIndexFallbackReason}），已自动回落本地快照（共 ${chosenIndex.availableMonths.length} 期月刊）`
      : `成功通过${chosenSource === 'remote' ? ' GitHub data-live 直连' : '本地静态快照'}加载索引（共 ${chosenIndex.availableMonths.length} 期月刊）`,
    endpoint: indexUrl,
    httpStatus: indexStatus,
    durationMs: indexDurationMs,
    recordCount: chosenIndex.availableMonths.length,
    details: {
      source: chosenSource,
      latestMonth: chosenIndex.latestMonth,
      matchHubGeneratedAt: chosenIndex.matchHubGeneratedAt ?? null,
      aiReviewGeneratedAt: chosenIndex.aiReviewGeneratedAt ?? null,
      teamFormationsGeneratedAt: chosenIndex.teamFormationsGeneratedAt ?? null,
      systemLogsGeneratedAt: chosenIndex.systemLogsGeneratedAt ?? null,
      ...(remoteIndexFallbackReason ? { remoteFallbackReason: remoteIndexFallbackReason } : {}),
    },
    dedupeKey: `dataloader_index_${chosenSource}_${chosenIndex.matchHubGeneratedAt || ''}`,
    dedupeWindowMs: 5000,
  });

  const hubVersion =
    chosenIndex.matchHubGeneratedAt ||
    chosenIndex.availableMonths?.[0]?.generatedAt ||
    String(fiveMinBucket);
  const hubQuery = `?v=${encodeURIComponent(hubVersion)}`;

  const revVersion =
    chosenIndex.aiReviewGeneratedAt ||
    chosenIndex.matchHubGeneratedAt ||
    String(fiveMinBucket);
  const revQuery = `?v=${encodeURIComponent(revVersion)}`;

  const fmtVersion =
    chosenIndex.teamFormationsGeneratedAt ||
    chosenIndex.matchHubGeneratedAt ||
    String(fiveMinBucket);
  const fmtQuery = `?v=${encodeURIComponent(fmtVersion)}`;

  const logVersion =
    chosenIndex.systemLogsGeneratedAt ||
    chosenIndex.matchHubGeneratedAt ||
    String(fiveMinBucket);
  const logQuery = `?v=${encodeURIComponent(logVersion)}`;

  const euroVersion =
    chosenIndex.euroCupsGeneratedAt ||
    chosenIndex.matchHubGeneratedAt ||
    String(fiveMinBucket);
  const euroQuery = `?v=${encodeURIComponent(euroVersion)}`;

  const fetchSnapshotWithLog = async <T,>(opts: {
    filename: string;
    query: string;
    label: string;
    action: string;
    countOf: (data: T) => number | null;
    summaryOf: (data: T, usedFallback: boolean, sourceUsed: DataSourceMode) => string;
  }): Promise<T | null> => {
    const { filename, query, label, action, countOf, summaryOf } = opts;
    const remoteUrl = remoteBase ? `${remoteBase}/${filename}${query}` : null;
    const localUrl = `${LOCAL_DATA_BASE}/${filename}${query}`;
    const t0 = performance.now();

    if (chosenSource === 'remote' && remoteUrl) {
      try {
        const res = await fetchJsonWithTimeout<T>(remoteUrl, 10_000);
        logApiFetch({
          level: 'success',
          source: 'GitHub data-live 通道',
          action,
          title: `${label}加载成功`,
          summary: summaryOf(res.data, false, 'remote'),
          endpoint: remoteUrl,
          httpStatus: res.status,
          durationMs: res.durationMs,
          recordCount: countOf(res.data),
          dedupeKey: `dataloader_${filename}_remote`,
          dedupeWindowMs: 5000,
        });
        return res.data;
      } catch (err) {
        console.warn(`[DataLoader] Remote ${filename} failed, falling back to ./data/${filename}:`, err);
        try {
          const fbRes = await fetchJsonWithTimeout<T>(localUrl, 10_000);
          logApiFetch({
            level: 'warn',
            source: '本地静态快照 (./data/)',
            action: `${action}_FALLBACK`,
            title: `${label}远端失败，已回落本地快照`,
            summary: summaryOf(fbRes.data, true, 'local'),
            endpoint: localUrl,
            httpStatus: fbRes.status,
            durationMs: Math.round(performance.now() - t0),
            recordCount: countOf(fbRes.data),
            details: { remoteError: err instanceof Error ? err.message : String(err) },
            dedupeKey: `dataloader_${filename}_fallback`,
            dedupeWindowMs: 5000,
          });
          return fbRes.data;
        } catch (fbErr) {
          logApiFetch({
            level: 'error',
            source: '静态数据通道 (DataLoader)',
            action: `${action}_FAILED`,
            title: `${label}加载失败`,
            summary: fbErr instanceof Error ? fbErr.message : String(fbErr),
            endpoint: localUrl,
            durationMs: Math.round(performance.now() - t0),
          });
          return null;
        }
      }
    }

    try {
      const res = await fetchJsonWithTimeout<T>(localUrl, 10_000);
      logApiFetch({
        level: 'success',
        source: '本地静态快照 (./data/)',
        action,
        title: `${label}加载成功`,
        summary: summaryOf(res.data, false, 'local'),
        endpoint: localUrl,
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: countOf(res.data),
        dedupeKey: `dataloader_${filename}_local`,
        dedupeWindowMs: 5000,
      });
      return res.data;
    } catch (err) {
      // system_logs.json is optional on older snapshots; log info/warn rather than noisy error
      logApiFetch({
        level: filename === 'system_logs.json' || filename === 'euro_cups.json' ? 'warn' : 'error',
        source: '本地静态快照 (./data/)',
        action: `${action}_FAILED`,
        title: `${label}加载失败`,
        summary: err instanceof Error ? err.message : String(err),
        endpoint: localUrl,
        durationMs: Math.round(performance.now() - t0),
      });
      return null;
    }
  };

  const [matchHub, aiReviewLedger, teamFormations, systemLogs, euroCups] = await Promise.all([
    fetchSnapshotWithLog<MatchHubDataset>({
      filename: 'match_hub.json',
      query: hubQuery,
      label: '赛事比分与盘路预测库 (match_hub)',
      action: 'MATCH_HUB_LOADED',
      countOf: (d) => d.totalMatches ?? d.matches?.length ?? null,
      summaryOf: (d, fb, src) =>
        `${fb ? '回落本地' : src === 'remote' ? '远端直连' : '本地读取'}：共 ${d.totalMatches} 场（待赛 ${d.upcomingCount} / 完场 ${d.completedCount}）`,
    }),
    fetchSnapshotWithLog<AiReviewLedgerDataset>({
      filename: 'ai_review_ledger.json',
      query: revQuery,
      label: 'AI 复盘与经验反哺台账 (ai_review_ledger)',
      action: 'AI_REVIEW_LEDGER_LOADED',
      countOf: (d) => d.totalReviewed ?? d.reviews?.length ?? null,
      summaryOf: (d, fb, src) =>
        `${fb ? '回落本地' : src === 'remote' ? '远端直连' : '本地读取'}：已复盘 ${d.totalReviewed} 场 · 冻结赛前快照 ${Object.keys(d.prematchSnapshots || {}).length} 条`,
    }),
    fetchSnapshotWithLog<TeamFormationsDataset>({
      filename: 'team_formations.json',
      query: fmtQuery,
      label: '五大联赛常用阵型库 (team_formations)',
      action: 'TEAM_FORMATIONS_LOADED',
      countOf: (d) => d.totalClubs ?? d.clubs?.length ?? null,
      summaryOf: (d, fb, src) =>
        `${fb ? '回落本地' : src === 'remote' ? '远端直连' : '本地读取'}：覆盖 ${d.totalClubs} 队 · 分析 ${d.totalMatchesAnalyzed} 场真实阵型`,
    }),
    fetchSnapshotWithLog<SystemLogsDataset>({
      filename: 'system_logs.json',
      query: logQuery,
      label: '数据管线历史日志快照 (system_logs)',
      action: 'SYSTEM_LOGS_LOADED',
      countOf: (d) => d.entries?.length ?? null,
      summaryOf: (d, fb, src) =>
        `${fb ? '回落本地' : src === 'remote' ? '远端直连' : '本地读取'}：载入 ${d.entries?.length || 0} 条服务端管线日志与 ${d.pipelineRuns?.length || 0} 次运行记录`,
    }),
    fetchSnapshotWithLog<EuroCupsDataset>({
      filename: 'euro_cups.json',
      query: euroQuery,
      label: '欧冠/欧联/欧协联跨联赛专区库 (euro_cups)',
      action: 'EURO_CUPS_LOADED',
      countOf: (d) => d.totalMatches ?? d.matches?.length ?? null,
      summaryOf: (d, fb, src) =>
        `${fb ? '回落本地' : src === 'remote' ? '远端直连' : '本地读取'}：共 ${d.totalMatches} 场欧战赛事（待赛 ${d.upcomingCount} / 完场 ${d.completedCount}）`,
    }),
  ]);

  return {
    index: chosenIndex,
    matchHub,
    aiReviewLedger,
    teamFormations,
    systemLogs,
    euroCups,
    source: chosenSource,
  };
}

/**
 * Loads `months/{YYYY-MM}.json` from the active source (`remote` data-live first, falling back to `./data/`).
 */
export async function loadMonthlyDatasetWithFallback(
  month: string,
  indexData: DatasetIndex | null,
  preferredSource: DataSourceMode
): Promise<{ dataset: MonthlyDataset; source: DataSourceMode }> {
  const remoteBase = resolveRemoteBase();
  const monthMeta = indexData?.availableMonths.find((m) => m.month === month);
  const versionTag = monthMeta?.generatedAt || month;
  const query = `?v=${encodeURIComponent(versionTag)}`;
  const t0 = performance.now();

  if (preferredSource === 'remote' && remoteBase) {
    const remoteUrl = `${remoteBase}/months/${month}.json${query}`;
    try {
      const res = await fetchJsonWithTimeout<MonthlyDataset>(remoteUrl, 12_000);
      logApiFetch({
        level: 'success',
        source: 'GitHub data-live 通道',
        action: 'MONTHLY_CARDS_LOADED',
        title: `${month} 月度角色卡库加载成功`,
        summary: `远端直连载入 ${res.data.totalPlayers} 球员 + ${res.data.totalCoaches} 主帅（${res.data.totalClubs} 队）`,
        endpoint: remoteUrl,
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: res.data.cards?.length ?? null,
        dedupeKey: `dataloader_month_${month}_remote`,
        dedupeWindowMs: 5000,
      });
      return { dataset: res.data, source: 'remote' };
    } catch (err) {
      console.warn(
        `[DataLoader] Remote months/${month}.json failed, falling back to ./data/months/${month}.json:`,
        err
      );
    }
  }

  const localUrl = `${LOCAL_DATA_BASE}/months/${month}.json${query}`;
  try {
    const res = await fetchJsonWithTimeout<MonthlyDataset>(localUrl, 12_000);
    logApiFetch({
      level: preferredSource === 'remote' ? 'warn' : 'success',
      source: '本地静态快照 (./data/)',
      action: preferredSource === 'remote' ? 'MONTHLY_CARDS_FALLBACK' : 'MONTHLY_CARDS_LOADED',
      title: `${month} 月度角色卡库${preferredSource === 'remote' ? '回落本地加载' : '加载成功'}`,
      summary: `载入 ${res.data.totalPlayers} 球员 + ${res.data.totalCoaches} 主帅（${res.data.totalClubs} 队）`,
      endpoint: localUrl,
      httpStatus: res.status,
      durationMs: Math.round(performance.now() - t0),
      recordCount: res.data.cards?.length ?? null,
      dedupeKey: `dataloader_month_${month}_local`,
      dedupeWindowMs: 5000,
    });
    return { dataset: res.data, source: 'local' };
  } catch (err) {
    logApiFetch({
      level: 'error',
      source: '静态数据通道 (DataLoader)',
      action: 'MONTHLY_CARDS_FAILED',
      title: `${month} 月度角色卡库加载失败`,
      summary: err instanceof Error ? err.message : String(err),
      endpoint: localUrl,
      durationMs: Math.round(performance.now() - t0),
    });
    throw err;
  }
}
