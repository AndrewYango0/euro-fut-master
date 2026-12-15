import { useCallback, useEffect, useRef, useState } from 'react';
import {
  arePrefsContentEqual,
  createBackupPayload,
  ImportMode,
  mergePreferences,
  parseBackupText,
  UserPreferencesState,
} from './userPreferences';
import { logApiFetch } from './systemLogService';

export const CLOUD_CONFIG_STORAGE_KEY = 'euro_fut_master_gist_sync_v1';
export const GIST_SYNC_FILENAME = 'euro-fut-master-sync.json';
export const GIST_DESCRIPTION =
  'EURO FUT MASTER · 用户偏好、置顶比赛与模拟预测私有云同步快照';
export const GITHUB_CREATE_TOKEN_URL =
  'https://github.com/settings/tokens/new?scopes=gist&description=EURO_FUT_MASTER_Cloud_Sync';

export type CloudSyncDirection = 'push' | 'pull' | 'merge';
export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface GistSyncConfig {
  token: string;
  gistId: string;
  ownerLogin: string;
  htmlUrl: string;
  autoSync: boolean;
  lastSyncedAt: string | null;
  lastDirection: CloudSyncDirection | null;
}

export interface CloudSyncActionResult {
  ok: boolean;
  message: string;
  gistId?: string;
  remoteData?: UserPreferencesState;
}

const DEFAULT_SYNC_CONFIG: GistSyncConfig = {
  token: '',
  gistId: '',
  ownerLogin: '',
  htmlUrl: '',
  autoSync: true,
  lastSyncedAt: null,
  lastDirection: null,
};

function readSyncConfig(): GistSyncConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_SYNC_CONFIG };
  try {
    const raw = window.localStorage.getItem(CLOUD_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SYNC_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
      gistId: typeof parsed.gistId === 'string' ? parsed.gistId.trim() : '',
      ownerLogin: typeof parsed.ownerLogin === 'string' ? parsed.ownerLogin : '',
      htmlUrl: typeof parsed.htmlUrl === 'string' ? parsed.htmlUrl : '',
      autoSync: typeof parsed.autoSync === 'boolean' ? parsed.autoSync : true,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      lastDirection:
        parsed.lastDirection === 'push' ||
        parsed.lastDirection === 'pull' ||
        parsed.lastDirection === 'merge'
          ? parsed.lastDirection
          : null,
    };
  } catch {
    return { ...DEFAULT_SYNC_CONFIG };
  }
}

function writeSyncConfig(cfg: GistSyncConfig) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CLOUD_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

function buildGithubHeaders(token: string, withJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token.trim()}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (withJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function formatGithubError(status: number, fallbackMsg?: string): string {
  if (status === 401) {
    return 'GitHub Token 无效或已过期，请检查或重新生成带 gist 权限的 Token。';
  }
  if (status === 403) {
    return '权限不足或触发 GitHub API 频率限制：请确认 Token 已勾选 gist 权限。';
  }
  if (status === 404) {
    return '未找到对应的云端 Gist（ID 不存在或该 Token 无访问权限）。';
  }
  if (status === 422) {
    return 'GitHub 校验请求参数失败，请检查 Gist ID 是否正确。';
  }
  return fallbackMsg || `GitHub API 请求失败 (HTTP ${status})`;
}

async function githubFetch(
  url: string,
  token: string,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        ...buildGithubHeaders(token, Boolean(init?.body)),
        ...(init?.headers || {}),
      },
    });
    return res;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('连接 GitHub API 超时，请检查当前网络环境。');
    }
    throw new Error('无法连接 GitHub API，请检查网络或代理设置。');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function verifyGithubToken(token: string): Promise<{ login: string }> {
  const res = await githubFetch('https://api.github.com/user', token);
  if (!res.ok) {
    throw new Error(formatGithubError(res.status));
  }
  const data = await res.json();
  return { login: String(data?.login || 'GitHub 用户') };
}

export async function findExistingSyncGist(
  token: string
): Promise<{ gistId: string; htmlUrl: string } | null> {
  const res = await githubFetch('https://api.github.com/gists?per_page=100', token);
  if (!res.ok) {
    throw new Error(formatGithubError(res.status));
  }
  const list = await res.json();
  if (!Array.isArray(list)) return null;
  for (const g of list) {
    if (g && g.files && typeof g.files === 'object' && GIST_SYNC_FILENAME in g.files) {
      return {
        gistId: String(g.id),
        htmlUrl: String(g.html_url || ''),
      };
    }
  }
  return null;
}

export async function createPrivateSyncGist(
  token: string,
  prefs: UserPreferencesState
): Promise<{ gistId: string; htmlUrl: string }> {
  const content = JSON.stringify(createBackupPayload(prefs), null, 2);
  const res = await githubFetch('https://api.github.com/gists', token, {
    method: 'POST',
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_SYNC_FILENAME]: { content },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(formatGithubError(res.status));
  }
  const data = await res.json();
  return {
    gistId: String(data.id),
    htmlUrl: String(data.html_url || ''),
  };
}

export async function pushPrefsToGist(
  token: string,
  gistId: string,
  prefs: UserPreferencesState
): Promise<{ htmlUrl: string }> {
  const content = JSON.stringify(createBackupPayload(prefs), null, 2);
  const res = await githubFetch(
    `https://api.github.com/gists/${encodeURIComponent(gistId)}`,
    token,
    {
      method: 'PATCH',
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        files: {
          [GIST_SYNC_FILENAME]: { content },
        },
      }),
    }
  );
  if (!res.ok) {
    throw new Error(formatGithubError(res.status));
  }
  const data = await res.json();
  return { htmlUrl: String(data.html_url || '') };
}

export async function pullPrefsFromGist(
  token: string,
  gistId: string
): Promise<{ data: UserPreferencesState; htmlUrl: string; updatedAt?: string }> {
  const res = await githubFetch(
    `https://api.github.com/gists/${encodeURIComponent(gistId)}`,
    token
  );
  if (!res.ok) {
    throw new Error(formatGithubError(res.status));
  }
  const gist = await res.json();
  const files = gist?.files as Record<string, any> | undefined;
  const targetFile =
    files?.[GIST_SYNC_FILENAME] ||
    (files
      ? Object.values(files).find(
          (f: any) => typeof f?.filename === 'string' && f.filename.endsWith('.json')
        )
      : undefined);

  if (!targetFile) {
    throw new Error(`该 Gist 中尚未包含 ${GIST_SYNC_FILENAME} 备份文件。`);
  }

  let rawContent: string = typeof targetFile.content === 'string' ? targetFile.content : '';
  if (targetFile.truncated && typeof targetFile.raw_url === 'string') {
    const rawRes = await fetch(targetFile.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) {
      throw new Error('读取完整云端备份内容失败，请重试。');
    }
    rawContent = await rawRes.text();
  }

  const parsed = parseBackupText(rawContent);
  if (!parsed.ok) {
    throw new Error(`云端备份格式异常：${parsed.error}`);
  }

  return {
    data: parsed.data,
    htmlUrl: String(gist?.html_url || ''),
    updatedAt: typeof gist?.updated_at === 'string' ? gist.updated_at : undefined,
  };
}

/* ============================================================================
 * Local Backup Export Helpers
 * ========================================================================== */

export function serializeBackupJson(prefs: UserPreferencesState): string {
  return JSON.stringify(createBackupPayload(prefs), null, 2);
}

export function downloadBackupFile(prefs: UserPreferencesState): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}`;
  const filename = `euro-fut-master-backup-${stamp}.json`;
  const jsonText = serializeBackupJson(prefs);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

/* ============================================================================
 * React Hook: useCloudSync (Auto + Manual GitHub Gist Private Cloud Sync)
 * ========================================================================== */

function formatNowTime(): string {
  return new Date().toLocaleString('zh-CN', { hour12: false });
}

export function useCloudSync(options: {
  prefs: UserPreferencesState;
  localMutationVersion: number;
  applyExternalPrefs: (
    incoming: UserPreferencesState,
    mode: ImportMode,
    source?: 'local_import' | 'cloud_sync'
  ) => UserPreferencesState;
}) {
  const { prefs, localMutationVersion, applyExternalPrefs } = options;
  const [config, setConfig] = useState<GistSyncConfig>(() => readSyncConfig());
  const [syncState, setSyncState] = useState<{
    status: CloudSyncStatus;
    message: string | null;
  }>({
    status: 'idle',
    message: null,
  });

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const configRef = useRef(config);
  configRef.current = config;
  const busyRef = useRef(false);
  const pendingAutoPushRef = useRef(false);
  const initialSyncedRef = useRef(false);
  const syncNowRef = useRef<
    | ((
        direction: CloudSyncDirection,
        opts?: { silent?: boolean; overrideConfig?: { token: string; gistId: string } }
      ) => Promise<CloudSyncActionResult>)
    | null
  >(null);

  const isConnected = Boolean(config.token && config.gistId);

  const saveConfig = useCallback((updater: (prev: GistSyncConfig) => GistSyncConfig) => {
    setConfig((prev) => {
      const next = updater(prev);
      writeSyncConfig(next);
      return next;
    });
  }, []);

  const syncNow = useCallback(
    async (
      direction: CloudSyncDirection,
      opts?: { silent?: boolean; overrideConfig?: { token: string; gistId: string } }
    ): Promise<CloudSyncActionResult> => {
      const tk = (opts?.overrideConfig?.token ?? configRef.current.token).trim();
      const gid = (opts?.overrideConfig?.gistId ?? configRef.current.gistId).trim();

      if (!tk || !gid) {
        const msg = '尚未连接 GitHub Gist 云端同步，请先配置 Token。';
        if (!opts?.silent) setSyncState({ status: 'error', message: msg });
        return { ok: false, message: msg };
      }

      if (busyRef.current) {
        if (direction === 'push' && opts?.silent) {
          pendingAutoPushRef.current = true;
        }
        return { ok: false, message: '同步任务正在进行中，请稍候…' };
      }
      busyRef.current = true;
      const syncStart = performance.now();
      setSyncState({
        status: 'syncing',
        message:
          direction === 'push'
            ? '正在推送本地状态到私有 Gist…'
            : direction === 'pull'
            ? '正在从私有 Gist 拉取云端状态…'
            : '正在智能双向同步（拉取并合并）…',
      });

      try {
        let htmlUrl = configRef.current.htmlUrl;
        let msg = '';

        if (direction === 'push') {
          const res = await pushPrefsToGist(tk, gid, prefsRef.current);
          htmlUrl = res.htmlUrl || htmlUrl;
          msg = '已将当前全部本地状态推送至云端私有 Gist。';
        } else if (direction === 'pull') {
          const remote = await pullPrefsFromGist(tk, gid);
          htmlUrl = remote.htmlUrl || htmlUrl;
          applyExternalPrefs(remote.data, 'replace', 'cloud_sync');
          msg = '已从云端拉取最新快照并覆盖本地状态。';
        } else {
          const remote = await pullPrefsFromGist(tk, gid);
          htmlUrl = remote.htmlUrl || htmlUrl;
          const merged = mergePreferences(prefsRef.current, remote.data);
          const localChanged = !arePrefsContentEqual(prefsRef.current, merged);
          const remoteNeedsUpdate = !arePrefsContentEqual(remote.data, merged);

          if (localChanged) {
            applyExternalPrefs(merged, 'replace', 'cloud_sync');
          }
          if (remoteNeedsUpdate) {
            await pushPrefsToGist(tk, gid, merged);
          }

          if (localChanged && remoteNeedsUpdate) {
            msg = '已完成双向智能合并，本地与云端均已更新至最新。';
          } else if (localChanged) {
            msg = '已将云端最新状态同步至本地。';
          } else if (remoteNeedsUpdate) {
            msg = '已将本地新增状态同步至云端。';
          } else {
            msg = '本地与云端状态已完全一致。';
          }
        }

        const syncedAt = formatNowTime();
        saveConfig((prev) => ({
          ...prev,
          htmlUrl,
          lastSyncedAt: syncedAt,
          lastDirection: direction,
        }));
        setSyncState({ status: 'synced', message: msg });
        logApiFetch({
          level: 'success',
          source: 'GitHub Gist 私有云同步接口',
          action: `GIST_SYNC_${direction.toUpperCase()}`,
          title: `GitHub Gist 云同步完成（${direction === 'push' ? '推送' : direction === 'pull' ? '拉取' : '双向合并'}）`,
          summary: msg,
          endpoint: `https://api.github.com/gists/${gid.slice(0, 8)}***`,
          httpStatus: 200,
          durationMs: Math.round(performance.now() - syncStart),
          details: { direction, silent: Boolean(opts?.silent) },
        });
        return { ok: true, message: msg, gistId: gid };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '云端同步失败，请稍后重试。';
        setSyncState({ status: 'error', message: errMsg });
        logApiFetch({
          level: 'error',
          source: 'GitHub Gist 私有云同步接口',
          action: `GIST_SYNC_${direction.toUpperCase()}_FAILED`,
          title: `GitHub Gist 云同步失败（${direction}）`,
          summary: errMsg,
          endpoint: `https://api.github.com/gists/${gid.slice(0, 8)}***`,
          durationMs: Math.round(performance.now() - syncStart),
          details: { direction, silent: Boolean(opts?.silent) },
        });
        return { ok: false, message: errMsg };
      } finally {
        busyRef.current = false;
        if (
          pendingAutoPushRef.current &&
          configRef.current.token &&
          configRef.current.gistId &&
          configRef.current.autoSync
        ) {
          pendingAutoPushRef.current = false;
          window.setTimeout(() => {
            void syncNowRef.current?.('push', { silent: true });
          }, 600);
        }
      }
    },
    [applyExternalPrefs, saveConfig]
  );
  syncNowRef.current = syncNow;

  const connectAndSync = useCallback(
    async (params: {
      token: string;
      gistId?: string;
      initialMode?: CloudSyncDirection;
    }): Promise<CloudSyncActionResult> => {
      const token = params.token.trim();
      const inputGistId = (params.gistId || '').trim();
      const initialMode = params.initialMode || 'merge';

      if (!token) {
        const msg = '请先填写具有 gist 权限的 GitHub Personal Access Token。';
        setSyncState({ status: 'error', message: msg });
        return { ok: false, message: msg };
      }
      if (busyRef.current) {
        return { ok: false, message: '同步任务正在进行中，请稍候…' };
      }

      busyRef.current = true;
      setSyncState({ status: 'syncing', message: '正在验证 GitHub 身份并检测云端备份…' });

      try {
        const { login } = await verifyGithubToken(token);
        let resolvedGistId = inputGistId;
        let resolvedHtmlUrl = '';
        let createdNew = false;

        if (!resolvedGistId) {
          const existing = await findExistingSyncGist(token);
          if (existing) {
            resolvedGistId = existing.gistId;
            resolvedHtmlUrl = existing.htmlUrl;
          } else {
            const created = await createPrivateSyncGist(token, prefsRef.current);
            resolvedGistId = created.gistId;
            resolvedHtmlUrl = created.htmlUrl;
            createdNew = true;
          }
        } else {
          // Verify specified Gist exists; if it doesn't contain our file yet, initialize it on push/merge
          try {
            const probe = await pullPrefsFromGist(token, resolvedGistId);
            resolvedHtmlUrl = probe.htmlUrl;
          } catch (probeErr) {
            const msg = probeErr instanceof Error ? probeErr.message : '';
            if (msg.includes('尚未包含')) {
              const pushed = await pushPrefsToGist(token, resolvedGistId, prefsRef.current);
              resolvedHtmlUrl = pushed.htmlUrl;
              createdNew = true;
            } else {
              throw probeErr;
            }
          }
        }

        const syncedAt = formatNowTime();
        let finalMessage = '';

        if (createdNew) {
          finalMessage = `连接成功（@${login}）！已自动创建私有 Gist 并上传当前本地状态。`;
          saveConfig((prev) => ({
            ...prev,
            token,
            gistId: resolvedGistId,
            ownerLogin: login,
            htmlUrl: resolvedHtmlUrl,
            lastSyncedAt: syncedAt,
            lastDirection: 'push',
          }));
          setSyncState({ status: 'synced', message: finalMessage });
          return { ok: true, message: finalMessage, gistId: resolvedGistId };
        }

        // Existing Gist found -> execute initial sync according to chosen mode
        if (initialMode === 'push') {
          const pushed = await pushPrefsToGist(token, resolvedGistId, prefsRef.current);
          resolvedHtmlUrl = pushed.htmlUrl || resolvedHtmlUrl;
          finalMessage = `连接成功（@${login}）！已绑定现有私有 Gist 并推送本地状态覆盖云端。`;
        } else if (initialMode === 'pull') {
          const remote = await pullPrefsFromGist(token, resolvedGistId);
          resolvedHtmlUrl = remote.htmlUrl || resolvedHtmlUrl;
          applyExternalPrefs(remote.data, 'replace', 'cloud_sync');
          finalMessage = `连接成功（@${login}）！已自动发现并拉取云端备份覆盖本地。`;
        } else {
          const remote = await pullPrefsFromGist(token, resolvedGistId);
          resolvedHtmlUrl = remote.htmlUrl || resolvedHtmlUrl;
          const merged = mergePreferences(prefsRef.current, remote.data);
          if (!arePrefsContentEqual(prefsRef.current, merged)) {
            applyExternalPrefs(merged, 'replace', 'cloud_sync');
          }
          if (!arePrefsContentEqual(remote.data, merged)) {
            await pushPrefsToGist(token, resolvedGistId, merged);
          }
          finalMessage = `连接成功（@${login}）！已自动发现云端备份并完成双向智能合并。`;
        }

        saveConfig((prev) => ({
          ...prev,
          token,
          gistId: resolvedGistId,
          ownerLogin: login,
          htmlUrl: resolvedHtmlUrl,
          lastSyncedAt: syncedAt,
          lastDirection: initialMode,
        }));
        setSyncState({ status: 'synced', message: finalMessage });
        return { ok: true, message: finalMessage, gistId: resolvedGistId };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '连接 GitHub Gist 失败。';
        setSyncState({ status: 'error', message: errMsg });
        return { ok: false, message: errMsg };
      } finally {
        busyRef.current = false;
        if (
          pendingAutoPushRef.current &&
          configRef.current.token &&
          configRef.current.gistId &&
          configRef.current.autoSync
        ) {
          pendingAutoPushRef.current = false;
          window.setTimeout(() => {
            void syncNow('push', { silent: true });
          }, 600);
        }
      }
    },
    [applyExternalPrefs, saveConfig, syncNow]
  );

  const setAutoSync = useCallback(
    (enabled: boolean) => {
      saveConfig((prev) => ({ ...prev, autoSync: enabled }));
    },
    [saveConfig]
  );

  const disconnect = useCallback(() => {
    const empty: GistSyncConfig = { ...DEFAULT_SYNC_CONFIG };
    setConfig(empty);
    writeSyncConfig(empty);
    setSyncState({ status: 'idle', message: '已断开本地云端同步连接（云端 Gist 文件未被删除）。' });
  }, []);

  // 1. Silent initial cloud merge when app opens (if connected + autoSync enabled)
  useEffect(() => {
    if (initialSyncedRef.current) return;
    if (!config.token || !config.gistId || !config.autoSync) return;
    initialSyncedRef.current = true;
    void syncNow('merge', { silent: true });
  }, [config.token, config.gistId, config.autoSync, syncNow]);

  // 2. Debounced automatic push whenever local user state mutates (2.5s debounce)
  useEffect(() => {
    if (localMutationVersion === 0) return;
    if (!config.token || !config.gistId || !config.autoSync) return;

    const timer = window.setTimeout(() => {
      void syncNow('push', { silent: true });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [localMutationVersion, config.token, config.gistId, config.autoSync, syncNow]);

  return {
    config,
    isConnected,
    syncState,
    connectAndSync,
    syncNow,
    setAutoSync,
    disconnect,
  };
}
