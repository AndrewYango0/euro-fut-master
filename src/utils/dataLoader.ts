import type {
  AiReviewLedgerDataset,
  DatasetIndex,
  MatchHubDataset,
  MonthlyDataset,
  TeamFormationsDataset,
} from '../types/football';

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
async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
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
  const monthTs = idx.availableMonths?.[0]?.generatedAt
    ? Date.parse(idx.availableMonths[0].generatedAt)
    : 0;
  return Math.max(
    Number.isFinite(hubTs) ? hubTs : 0,
    Number.isFinite(revTs) ? revTs : 0,
    Number.isFinite(fmtTs) ? fmtTs : 0,
    Number.isFinite(monthTs) ? monthTs : 0
  );
}

export interface BootstrapDatasetsResult {
  index: DatasetIndex;
  matchHub: MatchHubDataset | null;
  aiReviewLedger: AiReviewLedgerDataset | null;
  teamFormations: TeamFormationsDataset | null;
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

  let chosenIndex: DatasetIndex | null = null;
  let chosenSource: DataSourceMode = 'local';

  if (remoteBase && import.meta.env.DEV) {
    const [remoteSettled, localSettled] = await Promise.allSettled([
      fetchJsonWithTimeout<DatasetIndex>(`${remoteBase}/index.json?t=${minuteBucket}`, 4500),
      fetchJsonWithTimeout<DatasetIndex>(`${LOCAL_DATA_BASE}/index.json?t=${minuteBucket}`, 4500),
    ]);

    const remoteIdx =
      remoteSettled.status === 'fulfilled' && isValidDatasetIndex(remoteSettled.value)
        ? remoteSettled.value
        : null;
    const localIdx =
      localSettled.status === 'fulfilled' && isValidDatasetIndex(localSettled.value)
        ? localSettled.value
        : null;

    if (remoteIdx && localIdx) {
      if (getIndexFreshnessMs(remoteIdx) > getIndexFreshnessMs(localIdx)) {
        chosenIndex = remoteIdx;
        chosenSource = 'remote';
      } else {
        chosenIndex = localIdx;
        chosenSource = 'local';
      }
    } else if (localIdx) {
      chosenIndex = localIdx;
      chosenSource = 'local';
    } else if (remoteIdx) {
      chosenIndex = remoteIdx;
      chosenSource = 'remote';
    }
  } else if (remoteBase) {
    try {
      const remoteIdx = await fetchJsonWithTimeout<DatasetIndex>(
        `${remoteBase}/index.json?t=${minuteBucket}`,
        6000
      );
      if (!isValidDatasetIndex(remoteIdx)) {
        throw new Error('Invalid remote index.json schema');
      }
      chosenIndex = remoteIdx;
      chosenSource = 'remote';
    } catch (err) {
      console.warn('[DataLoader] Remote data-live branch unreachable, falling back to ./data/:', err);
    }
  }

  if (!chosenIndex) {
    const localIdx = await fetchJsonWithTimeout<DatasetIndex>(
      `${LOCAL_DATA_BASE}/index.json?t=${minuteBucket}`,
      8000
    );
    if (!isValidDatasetIndex(localIdx)) {
      throw new Error('无法解析月度索引数据 (index.json)');
    }
    chosenIndex = localIdx;
    chosenSource = 'local';
  }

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

  let matchHub: MatchHubDataset | null = null;
  let aiReviewLedger: AiReviewLedgerDataset | null = null;
  let teamFormations: TeamFormationsDataset | null = null;

  if (chosenSource === 'remote' && remoteBase) {
    const [hubRes, ledgerRes, fmtRes] = await Promise.all([
      fetchJsonWithTimeout<MatchHubDataset>(
        `${remoteBase}/match_hub.json${hubQuery}`,
        10_000
      ).catch(async (err) => {
        console.warn('[DataLoader] Remote match_hub.json failed, falling back to ./data/match_hub.json:', err);
        return fetchJsonWithTimeout<MatchHubDataset>(
          `${LOCAL_DATA_BASE}/match_hub.json${hubQuery}`,
          10_000
        ).catch(() => null);
      }),
      fetchJsonWithTimeout<AiReviewLedgerDataset>(
        `${remoteBase}/ai_review_ledger.json${revQuery}`,
        10_000
      ).catch(async () =>
        fetchJsonWithTimeout<AiReviewLedgerDataset>(
          `${LOCAL_DATA_BASE}/ai_review_ledger.json${revQuery}`,
          10_000
        ).catch(() => null)
      ),
      fetchJsonWithTimeout<TeamFormationsDataset>(
        `${remoteBase}/team_formations.json${fmtQuery}`,
        10_000
      ).catch(async () =>
        fetchJsonWithTimeout<TeamFormationsDataset>(
          `${LOCAL_DATA_BASE}/team_formations.json${fmtQuery}`,
          10_000
        ).catch(() => null)
      ),
    ]);
    matchHub = hubRes;
    aiReviewLedger = ledgerRes;
    teamFormations = fmtRes;
  } else {
    const [hubRes, ledgerRes, fmtRes] = await Promise.all([
      fetchJsonWithTimeout<MatchHubDataset>(
        `${LOCAL_DATA_BASE}/match_hub.json${hubQuery}`,
        10_000
      ).catch(() => null),
      fetchJsonWithTimeout<AiReviewLedgerDataset>(
        `${LOCAL_DATA_BASE}/ai_review_ledger.json${revQuery}`,
        10_000
      ).catch(() => null),
      fetchJsonWithTimeout<TeamFormationsDataset>(
        `${LOCAL_DATA_BASE}/team_formations.json${fmtQuery}`,
        10_000
      ).catch(() => null),
    ]);
    matchHub = hubRes;
    aiReviewLedger = ledgerRes;
    teamFormations = fmtRes;
  }

  return {
    index: chosenIndex,
    matchHub,
    aiReviewLedger,
    teamFormations,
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

  if (preferredSource === 'remote' && remoteBase) {
    try {
      const dataset = await fetchJsonWithTimeout<MonthlyDataset>(
        `${remoteBase}/months/${month}.json${query}`,
        12_000
      );
      return { dataset, source: 'remote' };
    } catch (err) {
      console.warn(
        `[DataLoader] Remote months/${month}.json failed, falling back to ./data/months/${month}.json:`,
        err
      );
    }
  }

  const dataset = await fetchJsonWithTimeout<MonthlyDataset>(
    `${LOCAL_DATA_BASE}/months/${month}.json${query}`,
    12_000
  );
  return { dataset, source: 'local' };
}
