import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  GitMerge,
  KeyRound,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import {
  CloudSyncActionResult,
  CloudSyncDirection,
  CloudSyncStatus,
  downloadBackupFile,
  GIST_SYNC_FILENAME,
  GistSyncConfig,
  GITHUB_CREATE_TOKEN_URL,
  serializeBackupJson,
} from '../utils/cloudSync';
import {
  ImportMode,
  parseBackupText,
  summarizePrefs,
  UserPreferencesState,
} from '../utils/userPreferences';

interface BackupSyncModalProps {
  open: boolean;
  onClose: () => void;
  prefs: UserPreferencesState;
  onApplyImport: (incoming: UserPreferencesState, mode: ImportMode) => void;
  onResetPrefs: () => void;
  cloudConfig: GistSyncConfig;
  isCloudConnected: boolean;
  cloudSyncState: {
    status: CloudSyncStatus;
    message: string | null;
  };
  onConnectCloud: (params: {
    token: string;
    gistId?: string;
    initialMode?: CloudSyncDirection;
  }) => Promise<CloudSyncActionResult>;
  onSyncCloudNow: (direction: CloudSyncDirection) => Promise<CloudSyncActionResult>;
  onToggleAutoSync: (enabled: boolean) => void;
  onDisconnectCloud: () => void;
}

type ModalTab = 'cloud' | 'local';

export const BackupSyncModal: React.FC<BackupSyncModalProps> = ({
  open,
  onClose,
  prefs,
  onApplyImport,
  onResetPrefs,
  cloudConfig,
  isCloudConnected,
  cloudSyncState,
  onConnectCloud,
  onSyncCloudNow,
  onToggleAutoSync,
  onDisconnectCloud,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('cloud');

  // Cloud setup form state
  const [tokenInput, setTokenInput] = useState('');
  const [gistIdInput, setGistIdInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [initialCloudMode, setInitialCloudMode] = useState<CloudSyncDirection>('merge');
  const [copiedGistId, setCopiedGistId] = useState(false);

  // Local backup / import state
  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [pasteText, setPasteText] = useState('');
  const [parsedPreview, setParsedPreview] = useState<{
    data: UserPreferencesState;
    sourceLabel: string;
    exportedAt?: string;
  } | null>(null);
  const [localFeedback, setLocalFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentSummary = useMemo(() => summarizePrefs(prefs), [prefs]);
  const previewSummary = useMemo(
    () => (parsedPreview ? summarizePrefs(parsedPreview.data) : null),
    [parsedPreview]
  );

  if (!open) return null;

  const isSyncing = cloudSyncState.status === 'syncing';

  const handleExportFile = () => {
    const filename = downloadBackupFile(prefs);
    setLocalFeedback({
      type: 'success',
      text: `已导出本地备份文件：${filename}`,
    });
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(serializeBackupJson(prefs));
      setCopiedBackup(true);
      setLocalFeedback({
        type: 'success',
        text: '已复制完整备份 JSON 到剪贴板，可在其他设备直接粘贴导入。',
      });
      window.setTimeout(() => setCopiedBackup(false), 2200);
    } catch {
      setLocalFeedback({
        type: 'error',
        text: '浏览器拒绝了剪贴板写入权限，请使用「导出 JSON 文件」。',
      });
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = parseBackupText(text);
      if (!res.ok) {
        setParsedPreview(null);
        setLocalFeedback({ type: 'error', text: res.error });
      } else {
        setParsedPreview({
          data: res.data,
          sourceLabel: `文件：${file.name}`,
          exportedAt: res.exportedAt,
        });
        setPasteText('');
        setLocalFeedback(null);
      }
    };
    reader.onerror = () => {
      setLocalFeedback({ type: 'error', text: '读取所选文件失败，请重试。' });
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleParsePaste = () => {
    const res = parseBackupText(pasteText);
    if (!res.ok) {
      setParsedPreview(null);
      setLocalFeedback({ type: 'error', text: res.error });
    } else {
      setParsedPreview({
        data: res.data,
        sourceLabel: '剪贴板粘贴文本',
        exportedAt: res.exportedAt,
      });
      setLocalFeedback(null);
    }
  };

  const handleConfirmImport = () => {
    if (!parsedPreview) return;
    onApplyImport(parsedPreview.data, importMode);
    setLocalFeedback({
      type: 'success',
      text:
        importMode === 'merge'
          ? '已完成智能合并导入！你的置顶、关注、方案与界面偏好已即时生效。'
          : '已用备份快照完全覆盖本地状态并即时生效。',
    });
    setParsedPreview(null);
    setPasteText('');
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onConnectCloud({
      token: tokenInput,
      gistId: gistIdInput,
      initialMode: initialCloudMode,
    });
    if (res.ok) {
      setTokenInput('');
      setGistIdInput('');
    }
  };

  const handleCopyGistId = async () => {
    if (!cloudConfig.gistId) return;
    try {
      await navigator.clipboard.writeText(cloudConfig.gistId);
      setCopiedGistId(true);
      window.setTimeout(() => setCopiedGistId(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#0c1322] border border-slate-700 shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center">
              <Cloud className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">数据备份与云端同步</h3>
              <p className="text-[11px] text-slate-400">
                支持本地 JSON 导入/导出备份与 GitHub Gist 私有云跨设备自动同步
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current Local State Summary Strip */}
        <div className="px-5 py-3 bg-slate-950/70 border-b border-slate-800/80">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-bold text-slate-400">当前本机已持久化状态概览</span>
            <span className="text-[11px] text-slate-500">
              含视图筛选、盘口模式、战术阵型与月刊期数
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-9 gap-1.5 text-center">
            {[
              { label: '置顶比赛', value: currentSummary.pinnedMatches, cls: 'text-amber-300' },
              { label: '关注主队', value: currentSummary.favoriteClubs, cls: 'text-rose-300' },
              { label: '收藏球星', value: currentSummary.favoriteCards, cls: 'text-fuchsia-300' },
              { label: '模拟方案', value: currentSummary.savedSlips, cls: 'text-emerald-300' },
              { label: '选号草稿', value: currentSummary.simDrafts, cls: 'text-sky-300' },
              { label: '复盘笔记', value: currentSummary.reviewNotesCount, cls: 'text-amber-300' },
              { label: '避坑经验', value: currentSummary.customRulesCount, cls: 'text-emerald-400' },
              { label: '隐藏场次', value: currentSummary.hiddenMatches, cls: 'text-slate-200' },
              { label: 'PK对比', value: currentSummary.comparedCards, cls: 'text-purple-300' },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg bg-slate-900 border border-slate-800 py-1.5 px-1"
              >
                <div className={`font-fut text-sm font-bold leading-tight ${item.cls}`}>
                  {item.value}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 truncate">{item.label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="px-5 pt-3.5 flex items-center gap-2 border-b border-slate-800/70">
          <button
            type="button"
            onClick={() => setActiveTab('cloud')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'cloud'
                ? 'border-sky-400 text-sky-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            GitHub Gist 私有云同步
            {isCloudConnected && (
              <span className="ml-1 w-2 h-2 rounded-full bg-emerald-400 inline-block" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('local')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'local'
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            本地 JSON 导入 / 导出备份
          </button>
        </div>

        {/* Body */}
        <div className="p-5 max-h-[68vh] overflow-y-auto space-y-4">
          {activeTab === 'cloud' ? (
            <div className="space-y-4">
              {/* Security & Zero-backend note */}
              <div className="rounded-xl bg-sky-950/35 border border-sky-400/30 p-3 flex items-start gap-2.5 text-xs text-slate-300">
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <div className="space-y-1 leading-relaxed">
                  <p>
                    数据保存在你本人账号下的 <strong className="text-sky-300">私有（Secret）Gist</strong>{' '}
                    文件（<code className="text-amber-300">{GIST_SYNC_FILENAME}</code>），无需任何第三方后端，兼容 GitHub Pages / Vercel / 本地环境。
                  </p>
                  <p className="text-[11px] text-slate-400">
                    安全说明：GitHub Token 仅存于本机浏览器，<strong>绝不会</strong>写入备份文件或上传到云端；换设备时只需填入同一 Token 即可自动发现云端备份。
                  </p>
                </div>
              </div>

              {/* Cloud Sync Feedback Banner */}
              {cloudSyncState.message && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2 border ${
                    cloudSyncState.status === 'error'
                      ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                      : cloudSyncState.status === 'syncing'
                      ? 'bg-sky-950/40 border-sky-400/40 text-sky-300'
                      : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  {cloudSyncState.status === 'syncing' ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : cloudSyncState.status === 'error' ? (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{cloudSyncState.message}</span>
                </div>
              )}

              {!isCloudConnected ? (
                <form onSubmit={handleConnectSubmit} className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                      GitHub Personal Access Token（仅需勾选 gist 权限）
                    </label>
                    <a
                      href={GITHUB_CREATE_TOKEN_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-400 hover:underline"
                    >
                      去 GitHub 一键生成 Token
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <div className="relative">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder="粘贴 ghp_... 或 github_pat_... Token"
                      autoComplete="off"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                      title={showToken ? '隐藏 Token' : '显示 Token'}
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300">
                      指定 Gist ID <span className="text-slate-500 font-normal">（可选，留空将自动检测已有同步 Gist 或自动新建私有 Gist）</span>
                    </label>
                    <input
                      type="text"
                      value={gistIdInput}
                      onChange={(e) => setGistIdInput(e.target.value)}
                      placeholder="留空自动发现 / 新建；也可填入已有 Gist ID"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400 font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-300">检测到已有云端备份时的首次同步策略</div>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'merge' as CloudSyncDirection, label: '智能合并（推荐）', desc: '保留两边置顶与方案' },
                        { id: 'pull' as CloudSyncDirection, label: '云端覆盖本地', desc: '以云端备份为准' },
                        { id: 'push' as CloudSyncDirection, label: '本地覆盖云端', desc: '以当前设备为准' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setInitialCloudMode(opt.id)}
                          className={`rounded-xl p-2.5 text-left border transition-all cursor-pointer ${
                            initialCloudMode === opt.id
                              ? 'bg-sky-500/15 border-sky-400 text-sky-300'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="text-xs font-bold">{opt.label}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{opt.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSyncing || !tokenInput.trim()}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-extrabold transition-colors cursor-pointer"
                  >
                    {isSyncing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Cloud className="w-4 h-4" />
                    )}
                    验证 Token 并开启私有云同步
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  {/* Connected Account & Gist Info Card */}
                  <div className="rounded-xl bg-slate-900 border border-emerald-500/35 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-[11px] font-extrabold text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          已连接云端
                        </span>
                        <span className="text-xs font-bold text-white">
                          @{cloudConfig.ownerLogin || 'GitHub'}
                        </span>
                      </div>
                      {cloudConfig.lastSyncedAt && (
                        <span className="text-[11px] text-slate-400">
                          最近同步：{cloudConfig.lastSyncedAt}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-slate-400 shrink-0">私有 Gist ID:</span>
                        <code className="text-amber-300 font-mono truncate">
                          {cloudConfig.gistId}
                        </code>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={handleCopyGistId}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 cursor-pointer"
                        >
                          {copiedGistId ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              已复制
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              复制 ID
                            </>
                          )}
                        </button>
                        {cloudConfig.htmlUrl && (
                          <a
                            href={cloudConfig.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-sky-400"
                          >
                            查看 Gist
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Auto Sync Toggle */}
                    <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer select-none">
                      <div>
                        <div className="text-xs font-bold text-slate-200">开启自动云端同步</div>
                        <div className="text-[11px] text-slate-400">
                          打开网页时自动拉取合并；置顶、收藏、选号、隐藏场次等修改 2.5 秒后自动静默上传
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={cloudConfig.autoSync}
                        onClick={() => onToggleAutoSync(!cloudConfig.autoSync)}
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                          cloudConfig.autoSync ? 'bg-emerald-500' : 'bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform ${
                            cloudConfig.autoSync ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </label>
                  </div>

                  {/* Manual Sync Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => void onSyncCloudNow('merge')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-xs font-extrabold transition-colors cursor-pointer"
                    >
                      {isSyncing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <GitMerge className="w-3.5 h-3.5" />
                      )}
                      智能双向合并
                    </button>
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => void onSyncCloudNow('push')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                    >
                      <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                      推送覆盖云端
                    </button>
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => void onSyncCloudNow('pull')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                    >
                      <CloudDownload className="w-3.5 h-3.5 text-emerald-400" />
                      拉取覆盖本地
                    </button>
                  </div>

                  {/* Disconnect */}
                  <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      断开仅清除本机保存的 Token，云端 Gist 数据会被安全保留。
                    </span>
                    <button
                      type="button"
                      onClick={onDisconnectCloud}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-950/70 border border-rose-500/40 text-xs font-bold text-rose-300 cursor-pointer shrink-0"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      断开云端连接
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {localFeedback && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2 border ${
                    localFeedback.type === 'error'
                      ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                      : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  {localFeedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{localFeedback.text}</span>
                </div>
              )}

              {/* Export Section */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
                <div>
                  <h4 className="text-xs font-extrabold text-white">导出本地备份快照</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    完整打包当前所有置顶比赛、关注主队、收藏球星卡、已保存模拟方案、选号草稿、隐藏场次、PK 对比与界面偏好（不含云同步 Token）。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleExportFile}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出 JSON 备份文件
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                  >
                    {copiedBackup ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        已复制 JSON
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-sky-400" />
                        复制备份文本
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Import Section */}
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold text-white">导入备份恢复</h4>
                  <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setImportMode('merge')}
                      className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                        importMode === 'merge'
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      智能合并（推荐）
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                        importMode === 'replace'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      完全覆盖
                    </button>
                  </div>
                </div>

                {/* File upload trigger */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-dashed border-slate-600 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-amber-400" />
                    选择本地 .json 备份文件
                  </button>
                  <span className="text-[11px] text-slate-500">
                    或在下方直接粘贴备份 JSON 文本
                  </span>
                </div>

                {/* Paste textarea */}
                <div className="space-y-2">
                  <textarea
                    rows={3}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder='在此粘贴导出的 JSON 备份内容，然后点击「解析预览」...'
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 p-2.5 text-[11px] font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  {pasteText.trim() && (
                    <button
                      type="button"
                      onClick={handleParsePaste}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-amber-300 cursor-pointer"
                    >
                      <FileJson className="w-3.5 h-3.5" />
                      解析预览粘贴内容
                    </button>
                  )}
                </div>

                {/* Parsed Backup Preview & Confirm */}
                {parsedPreview && previewSummary && (
                  <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/40 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-extrabold text-emerald-300">
                        解析成功 · {parsedPreview.sourceLabel}
                      </span>
                      {parsedPreview.exportedAt && (
                        <span className="text-[11px] text-slate-400">
                          导出时间：{new Date(parsedPreview.exportedAt).toLocaleString('zh-CN', { hour12: false })}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px] text-slate-300">
                      <span>置顶比赛 <strong>{previewSummary.pinnedMatches}</strong></span>
                      <span>· 关注主队 <strong>{previewSummary.favoriteClubs}</strong></span>
                      <span>· 收藏球星 <strong>{previewSummary.favoriteCards}</strong></span>
                      <span>· 模拟方案 <strong>{previewSummary.savedSlips}</strong></span>
                      <span>· 选号草稿 <strong>{previewSummary.simDrafts}</strong></span>
                      <span>· 隐藏场次 <strong>{previewSummary.hiddenMatches}</strong></span>
                      <span>· PK对比 <strong>{previewSummary.comparedCards}</strong></span>
                      <span>· 复盘笔记 <strong>{previewSummary.reviewNotesCount}</strong></span>
                      <span>· 避坑经验 <strong>{previewSummary.customRulesCount}</strong></span>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleConfirmImport}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        确认{importMode === 'merge' ? '智能合并' : '覆盖'}导入
                      </button>
                      <button
                        type="button"
                        onClick={() => setParsedPreview(null)}
                        className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-300 hover:text-white cursor-pointer"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Reset local preferences */}
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500">
                  需要恢复默认筛选并清空本机置顶/隐藏/草稿？
                </span>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400 font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重置本机偏好
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-rose-400 font-bold">确认清空本机所有偏好？</span>
                    <button
                      type="button"
                      onClick={() => {
                        onResetPrefs();
                        setConfirmReset(false);
                        setLocalFeedback({
                          type: 'success',
                          text: '已重置本机偏好设置（保留当前浅/深色主题）。',
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                    >
                      确认重置
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-bold cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
