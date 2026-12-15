import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  BookOpenCheck,
  BrainCircuit,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Filter,
  Flame,
  Layers,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingDown,
  X,
} from 'lucide-react';
import {
  AiReviewLedgerDataset,
  ClubSummary,
  CustomExperienceRule,
  DiscrepancyLevel,
  LeagueId,
  MatchItem,
  MatchReviewRecord,
  UserMatchReviewNote,
} from '../types/football';
import { downloadAiReviewArchive } from '../utils/aiReviewEngine';
import { resolveMatchCorrectionReason } from '../utils/correctionReason';
import { formatLeadBeforeKickoff, formatTimestampBj } from '../utils/predictionTime';
import {
  ReviewCenterPrefs,
  ReviewDiscrepancyFilter,
  ReviewSnapshotScope,
  ReviewSubTab,
} from '../utils/userPreferences';

interface AiReviewCenterViewProps {
  ledger: AiReviewLedgerDataset;
  matches: MatchItem[];
  clubs: ClubSummary[];
  reviewPrefs: ReviewCenterPrefs;
  userNotes: Record<string, UserMatchReviewNote>;
  customRules: CustomExperienceRule[];
  onUpdatePrefs: (patch: Partial<ReviewCenterPrefs>) => void;
  onSaveNote: (note: UserMatchReviewNote) => void;
  onDeleteNote: (matchId: string) => void;
  onAddCustomRule: (rule: CustomExperienceRule) => void;
  onToggleCustomRule: (ruleId: string) => void;
  onDeleteCustomRule: (ruleId: string) => void;
  onSelectMatch: (match: MatchItem) => void;
  onJumpToClub: (clubId: string) => void;
}

const LEAGUE_OPTIONS: { id: 'all' | LeagueId; name: string }[] = [
  { id: 'all', name: '全部五大联赛' },
  { id: 'eng.1', name: '英超' },
  { id: 'esp.1', name: '西甲' },
  { id: 'ita.1', name: '意甲' },
  { id: 'ger.1', name: '德甲' },
  { id: 'fra.1', name: '法甲' },
];

const DISCREPANCY_BADGE: Record<
  DiscrepancyLevel,
  { label: string; cls: string }
> = {
  exact: {
    label: '完全吻合',
    cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
  },
  minor: {
    label: '局部出入(进球/价值)',
    cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  },
  major: {
    label: '方向失误',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-400/40',
  },
  upset: {
    label: '重大冷门 / 稳胆翻车',
    cls: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/40',
  },
};

export const AiReviewCenterView: React.FC<AiReviewCenterViewProps> = ({
  ledger,
  matches,
  clubs,
  reviewPrefs,
  userNotes,
  customRules,
  onUpdatePrefs,
  onSaveNote,
  onDeleteNote,
  onAddCustomRule,
  onToggleCustomRule,
  onDeleteCustomRule,
  onSelectMatch,
  onJumpToClub,
}) => {
  const { subTab, leagueFilter, discrepancyFilter, causeFilter } = reviewPrefs;
  const snapshotScope: ReviewSnapshotScope = reviewPrefs.snapshotScope || 'all';

  const [clubSearch, setClubSearch] = useState('');
  const [clubLeagueFilter, setClubLeagueFilter] = useState<'all' | LeagueId>('all');
  const [editingMatch, setEditingMatch] = useState<MatchReviewRecord | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [lessonDraft, setLessonDraft] = useState('');
  const [promoteToRule, setPromoteToRule] = useState(true);
  const [ruleScopeClubId, setRuleScopeClubId] = useState<string>('');

  // Custom rule creation form inside Experience tab
  const [newRuleScopeType, setNewRuleScopeType] = useState<'global' | 'league' | 'club'>('club');
  const [newRuleLeagueId, setNewRuleLeagueId] = useState<LeagueId>('eng.1');
  const [newRuleClubId, setNewRuleClubId] = useState<string>(clubs[0]?.id || 'eng.1_359');
  const [newRuleCause, setNewRuleCause] = useState('人工复盘避坑经验');
  const [newRuleText, setNewRuleText] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  // Separate authentic strictly-pre-kickoff frozen live stats from historical walk-forward backtests
  const frozenStats = useMemo(() => {
    const frozenReviews = ledger.reviews.filter((r) => r.snapshotSource !== 'walk_forward');
    const backtestCount = ledger.reviews.length - frozenReviews.length;
    if (ledger.frozenLiveValidation && ledger.frozenLiveValidation.totalMatches === frozenReviews.length) {
      return {
        ...ledger.frozenLiveValidation,
        backtestCount,
      };
    }
    const total = frozenReviews.length;
    const hitCount = frozenReviews.filter((r) => r.comparison.primaryHit).length;
    const missCount = total - hitCount;
    const singles = frozenReviews.filter((r) => !r.predicted.pickCode.includes('/'));
    const singleHits = singles.filter((r) => r.comparison.primaryHit).length;
    const ouHits = frozenReviews.filter((r) => r.comparison.ouHit).length;
    const top6Hits = frozenReviews.filter((r) => r.comparison.exactScoreRank !== null).length;
    const bankers = frozenReviews.filter((r) => r.predicted.isBanker);
    const bankerErr = bankers.filter((r) => !r.comparison.primaryHit).length;
    const brierSum = frozenReviews.reduce((s, r) => s + r.comparison.brierScore, 0);
    const dates = frozenReviews.map((r) => r.dateBj).sort();
    return {
      totalMatches: total,
      hitCount,
      missCount,
      hitRatePct: total > 0 ? Number(((hitCount / total) * 100).toFixed(2)) : 0,
      errorRatePct: total > 0 ? Number(((missCount / total) * 100).toFixed(2)) : 0,
      singlePickCount: singles.length,
      singlePrecisionPct: singles.length > 0 ? Number(((singleHits / singles.length) * 100).toFixed(2)) : 0,
      brierScore: total > 0 ? Number((brierSum / total).toFixed(4)) : 0,
      ouAccuracyPct: total > 0 ? Number(((ouHits / total) * 100).toFixed(2)) : 0,
      bankerCount: bankers.length,
      bankerErrorPct: bankers.length > 0 ? Number(((bankerErr / bankers.length) * 100).toFixed(2)) : 0,
      exactScoreTop6CoveragePct: total > 0 ? Number(((top6Hits / total) * 100).toFixed(1)) : 0,
      firstDateBj: dates[0] || null,
      lastDateBj: dates[dates.length - 1] || null,
      backtestCount,
    };
  }, [ledger.reviews, ledger.frozenLiveValidation]);

  const scopedDailySummaries = useMemo(() => {
    if (snapshotScope === 'frozen_only') {
      return ledger.dailySummaries.filter((d) => {
        if (typeof d.frozenCount === 'number') return d.frozenCount > 0;
        return ledger.reviews.some(
          (r) => r.dateBj === d.dateBj && r.snapshotSource !== 'walk_forward'
        );
      });
    }
    return ledger.dailySummaries;
  }, [ledger.dailySummaries, ledger.reviews, snapshotScope]);

  const latestDate = scopedDailySummaries[0]?.dateBj || ledger.dailySummaries[0]?.dateBj || '';
  const effectiveDate = useMemo(() => {
    if (reviewPrefs.selectedDate === 'all') return 'all';
    if (reviewPrefs.selectedDate === 'latest' || !reviewPrefs.selectedDate) return latestDate;
    const exists = scopedDailySummaries.some((d) => d.dateBj === reviewPrefs.selectedDate);
    return exists ? reviewPrefs.selectedDate : latestDate;
  }, [reviewPrefs.selectedDate, latestDate, scopedDailySummaries]);

  const activeDailySummary = useMemo(
    () =>
      effectiveDate !== 'all'
        ? scopedDailySummaries.find((d) => d.dateBj === effectiveDate) || null
        : null,
    [scopedDailySummaries, effectiveDate]
  );

  const filteredReviews = useMemo(() => {
    return ledger.reviews.filter((r) => {
      if (snapshotScope === 'frozen_only' && r.snapshotSource === 'walk_forward') return false;
      if (effectiveDate !== 'all' && r.dateBj !== effectiveDate) return false;
      if (leagueFilter !== 'all' && r.leagueId !== leagueFilter) return false;
      if (discrepancyFilter === 'discrepancy_only' && r.comparison.discrepancyLevel === 'exact') {
        return false;
      }
      if (discrepancyFilter === 'miss_only' && r.comparison.primaryHit) {
        return false;
      }
      if (
        (discrepancyFilter === 'exact' ||
          discrepancyFilter === 'minor' ||
          discrepancyFilter === 'major' ||
          discrepancyFilter === 'upset') &&
        r.comparison.discrepancyLevel !== discrepancyFilter
      ) {
        return false;
      }
      if (causeFilter !== 'all') {
        if (!r.errorCauses.some((c) => c.code === causeFilter)) return false;
      }
      return true;
    });
  }, [ledger.reviews, snapshotScope, effectiveDate, leagueFilter, discrepancyFilter, causeFilter]);

  const filteredClubProfiles = useMemo(() => {
    const q = clubSearch.trim().toLowerCase();
    return ledger.experienceStore.clubProfiles.filter((cp) => {
      if (clubLeagueFilter !== 'all' && cp.leagueId !== clubLeagueFilter) return false;
      if (q) {
        const hay = `${cp.clubNameZh} ${cp.leagueName} ${cp.tags.join(' ')} ${cp.topErrorCause}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ledger.experienceStore.clubProfiles, clubLeagueFilter, clubSearch]);

  const wf = ledger.walkForwardValidation;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3500);
  };

  const openNoteEditor = (rev: MatchReviewRecord) => {
    const existing = userNotes[rev.matchId];
    setEditingMatch(rev);
    setNoteDraft(existing?.note || rev.rootCauseSummary);
    setTagDraft(existing?.customCauseTag || rev.errorCauses[0]?.label || '临场偏差复盘');
    setLessonDraft(existing?.lessonForNextTime || rev.extractedLesson);
    setPromoteToRule(!rev.comparison.primaryHit);
    setRuleScopeClubId(rev.homeClubId);
  };

  const handleSaveNoteAndRule = () => {
    if (!editingMatch) return;
    const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
    onSaveNote({
      matchId: editingMatch.matchId,
      updatedAt: nowStr,
      customCauseTag: tagDraft.trim() || undefined,
      note: noteDraft.trim(),
      lessonForNextTime: lessonDraft.trim() || undefined,
    });

    if (promoteToRule && lessonDraft.trim()) {
      const isHome = ruleScopeClubId === editingMatch.homeClubId;
      const scopeName =
        ruleScopeClubId === 'league'
          ? editingMatch.leagueName
          : isHome
          ? editingMatch.homeNameZh
          : editingMatch.awayNameZh;
      onAddCustomRule({
        id: `rule_match_${editingMatch.matchId}_${Date.now()}`,
        createdAt: nowStr,
        scopeType: ruleScopeClubId === 'league' ? 'league' : 'club',
        scopeId: ruleScopeClubId === 'league' ? editingMatch.leagueId : ruleScopeClubId,
        scopeName,
        sourceMatchId: editingMatch.matchId,
        causeLabel: tagDraft.trim() || '赛后错因提炼',
        ruleText: lessonDraft.trim(),
        enabled: true,
      });
    }

    setEditingMatch(null);
    showToast('已保存赛后比对复盘记录，并同步写入本地经验库！');
  };

  const handleCreateCustomRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleText.trim()) return;
    const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
    let scopeId = 'all';
    let scopeName = '五大联赛全局';
    if (newRuleScopeType === 'league') {
      scopeId = newRuleLeagueId;
      scopeName = LEAGUE_OPTIONS.find((l) => l.id === newRuleLeagueId)?.name || newRuleLeagueId;
    } else if (newRuleScopeType === 'club') {
      scopeId = newRuleClubId;
      scopeName = clubs.find((c) => c.id === newRuleClubId)?.nameZh || newRuleClubId;
    }
    onAddCustomRule({
      id: `custom_rule_${Date.now()}`,
      createdAt: nowStr,
      scopeType: newRuleScopeType,
      scopeId,
      scopeName,
      causeLabel: newRuleCause.trim() || '人工经验法则',
      ruleText: newRuleText.trim(),
      enabled: true,
    });
    setNewRuleText('');
    showToast(`已新增【${scopeName}】专属分析经验，将在后续待赛分析中实时生效！`);
  };

  const handleExport = (onlyCurrentDate: boolean) => {
    const fname = downloadAiReviewArchive(
      ledger,
      userNotes,
      customRules,
      onlyCurrentDate && effectiveDate !== 'all' ? effectiveDate : 'all'
    );
    showToast(`已导出比对与经验归档文件：${fname}`);
  };

  return (
    <div className="space-y-5">
      {/* Top Toast Banner */}
      {toastMsg && (
        <div className="rounded-xl bg-emerald-950/70 border border-emerald-400/50 px-4 py-2.5 flex items-center justify-between text-xs text-emerald-200 shadow-lg">
          <span className="inline-flex items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {toastMsg}
          </span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hero KPI Dashboard: Closed-Loop Verification & Error-Rate Reduction */}
      <div className="rounded-2xl bg-gradient-to-br from-amber-500/12 via-slate-900/95 to-sky-500/10 border border-amber-400/35 p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-amber-400/20 border border-amber-400/40 text-amber-300 text-xs font-extrabold">
                <BrainCircuit className="w-3.5 h-3.5" />
                AI 赛后实况比对 · 错因归因 · 经验反哺闭环引擎
              </span>
              <span className="text-[11px] text-slate-400 font-mono">
                实盘赛前冻结 <strong className="text-emerald-300">{frozenStats.totalMatches}</strong> 场 · 历史无泄露回测{' '}
                <strong className="text-slate-200">{frozenStats.backtestCount}</strong> 场（共 {ledger.matchdaysReviewed} 比赛日）
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              系统严格遵循「开赛前时间门禁 (`ts &lt; kickoffUtc`)」：开赛前自动冻结实盘快照与盘口，开赛后永不覆写；历史无快照老比赛单独标注为无未来泄露滚动回测（仅用当月前底盘 OVR），与实盘战绩严格分账统计。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectiveDate !== 'all' && (
              <button
                type="button"
                onClick={() => handleExport(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                导出 {effectiveDate} 当日比对
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExport(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer shadow"
            >
              <Download className="w-3.5 h-3.5" />
              导出全量比对与经验账本
            </button>
          </div>
        </div>

        {/* 4 Closed-Loop Metric Cards (Real Frozen Live Stats Strictly Separated from Historical Backtest!) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-slate-950/85 border border-emerald-500/45 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-emerald-300 font-bold">
              <span>🔒 实盘赛前冻结战绩（真实口径）</span>
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            </div>
            {frozenStats.totalMatches > 0 ? (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="font-fut text-2xl font-bold text-emerald-400">
                    {frozenStats.hitRatePct}%
                  </span>
                  <span className="text-xs text-slate-300 font-mono">
                    命中 ({frozenStats.hitCount}/{frozenStats.totalMatches}场)
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-extrabold">
                    错误率 {frozenStats.errorRatePct}%
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  100% 赛前锁定 ({frozenStats.firstDateBj?.slice(5)}~{frozenStats.lastDateBj?.slice(5)}) · 单选命中{' '}
                  <strong className="text-white">{frozenStats.singlePrecisionPct}%</strong> · 大小球{' '}
                  <strong className="text-sky-300">{frozenStats.ouAccuracyPct}%</strong>
                </p>
              </>
            ) : (
              <p className="text-xs text-slate-400 pt-1">等待首批赛前冻结场次完场结算</p>
            )}
          </div>

          <div className="rounded-xl bg-slate-950/85 border border-amber-400/30 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>全季错误率对比（含 {frozenStats.backtestCount} 场历史回测）</span>
              <TrendingDown className="w-4 h-4 text-amber-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-amber-300">
                {wf.calibratedErrorRatePct}%
              </span>
              <span className="text-xs text-slate-400 line-through font-mono">
                基线 {wf.baselineErrorRatePct}%
              </span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                ↓ {wf.errorRateReductionPct}%
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              无未来 OVR 泄露回测 + 实盘汇总 · 纠偏 <strong className="text-white">{wf.fixedMatchesCount}</strong> 场原基线失误
            </p>
          </div>

          <div className="rounded-xl bg-slate-950/85 border border-sky-400/30 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>全季单选精度 / 大小2.5 / 波胆</span>
              <Target className="w-4 h-4 text-sky-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-sky-300">
                {wf.calibratedSinglePrecisionPct}%
              </span>
              <span className="text-xs text-slate-400">单选命中</span>
              <span className="text-xs text-emerald-400 font-bold">
                大小 {wf.calibratedOuAccuracyPct}%
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              稳胆错误率 <strong className="text-emerald-300">{wf.calibratedBankerErrorPct}%</strong> · Top6波胆{' '}
              <strong className="text-white">{wf.exactScoreTop6CoveragePct}%</strong> · Brier {wf.calibratedBrierScore}
            </p>
          </div>

          <div className="rounded-xl bg-slate-950/85 border border-fuchsia-400/30 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>待赛经验注入与人工沉淀</span>
              <Sparkles className="w-4 h-4 text-fuchsia-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-fut text-2xl font-bold text-white">
                {ledger.upcomingCalibratedCount} 场
              </span>
              <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[10px] font-extrabold">
                已纠偏 {ledger.upcomingModifiedPicksCount} 场
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              个人复盘笔记 <strong className="text-amber-300">{Object.keys(userNotes).length}</strong> 条 ·
              自定义经验 <strong className="text-emerald-300">{customRules.length}</strong> 条
            </p>
          </div>
        </div>
      </div>

      {/* Sub-Navigation Bar */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              {
                id: 'daily' as ReviewSubTab,
                label: `按日比对档案库 (${ledger.totalReviewed})`,
                icon: ClipboardCheck,
              },
              {
                id: 'causes' as ReviewSubTab,
                label: `AI 错因归因图谱 (${ledger.errorTaxonomy.length}类)`,
                icon: ShieldAlert,
              },
              {
                id: 'experience' as ReviewSubTab,
                label: `经验进化法则与降错趋势`,
                icon: BookOpenCheck,
              },
              {
                id: 'clubs' as ReviewSubTab,
                label: `96队 AI 避坑画像`,
                icon: Flame,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onUpdatePrefs({ subTab: tab.id })}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
                  active
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'bg-slate-950 text-slate-300 border border-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="text-[11px] text-slate-400 hidden xl:inline">
          每日定时同步与实时比分刷新完场后自动完成实况核对并入库保存
        </span>
      </div>

      {/* =====================================================================
       * SUB-TAB 1: DAILY MATCHDAY AI vs ACTUAL COMPARISON LEDGER
       * =================================================================== */}
      {subTab === 'daily' && (
        <div className="space-y-4">
          {/* Date Selector & Multi-Dimensional Discrepancy Filter Bar */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
            {/* Source Authenticity Scope Toggle (Real Frozen Pre-Kickoff vs All Including Backtest) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/70">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-400 font-bold mr-1">样本口径:</span>
                <button
                  type="button"
                  onClick={() => onUpdatePrefs({ snapshotScope: 'frozen_only', selectedDate: 'latest' })}
                  className={`px-3 py-1 rounded-lg font-extrabold border cursor-pointer transition-all ${
                    snapshotScope === 'frozen_only'
                      ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow'
                      : 'bg-slate-950 text-emerald-300 border-emerald-500/35 hover:border-emerald-400'
                  }`}
                >
                  🔒 仅看真实赛前实盘 ({frozenStats.totalMatches}场)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdatePrefs({ snapshotScope: 'all' })}
                  className={`px-3 py-1 rounded-lg font-bold border cursor-pointer transition-all ${
                    snapshotScope === 'all'
                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  全部场次 · 含历史回测 ({ledger.totalReviewed}场)
                </button>
              </div>
              <span className="text-[11px] text-slate-400">
                🔒 绿标 = 开赛前真实冻结快照 · ↺ 灰标 = 上线前历史比赛的无未来泄露滚动回测
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Quick Recent Matchday Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-400 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-amber-400" />
                  比赛日:
                </span>
                {scopedDailySummaries.slice(0, 7).map((ds) => {
                  const isSel = effectiveDate === ds.dateBj;
                  const isFrozenDay =
                    typeof ds.frozenCount === 'number'
                      ? ds.frozenCount > 0
                      : ledger.reviews.some(
                          (r) => r.dateBj === ds.dateBj && r.snapshotSource !== 'walk_forward'
                        );
                  return (
                    <button
                      key={ds.dateBj}
                      type="button"
                      onClick={() => onUpdatePrefs({ selectedDate: ds.dateBj })}
                      title={isFrozenDay ? '含真实赛前冻结实盘记录' : '历史无泄露回测记录'}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-all ${
                        isSel
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : isFrozenDay
                          ? 'bg-emerald-950/35 text-emerald-200 border-emerald-500/35 hover:border-emerald-400'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      {isFrozenDay ? '🔒 ' : ''}
                      {ds.dateBj.slice(5)} ({ds.hitCount}/{ds.totalMatches})
                    </button>
                  );
                })}
                <select
                  value={effectiveDate}
                  onChange={(e) => onUpdatePrefs({ selectedDate: e.target.value })}
                  className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs font-bold text-amber-300 cursor-pointer"
                >
                  <option value="all">
                    {snapshotScope === 'frozen_only'
                      ? `全部 ${scopedDailySummaries.length} 个实盘比赛日`
                      : `全部 ${ledger.matchdaysReviewed} 个比赛日总览`}
                  </option>
                  {scopedDailySummaries.map((ds) => (
                    <option key={ds.dateBj} value={ds.dateBj}>
                      {ds.dateBj} {(ds.frozenCount || 0) > 0 ? '[实盘]' : '[回测]'} (完场{ds.totalMatches} · 命中{ds.hitCount} · 失误{ds.missCount})
                    </option>
                  ))}
                </select>
              </div>

              {/* Filter Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                <select
                  value={leagueFilter}
                  onChange={(e) => onUpdatePrefs({ leagueFilter: e.target.value as any })}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  {LEAGUE_OPTIONS.map((lg) => (
                    <option key={lg.id} value={lg.id}>
                      {lg.name}
                    </option>
                  ))}
                </select>

                <select
                  value={discrepancyFilter}
                  onChange={(e) =>
                    onUpdatePrefs({
                      discrepancyFilter: e.target.value as ReviewDiscrepancyFilter,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  <option value="all">全部比对状态</option>
                  <option value="discrepancy_only">仅看有出入场次 (含局部/方向失误)</option>
                  <option value="miss_only">仅看胜平负预测失误场次</option>
                  <option value="upset">仅看稳胆翻车 / 重大冷门</option>
                  <option value="minor">仅看局部出入 (主推中但大小球偏差)</option>
                  <option value="exact">仅看完全吻合场次</option>
                </select>

                <select
                  value={causeFilter}
                  onChange={(e) => onUpdatePrefs({ causeFilter: e.target.value })}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 cursor-pointer max-w-[210px]"
                >
                  <option value="all">全部错因标签</option>
                  {ledger.errorTaxonomy.map((et) => (
                    <option key={et.code} value={et.code}>
                      {et.label} ({et.totalOccurrences})
                    </option>
                  ))}
                </select>

                {(leagueFilter !== 'all' ||
                  discrepancyFilter !== 'all' ||
                  causeFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePrefs({
                        leagueFilter: 'all',
                        discrepancyFilter: 'all',
                        causeFilter: 'all',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 text-xs font-bold cursor-pointer"
                  >
                    重置筛选
                  </button>
                )}
              </div>
            </div>

            {/* Selected Matchday Digest Banner */}
            {activeDailySummary && (
              <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-extrabold text-amber-300">
                      {activeDailySummary.dateBj} 当日实况比对总结
                    </span>
                    {(activeDailySummary.frozenCount || 0) > 0 ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[11px] font-extrabold">
                        🔒 实盘赛前冻结 ({activeDailySummary.frozenCount}/{activeDailySummary.totalMatches}场)
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold">
                        ↺ 历史无泄露回测（无赛前实盘快照）
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[11px] font-bold">
                      命中 {activeDailySummary.hitCount}/{activeDailySummary.totalMatches} (错误率{' '}
                      {activeDailySummary.errorRatePct}%)
                    </span>
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[11px] font-bold">
                      大小球命中 {activeDailySummary.ouHitRatePct}%
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] font-bold">
                      Top6波胆覆盖 {activeDailySummary.exactScoreTop6Pct}%
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">{activeDailySummary.dayTakeaway}</p>
                </div>

                {activeDailySummary.topErrorCauses.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <span className="text-[11px] text-slate-400">当日高频出入点:</span>
                    {activeDailySummary.topErrorCauses.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() =>
                          onUpdatePrefs({
                            causeFilter: causeFilter === c.code ? 'all' : c.code,
                          })
                        }
                        className="px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-300 text-[11px] font-bold cursor-pointer hover:border-rose-400"
                      >
                        {c.label} ×{c.count}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Per-Match 6-Dimension Comparison Cards */}
          <div className="space-y-3">
            {filteredReviews.length === 0 ? (
              <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-12 text-center text-sm text-slate-400">
                当前筛选条件下暂无匹配的赛事比对记录，可切换比赛日或放宽筛选条件。
              </div>
            ) : (
              filteredReviews.slice(0, 80).map((rev) => {
                const badge = DISCREPANCY_BADGE[rev.comparison.discrepancyLevel];
                const mObj = matchMap.get(rev.matchId);
                const uNote = userNotes[rev.matchId];

                return (
                  <div
                    key={rev.matchId}
                    className={`rounded-2xl bg-slate-900/90 border p-4 space-y-3 transition-colors ${
                      rev.comparison.discrepancyLevel === 'upset'
                        ? 'border-fuchsia-500/40'
                        : rev.comparison.discrepancyLevel === 'major'
                        ? 'border-rose-500/35'
                        : rev.comparison.discrepancyLevel === 'minor'
                        ? 'border-amber-400/30'
                        : 'border-slate-800'
                    }`}
                  >
                    {/* Header Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-slate-400">
                          {rev.dateBj} {rev.timeBj} · {rev.issueCode}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-bold text-amber-300">
                          {rev.leagueName} {rev.roundLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => mObj && onSelectMatch(mObj)}
                          className="text-sm font-extrabold text-white hover:text-amber-300 cursor-pointer"
                        >
                          {rev.homeNameZh}{' '}
                          <span className="font-fut text-base text-amber-300 mx-1">
                            {rev.actual.scoreText}
                          </span>{' '}
                          {rev.awayNameZh}
                        </button>
                        <span className="text-[11px] text-slate-400">
                          (半场 {rev.actual.htHomeScore}:{rev.actual.htAwayScore})
                        </span>
                        {rev.comparison.fixedBaselineError && (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-extrabold">
                            ★ 经验库成功规避原基线({rev.predicted.baselinePickLabel})失误
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-400">
                          AI契合度{' '}
                          <strong
                            className={`font-fut text-sm ${
                              rev.comparison.alignmentScore >= 70
                                ? 'text-emerald-400'
                                : rev.comparison.alignmentScore >= 45
                                ? 'text-amber-300'
                                : 'text-rose-400'
                            }`}
                          >
                            {rev.comparison.alignmentScore}
                          </strong>
                          /100
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-extrabold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    {/* 3-Column Comparison Grid: AI Pre-Match vs Actual Match Telemetry vs Discrepancy & Lesson */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
                      {/* Col 1: Pre-Match AI Analysis (Explicitly distinguishes Real Frozen Snapshot vs Backtest) */}
                      <div className="lg:col-span-4 rounded-xl bg-slate-950/85 border border-slate-800/90 p-3 space-y-1.5">
                        {(() => {
                          const isRealFrozen = rev.snapshotSource !== 'walk_forward';
                          const rawTs =
                            rev.predicted.predictedAt ||
                            (mObj?.prediction.predictedAt &&
                            Date.parse(mObj.prediction.predictedAt) < Date.parse(mObj.kickoffUtc)
                              ? mObj.prediction.predictedAt
                              : null);
                          const parsedTs = formatTimestampBj(rawTs);
                          const koMs = mObj ? Date.parse(mObj.kickoffUtc) : NaN;
                          const isStrictPre =
                            parsedTs && (!Number.isFinite(koMs) || parsedTs.epochMs < koMs);
                          const leadTxt =
                            isStrictPre && Number.isFinite(koMs)
                              ? formatLeadBeforeKickoff(parsedTs.epochMs, koMs)
                              : '';
                          return (
                            <>
                              <div className="text-[11px] font-extrabold flex items-center justify-between gap-1.5">
                                <span className={isRealFrozen ? 'text-emerald-300' : 'text-slate-300'}>
                                  {isRealFrozen
                                    ? '① AI 赛前实盘冻结快照'
                                    : '① 历史滚动回测推演（非实盘）'}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  {rev.predicted.isBanker && (
                                    <span className="px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 text-[10px]">
                                      稳胆
                                    </span>
                                  )}
                                  {isRealFrozen && isStrictPre ? (
                                    <span
                                      title={`真实赛前冻结时间：${parsedTs.fullBj}${leadTxt ? ` (${leadTxt})` : ''}`}
                                      className="px-1.5 py-0.2 rounded bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[10px] font-mono"
                                    >
                                      🔒 {parsedTs.shortBj}
                                      {leadTxt ? ` · ${leadTxt}` : ''}
                                    </span>
                                  ) : (
                                    <span
                                      title="该场开赛前尚未开启实盘冻结，当前数值为赛后按当月前底盘 OVR 滚动回测生成"
                                      className="px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 text-slate-400 text-[10px]"
                                    >
                                      ↺ 无赛前快照
                                    </span>
                                  )}
                                </div>
                              </div>
                            </>
                          );
                        })()}
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">胜平负主推:</span>
                          <strong className="text-white">
                            {rev.predicted.pickLabel}({rev.predicted.pickCode}) · 置信{' '}
                            {rev.predicted.confidence}%
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">三项胜率:</span>
                          <span className="font-mono text-slate-200">
                            主{rev.predicted.homeWinProb}% / 平{rev.predicted.drawProb}% / 客
                            {rev.predicted.awayWinProb}%
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">泊松预期进球:</span>
                          <span className="font-mono text-slate-200">
                            {rev.predicted.homeXg.toFixed(2)} : {rev.predicted.awayXg.toFixed(2)} (总{' '}
                            {rev.predicted.totalXg} 球)
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">大球 / BTTS / 首选波胆:</span>
                          <span className="font-mono text-slate-200">
                            大{rev.predicted.over25Prob}% · 双进{rev.predicted.bttsProb}% ·{' '}
                            {rev.predicted.topScore}
                          </span>
                        </div>
                        {rev.predicted.valuePick && (
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">指数价值博弈:</span>
                            <span className="text-sky-300 font-bold">
                              搏{rev.predicted.valueLabel} (+{rev.predicted.valueEdgePct}%)
                            </span>
                          </div>
                        )}
                        {(() => {
                          if (
                            !rev.predicted.baselinePickCode ||
                            rev.predicted.baselinePickCode === rev.predicted.pickCode
                          ) {
                            return null;
                          }
                          const reasonTxt =
                            rev.predicted.correctionReason ||
                            (mObj ? resolveMatchCorrectionReason(mObj) : null);
                          if (!reasonTxt) return null;
                          return (
                            <div className="pt-1.5 mt-1 border-t border-slate-800/80 text-[11px] leading-relaxed text-emerald-200/95">
                              <span className="font-bold text-emerald-300">
                                方向修正（{rev.predicted.baselinePickLabel}→{rev.predicted.pickLabel}）：
                              </span>
                              {reasonTxt}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Col 2: Actual Match Situation & Verification Matrix */}
                      <div className="lg:col-span-4 rounded-xl bg-slate-950/85 border border-slate-800/90 p-3 space-y-1.5">
                        <div className="text-[11px] font-extrabold text-sky-300 flex items-center justify-between">
                          <span>② 当天实际赛况与逐项核对</span>
                          <span className="font-mono text-slate-400">
                            盘口: {rev.predicted.asianLineZh}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">实际赛果核对:</span>
                          <span
                            className={`font-extrabold ${
                              rev.comparison.primaryHit ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {rev.actual.scoreText} ({rev.actual.resultLabel}) ·{' '}
                            {rev.comparison.primaryHit ? '✓ 主推命中' : '✗ 主推失误'} (给实果概率{' '}
                            {rev.comparison.assignedProbPct}%)
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">场面控球 / 射门(射正):</span>
                          <span className="font-mono text-slate-200">
                            {rev.actual.possession[0]}%:{rev.actual.possession[1]}% ·{' '}
                            {rev.actual.shots[0]}({rev.actual.shotsOnTarget[0]}):
                            {rev.actual.shots[1]}({rev.actual.shotsOnTarget[1]})
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">总进球 / 大小2.5核对:</span>
                          <span
                            className={`font-bold ${
                              rev.comparison.ouHit ? 'text-emerald-300' : 'text-amber-300'
                            }`}
                          >
                            共 {rev.actual.totalGoals} 球 (偏差{' '}
                            {rev.comparison.xgDiff >= 0
                              ? `+${rev.comparison.xgDiff}`
                              : rev.comparison.xgDiff}
                            ) · {rev.comparison.ouHit ? '✓ 大小吻合' : '✗ 大小相反'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">波胆 / 亚盘 / 红牌:</span>
                          <span className="text-slate-200">
                            {rev.comparison.exactScoreRank
                              ? `✓ Top${rev.comparison.exactScoreRank}波胆`
                              : '未进Top6波胆'}{' '}
                            ·{' '}
                            {rev.comparison.ahHit === null
                              ? '亚盘走水'
                              : rev.comparison.ahHit
                              ? '✓ 亚盘同向'
                              : '✗ 亚盘反向'}
                            {rev.actual.homeRedCards + rev.actual.awayRedCards > 0 && (
                              <strong className="ml-1 text-rose-400">
                                · 红牌 {rev.actual.homeRedCards}:{rev.actual.awayRedCards}
                              </strong>
                            )}
                          </span>
                        </div>
                      </div>

                      {/* Col 3: Error Root-Cause Summary & Extracted Experience */}
                      <div className="lg:col-span-4 rounded-xl bg-slate-950/85 border border-slate-800/90 p-3 flex flex-col justify-between gap-2">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-extrabold text-emerald-300">
                              ③ 错因归因与经验沉淀
                            </span>
                            {rev.errorCauses.map((c) => (
                              <span
                                key={c.code}
                                className="px-1.5 py-0.2 rounded bg-rose-500/15 border border-rose-400/30 text-rose-300 text-[10px] font-bold"
                              >
                                {c.label}
                              </span>
                            ))}
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">
                            {rev.rootCauseSummary}
                          </p>
                          <div className="rounded-lg bg-amber-400/10 border border-amber-400/25 px-2.5 py-1.5 text-[11px] text-amber-200">
                            <strong>经验反哺：</strong>
                            {rev.extractedLesson}
                          </div>
                          {uNote && (
                            <div className="rounded-lg bg-sky-500/10 border border-sky-400/30 px-2.5 py-1.5 text-[11px] text-sky-200">
                              <strong>人工复盘补充 ({uNote.updatedAt})：</strong>
                              {uNote.customCauseTag && (
                                <span className="mr-1 px-1 rounded bg-sky-500/20 font-bold">
                                  [{uNote.customCauseTag}]
                                </span>
                              )}
                              {uNote.note}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openNoteEditor(rev)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-amber-300 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            {uNote ? '编辑复盘笔记' : '人工复盘 / 存为经验'}
                          </button>
                          {mObj && (
                            <button
                              type="button"
                              onClick={() => onSelectMatch(mObj)}
                              className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-[11px] font-bold text-sky-300 cursor-pointer"
                            >
                              11v11详析 →
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
       * SUB-TAB 2: AI ERROR ROOT-CAUSE TAXONOMY & CASE DRILL-DOWN
       * =================================================================== */}
      {subTab === 'causes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {ledger.errorTaxonomy.map((item, idx) => (
            <div
              key={item.code}
              className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-extrabold">
                        TOP #{idx + 1} · {item.category}
                      </span>
                      <h4 className="text-sm font-extrabold text-white">{item.label}</h4>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-fut text-lg font-bold text-rose-400">
                      {item.primaryMissCount} 场失误
                    </div>
                    <div className="text-[10px] text-slate-400">
                      占失误总数 {item.shareOfMissesPct}% (共触发 {item.totalOccurrences} 次)
                    </div>
                  </div>
                </div>

                {/* Share Bar */}
                <div className="h-2 rounded-full bg-slate-950 overflow-hidden border border-slate-800">
                  <div
                    style={{ width: `${Math.min(100, item.shareOfMissesPct)}%` }}
                    className="h-full bg-gradient-to-r from-amber-400 to-rose-500 rounded-full"
                  />
                </div>

                {/* Countermeasure Rule */}
                <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/30 p-2.5 text-xs text-emerald-200">
                  <strong className="text-emerald-300">已上线反制经验：</strong>
                  {item.countermeasureRule}
                </div>

                {/* Typical Examples */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-400">近期典型出入案例：</div>
                  {item.recentExamples.slice(0, 3).map((ex) => {
                    const mObj = matchMap.get(ex.matchId);
                    return (
                      <div
                        key={ex.matchId}
                        onClick={() => mObj && onSelectMatch(mObj)}
                        className="rounded-lg bg-slate-950/85 border border-slate-800/90 hover:border-amber-400/40 p-2 text-[11px] cursor-pointer space-y-0.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">
                            [{ex.leagueName}] {ex.title}
                          </span>
                          <span className="text-rose-300 font-mono">
                            {ex.dateBj} · 原推:{ex.pickLabel}
                          </span>
                        </div>
                        <p className="text-slate-400 line-clamp-2">{ex.evidence}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/70 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePrefs({
                      subTab: 'daily',
                      selectedDate: 'all',
                      causeFilter: item.code,
                      discrepancyFilter: 'all',
                    })
                  }
                  className="text-xs font-bold text-amber-300 hover:underline cursor-pointer"
                >
                  在比对档案库中查看全部 {item.totalOccurrences} 场相关比赛 →
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* =====================================================================
       * SUB-TAB 3: EXPERIENCE KNOWLEDGE BASE, LEAGUE CALIBRATION & CUSTOM RULES
       * =================================================================== */}
      {subTab === 'experience' && (
        <div className="space-y-5">
          {/* Rolling Walk-Forward Error Rate Evolution Chart */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-white">
                <ArrowDownRight className="w-4 h-4 text-emerald-400" />
                分阶段滚动验证：静态基线错误率 vs 经验反哺校准后错误率走势
              </h3>
              <div className="flex items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-400">
                  <span className="w-3 h-2 rounded bg-slate-600 inline-block" />
                  静态基线错误率
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-bold">
                  <span className="w-3 h-2 rounded bg-emerald-400 inline-block" />
                  经验校准后错误率
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {wf.rollingTrend.map((pt) => {
                const improved = pt.calibratedErrorPct <= pt.baselineErrorPct;
                return (
                  <div
                    key={pt.periodLabel}
                    className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                      <span>{pt.periodLabel}</span>
                      <span>{pt.matches}场</span>
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">原基线</span>
                        <span className="font-mono text-slate-300">{pt.baselineErrorPct}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-900 overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, pt.baselineErrorPct * 1.6)}%` }}
                          className="h-full bg-slate-500"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-emerald-300 font-bold">经验校准</span>
                        <span
                          className={`font-mono font-bold ${
                            improved ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {pt.calibratedErrorPct}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-900 overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, pt.calibratedErrorPct * 1.6)}%` }}
                          className="h-full bg-emerald-400"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5-League Learned Calibration Parameters Table */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-amber-300">
              五大联赛专属经验校准参数表（已自动注入后续比赛泊松与防冷模型）
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-center min-w-[760px]">
                <thead>
                  <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                    <th className="py-2 text-left">联赛</th>
                    <th className="py-2">已复盘</th>
                    <th className="py-2">实际场均进球 vs 基线xG</th>
                    <th className="py-2">实际平局率</th>
                    <th className="py-2">进球校准倍率</th>
                    <th className="py-2">平局粘性倍率</th>
                    <th className="py-2">错误率变化</th>
                    <th className="py-2 text-left">提炼核心经验</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {ledger.experienceStore.leagueProfiles.map((lp) => (
                    <tr key={lp.leagueId} className="hover:bg-slate-800/40">
                      <td className="py-2.5 text-left font-extrabold text-white">{lp.leagueName}</td>
                      <td className="py-2.5 font-mono">{lp.matchesReviewed}场</td>
                      <td className="py-2.5 font-mono">
                        <strong className="text-amber-300">{lp.actualAvgGoals}</strong> /{' '}
                        <span className="text-slate-400">{lp.baselineAvgXg}</span>
                      </td>
                      <td className="py-2.5 font-mono text-sky-300">{lp.actualDrawPct}%</td>
                      <td className="py-2.5 font-mono font-bold text-white">
                        ×{lp.goalPaceMultiplier.toFixed(2)}
                      </td>
                      <td className="py-2.5 font-mono font-bold text-white">
                        ×{lp.drawScaleMultiplier.toFixed(2)}
                      </td>
                      <td className="py-2.5 font-mono">
                        <span className="text-slate-400">{lp.baselineErrorPct}%</span> →{' '}
                        <strong className="text-emerald-400">{lp.calibratedErrorPct}%</strong> (
                        <span className="text-emerald-300">
                          {lp.errorDeltaPct <= 0 ? lp.errorDeltaPct : `+${lp.errorDeltaPct}`}%
                        </span>
                        )
                      </td>
                      <td className="py-2.5 text-left text-[11px] text-slate-300 max-w-md">
                        {lp.keyLesson}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 6 Global System Guardrail Rules */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {ledger.experienceStore.globalRules.map((rule) => (
              <div
                key={rule.id}
                className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-2 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    {rule.title}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    <strong className="text-slate-300">触发条件：</strong>
                    {rule.triggerCondition}
                  </p>
                  <p className="text-[11px] text-slate-300">
                    <strong className="text-amber-300">修正动作：</strong>
                    {rule.action}
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-800 text-[11px] font-bold text-sky-300">
                  实测效果：{rule.impactSummary}
                </div>
              </div>
            ))}
          </div>

          {/* User Custom Experience Rule Studio */}
          <div className="rounded-2xl bg-slate-900/90 border border-amber-400/35 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  自定义实战经验法则库（支持绑定球队 / 联赛 / 全局，自动注入待赛分析弹窗）
                </h3>
                <p className="text-xs text-slate-400">
                  除系统自动提炼的量化校准参数外，您可将人工复盘发现的规律沉淀于此，后续涉及该球队或联赛的比赛将自动高亮预警。
                </p>
              </div>
              <span className="text-xs font-bold text-amber-300">
                已保存 {customRules.length} 条自定义经验
              </span>
            </div>

            <form
              onSubmit={handleCreateCustomRule}
              className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end bg-slate-950/80 p-3.5 rounded-xl border border-slate-800"
            >
              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] text-slate-400">适用范围</label>
                <select
                  value={newRuleScopeType}
                  onChange={(e) => setNewRuleScopeType(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-white"
                >
                  <option value="club">指定球队</option>
                  <option value="league">指定联赛</option>
                  <option value="global">五大联赛全局</option>
                </select>
              </div>

              {newRuleScopeType === 'league' && (
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[11px] text-slate-400">目标联赛</label>
                  <select
                    value={newRuleLeagueId}
                    onChange={(e) => setNewRuleLeagueId(e.target.value as LeagueId)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-white"
                  >
                    {LEAGUE_OPTIONS.filter((x) => x.id !== 'all').map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {newRuleScopeType === 'club' && (
                <div className="md:col-span-3 space-y-1">
                  <label className="text-[11px] text-slate-400">目标球队 (96队)</label>
                  <select
                    value={newRuleClubId}
                    onChange={(e) => setNewRuleClubId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-white"
                  >
                    {clubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        [{c.leagueName}] {c.nameZh}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] text-slate-400">错因/经验标签</label>
                <input
                  type="text"
                  value={newRuleCause}
                  onChange={(e) => setNewRuleCause(e.target.value)}
                  placeholder="如：客战破密防乏力"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                />
              </div>

              <div
                className={`${
                  newRuleScopeType === 'global'
                    ? 'md:col-span-6'
                    : newRuleScopeType === 'league'
                    ? 'md:col-span-4'
                    : 'md:col-span-3'
                } space-y-1`}
              >
                <label className="text-[11px] text-slate-400">后续分析避坑经验内容</label>
                <input
                  type="text"
                  value={newRuleText}
                  onChange={(e) => setNewRuleText(e.target.value)}
                  placeholder="输入总结出的分析经验，例如：该队周中双赛后下半场极易丢球，忌做单选稳胆..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加经验
                </button>
              </div>
            </form>

            {customRules.length > 0 && (
              <div className="space-y-2">
                {customRules.map((cr) => (
                  <div
                    key={cr.id}
                    className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-xs ${
                      cr.enabled
                        ? 'bg-slate-950 border-emerald-500/35 text-slate-200'
                        : 'bg-slate-950/50 border-slate-800 text-slate-500'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-400/15 text-amber-300 font-bold text-[11px]">
                        {cr.scopeName}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">
                        {cr.causeLabel}
                      </span>
                      <span>{cr.ruleText}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleCustomRule(cr.id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                          cr.enabled
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {cr.enabled ? '生效中' : '已停用'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteCustomRule(cr.id)}
                        className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                        title="删除该条经验"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
       * SUB-TAB 4: 96-CLUB AI ACCURACY & PITFALL PROFILES
       * =================================================================== */}
      {subTab === 'clubs' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {LEAGUE_OPTIONS.map((lg) => (
                <button
                  key={lg.id}
                  type="button"
                  onClick={() => setClubLeagueFilter(lg.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    clubLeagueFilter === lg.id
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-slate-950 text-slate-300 border border-slate-800'
                  }`}
                >
                  {lg.name}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={clubSearch}
                onChange={(e) => setClubSearch(e.target.value)}
                placeholder="搜索球队、风险标签（如 平局高发 / 高估）..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredClubProfiles.map((cp) => (
              <div
                key={cp.clubId}
                className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      onClick={() => onJumpToClub(cp.clubId)}
                      className="flex items-center gap-2.5 cursor-pointer group"
                    >
                      {cp.logo && (
                        <img src={cp.logo} alt="" className="w-8 h-8 object-contain shrink-0" />
                      )}
                      <div>
                        <div className="text-sm font-extrabold text-white group-hover:text-amber-300">
                          {cp.clubNameZh}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {cp.leagueName} · 已复盘 {cp.matchesReviewed} 场
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div
                        className={`font-fut text-lg font-bold ${
                          cp.aiErrorPct >= 40
                            ? 'text-rose-400'
                            : cp.aiErrorPct >= 28
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                        }`}
                      >
                        错误率 {cp.aiErrorPct}%
                      </div>
                      <div className="text-[10px] text-slate-400">
                        命中 {cp.aiHitCount} / 失误 {cp.aiMissCount}
                      </div>
                    </div>
                  </div>

                  {/* Tags */}
                  <div className="flex flex-wrap gap-1.5">
                    {cp.tags.length === 0 ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                        模型拟合稳健
                      </span>
                    ) : (
                      cp.tags.map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/30 text-amber-300 text-[10px] font-bold"
                        >
                          {t}
                        </span>
                      ))
                    )}
                    <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300 text-[10px]">
                      平局率 {cp.drawRatePct}%
                    </span>
                    {cp.wastefulCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px]">
                        得势不得分 {cp.wastefulCount}次
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/80 rounded-xl p-2.5 border border-slate-800/80">
                    {cp.clubLesson}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Manual Review & Experience Extraction Modal */}
      {editingMatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setEditingMatch(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#0a101d] border border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  赛后人工复盘与错因经验沉淀
                </h4>
                <p className="text-xs text-amber-300 mt-0.5">
                  {editingMatch.dateBj} [{editingMatch.leagueName}] {editingMatch.homeNameZh}{' '}
                  {editingMatch.actual.scoreText} {editingMatch.awayNameZh} (AI原推:{' '}
                  {editingMatch.predicted.pickLabel})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMatch(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-300">错因归类标签</label>
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
                  placeholder="例如：主帅临场轮换留力 / 破密集防守乏力"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-300">比对出入与错因复盘记录</label>
                <textarea
                  rows={3}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white leading-relaxed"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-amber-300">提炼为后续比赛 AI 分析经验</label>
                <textarea
                  rows={2}
                  value={lessonDraft}
                  onChange={(e) => setLessonDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-amber-400/40 text-white leading-relaxed"
                />
              </div>

              <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-2">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none font-bold text-emerald-300">
                  <input
                    type="checkbox"
                    checked={promoteToRule}
                    onChange={(e) => setPromoteToRule(e.target.checked)}
                    className="accent-amber-400"
                  />
                  同时将该条经验加入「后续比赛实时避坑经验库」
                </label>
                {promoteToRule && (
                  <div className="flex items-center gap-2 pl-5">
                    <span className="text-slate-400">绑定对象:</span>
                    <select
                      value={ruleScopeClubId}
                      onChange={(e) => setRuleScopeClubId(e.target.value)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white font-bold"
                    >
                      <option value={editingMatch.homeClubId}>
                        主队：{editingMatch.homeNameZh}
                      </option>
                      <option value={editingMatch.awayClubId}>
                        客队：{editingMatch.awayNameZh}
                      </option>
                      <option value="league">整个联赛：{editingMatch.leagueName}</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              {userNotes[editingMatch.matchId] ? (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteNote(editingMatch.matchId);
                    setEditingMatch(null);
                  }}
                  className="text-xs font-bold text-rose-400 hover:underline cursor-pointer"
                >
                  删除已有人工笔记
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingMatch(null)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveNoteAndRule}
                  className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  保存复盘并沉淀经验
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
