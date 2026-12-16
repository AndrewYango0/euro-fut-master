import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Calculator,
  Calendar,
  CheckSquare,
  Compass,
  Eye,
  EyeOff,
  Flame,
  Heart,
  Lock,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import {
  ClubSummary,
  LeagueHubData,
  LeagueId,
  MatchHubDataset,
  MatchItem,
  MatchLineupBadgeInfo,
  MatchReviewRecord,
  SimMatchSelection,
  SimOutcomeCode,
} from '../types/football';
import { resolveLastAiPredictionTime } from '../utils/predictionTime';
import { resolveMatchCorrectionReason } from '../utils/correctionReason';
import { computeInPlayAnalysis } from '../utils/inPlayEngine';
import {
  MatchCenterPrefs,
  MatchCenterStatusScope,
  OddsViewMode,
} from '../utils/userPreferences';

interface MatchCenterViewProps {
  hub: MatchHubDataset;
  clubs: ClubSummary[];
  referenceDateBj: string;
  pinnedIds: Set<string>;
  favoriteClubIds: Set<string>;
  simSelections: Record<string, SimMatchSelection>;
  scoreChangedIds: Set<string>;
  lineupBadges?: Map<string, MatchLineupBadgeInfo>;
  prematchSnapshotTimes?: Map<string, string>;
  reviewByMatchId?: Map<string, MatchReviewRecord>;
  matchCenterPrefs: MatchCenterPrefs;
  onUpdatePrefs: (patch: Partial<MatchCenterPrefs>) => void;
  liveStatus: {
    loading: boolean;
    lastFetchedAt: string | null;
    online: boolean | null;
    autoRefresh: boolean;
    inProgressCount?: number;
  };
  onRefreshLive: () => void;
  onToggleAutoRefresh: () => void;
  onTogglePin: (matchId: string) => void;
  onToggleSimOutcome: (matchId: string, code: SimOutcomeCode) => void;
  onSelectMatch: (match: MatchItem) => void;
  onJumpToLeague: (leagueId: LeagueId) => void;
  onJumpToClub: (clubId: string) => void;
  onJumpToSimulator: (subTab?: 'ai' | 'slip' | 'calendar') => void;
  onJumpToReview?: () => void;
  onOpenAgent?: (prompt?: string) => void;
}

const ALL_LEAGUES: { id: LeagueId; name: string; short: string; badge: string }[] = [
  { id: 'eng.1', name: '英超', short: '英', badge: 'bg-purple-500/20 text-purple-300 border-purple-400/35' },
  { id: 'esp.1', name: '西甲', short: '西', badge: 'bg-orange-500/20 text-orange-300 border-orange-400/35' },
  { id: 'ita.1', name: '意甲', short: '意', badge: 'bg-sky-500/20 text-sky-300 border-sky-400/35' },
  { id: 'ger.1', name: '德甲', short: '德', badge: 'bg-rose-500/20 text-rose-300 border-rose-400/35' },
  { id: 'fra.1', name: '法甲', short: '法', badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35' },
];

type StatusScope = MatchCenterStatusScope;

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function formatDateHeader(dateBj: string): string {
  const dt = new Date(`${dateBj}T12:00:00+08:00`);
  const wd = Number.isNaN(dt.getTime()) ? '' : WEEKDAY_NAMES[dt.getDay()];
  return `${dateBj} ${wd}`;
}

export const MatchCenterView: React.FC<MatchCenterViewProps> = ({
  hub,
  clubs,
  referenceDateBj,
  pinnedIds,
  favoriteClubIds,
  simSelections,
  scoreChangedIds,
  lineupBadges,
  prematchSnapshotTimes,
  reviewByMatchId,
  matchCenterPrefs,
  onUpdatePrefs,
  liveStatus,
  onRefreshLive,
  onToggleAutoRefresh,
  onTogglePin,
  onToggleSimOutcome,
  onSelectMatch,
  onJumpToLeague,
  onJumpToClub,
  onJumpToSimulator,
  onJumpToReview,
  onOpenAgent,
}) => {
  const statusScope = matchCenterPrefs.statusScope;
  const activeLeagues = useMemo(
    () => new Set<LeagueId>(matchCenterPrefs.activeLeagues),
    [matchCenterPrefs.activeLeagues]
  );
  const [searchQuery, setSearchQuery] = useState('');
  const oddsMode = matchCenterPrefs.oddsMode;
  const showRank = matchCenterPrefs.showRank;
  const showCards = matchCenterPrefs.showCards;

  // 500.com live.500.com row checkbox curation (保留选中 / 隐藏选中 / 显示全部)
  const [checkedRowIds, setCheckedRowIds] = useState<Set<string>>(() => new Set());
  const hiddenRowIds = useMemo(
    () => new Set<string>(matchCenterPrefs.hiddenMatchIds),
    [matchCenterPrefs.hiddenMatchIds]
  );

  // Right sidebar mini standings tab
  const miniLeague = matchCenterPrefs.miniLeague;

  const setSelectedDate = (next: string) => onUpdatePrefs({ selectedDate: next });
  const setOddsMode = (next: OddsViewMode) => onUpdatePrefs({ oddsMode: next });
  const setShowRank = (next: boolean) => onUpdatePrefs({ showRank: next });
  const setShowCards = (next: boolean) => onUpdatePrefs({ showCards: next });
  const setHiddenRowIds = (next: Set<string>) =>
    onUpdatePrefs({ hiddenMatchIds: Array.from(next) });
  const setMiniLeague = (next: LeagueId) => onUpdatePrefs({ miniLeague: next });

  const clubMap = useMemo(() => new Map(clubs.map((c) => [c.id, c])), [clubs]);
  const matchMap = useMemo(() => new Map(hub.matches.map((m) => [m.id, m])), [hub.matches]);

  // Available dates sorted chronologically
  const dateCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of hub.matches) {
      counts.set(m.dateBj, (counts.get(m.dateBj) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [hub.matches]);

  // Safely fall back if persisted specific date is outside current hub dataset
  const selectedDate = useMemo(() => {
    const raw = matchCenterPrefs.selectedDate;
    if (raw === 'window' || raw === 'all') return raw;
    return dateCounts.some(([d]) => d === raw) ? raw : 'window';
  }, [matchCenterPrefs.selectedDate, dateCounts]);

  // Focus window: [refDate - 4 days .. refDate + 8 days]
  const windowBounds = useMemo(() => {
    const ref = new Date(`${referenceDateBj}T00:00:00+08:00`);
    const lo = new Date(ref.getTime() - 4 * 86400000).toISOString().slice(0, 10);
    const hi = new Date(ref.getTime() + 9 * 86400000).toISOString().slice(0, 10);
    return { lo, hi };
  }, [referenceDateBj]);

  // Marquee fixture & AI top picks for top hero strip
  const marqueeMatch = useMemo(() => {
    const upcoming = hub.matches.filter((m) => m.status === 'pre' || m.status === 'in');
    const pool = upcoming.length > 0 ? upcoming : hub.matches;
    let best = pool[0];
    let bestScore = -1;
    for (const m of pool) {
      const hc = clubMap.get(m.homeClubId);
      const ac = clubMap.get(m.awayClubId);
      const combinedOvr = (hc?.avgSquadOvr || 77) + (ac?.avgSquadOvr || 77);
      const liveBoost = m.status === 'in' ? 30 : 0;
      if (combinedOvr + liveBoost > bestScore) {
        bestScore = combinedOvr + liveBoost;
        best = m;
      }
    }
    return best || null;
  }, [hub.matches, clubMap]);

  const topBankerMatch = useMemo(() => {
    const id = hub.aiHighlights.bankerMatchIds[0];
    return id ? matchMap.get(id) || null : null;
  }, [hub.aiHighlights.bankerMatchIds, matchMap]);

  const topValueMoments = useMemo(
    () =>
      hub.aiHighlights.valueMatchIds
        .map((id) => matchMap.get(id))
        .filter((x): x is MatchItem => Boolean(x))
        .slice(0, 4),
    [hub.aiHighlights.valueMatchIds, matchMap]
  );

  // Scoped matches before league/row-hide filter (used for league checkbox counts!)
  const dateAndStatusScoped = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return hub.matches.filter((m) => {
      if (statusScope === 'pre' && m.status !== 'pre') return false;
      if (statusScope === 'in' && m.status !== 'in') return false;
      if (statusScope === 'post' && m.status !== 'post') return false;
      if (statusScope === 'pinned' && !pinnedIds.has(m.id)) return false;

      if (selectedDate === 'window' && statusScope === 'focus') {
        if (m.dateBj < windowBounds.lo || m.dateBj > windowBounds.hi) {
          if (!pinnedIds.has(m.id) && m.status !== 'in') return false;
        }
      } else if (selectedDate !== 'window' && selectedDate !== 'all') {
        if (m.dateBj !== selectedDate) return false;
      }

      if (q) {
        const hay = `${m.issueCode} ${m.leagueName} ${m.homeNameZh} ${m.awayNameZh} ${m.roundLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [hub.matches, statusScope, selectedDate, windowBounds, pinnedIds, searchQuery]);

  const leagueMatchCounts = useMemo(() => {
    const counts: Record<LeagueId, number> = {
      'eng.1': 0,
      'esp.1': 0,
      'ita.1': 0,
      'ger.1': 0,
      'fra.1': 0,
    };
    for (const m of dateAndStatusScoped) {
      counts[m.leagueId] = (counts[m.leagueId] || 0) + 1;
    }
    return counts;
  }, [dateAndStatusScoped]);

  const leagueFilteredMatches = useMemo(
    () => dateAndStatusScoped.filter((m) => activeLeagues.has(m.leagueId)),
    [dateAndStatusScoped, activeLeagues]
  );

  const visibleMatches = useMemo(() => {
    const list = leagueFilteredMatches.filter((m) => !hiddenRowIds.has(m.id));
    // Pinned matches float to top group, or sort cleanly:
    // If post-only view, show newest date first; otherwise chronological ascending
    return [...list].sort((a, b) => {
      const pa = pinnedIds.has(a.id) ? 1 : 0;
      const pb = pinnedIds.has(b.id) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (statusScope === 'post') {
        return b.kickoffUtc.localeCompare(a.kickoffUtc);
      }
      return a.kickoffUtc.localeCompare(b.kickoffUtc);
    });
  }, [leagueFilteredMatches, hiddenRowIds, pinnedIds, statusScope]);

  const hiddenCountInScope = leagueFilteredMatches.length - visibleMatches.length;

  // Group visible matches by dateBj (putting Pinned in their own top group if >0)
  const groupedSections = useMemo(() => {
    const pinnedGroup: MatchItem[] = [];
    const byDate = new Map<string, MatchItem[]>();

    for (const m of visibleMatches) {
      if (pinnedIds.has(m.id)) {
        pinnedGroup.push(m);
      } else {
        const arr = byDate.get(m.dateBj) || [];
        arr.push(m);
        byDate.set(m.dateBj, arr);
      }
    }

    const sections: { key: string; title: string; isPinned?: boolean; items: MatchItem[] }[] = [];
    if (pinnedGroup.length > 0) {
      sections.push({
        key: 'pinned',
        title: `★ 我的置顶关注场次 (${pinnedGroup.length} 场)`,
        isPinned: true,
        items: pinnedGroup,
      });
    }
    for (const [d, items] of byDate.entries()) {
      sections.push({
        key: d,
        title: `${formatDateHeader(d)} (${items.length} 场)`,
        items,
      });
    }
    return sections;
  }, [visibleMatches, pinnedIds]);

  const toggleLeague = (lid: LeagueId) => {
    const next = new Set(activeLeagues);
    if (next.has(lid)) next.delete(lid);
    else next.add(lid);
    if (next.size === 0) return; // keep at least one league visible
    onUpdatePrefs({ activeLeagues: Array.from(next) });
  };

  const selectAllLeagues = () =>
    onUpdatePrefs({ activeLeagues: ALL_LEAGUES.map((l) => l.id) });
  const invertLeagues = () => {
    const next: LeagueId[] = [];
    for (const l of ALL_LEAGUES) {
      if (!activeLeagues.has(l.id)) next.push(l.id);
    }
    onUpdatePrefs({
      activeLeagues: next.length > 0 ? next : ALL_LEAGUES.map((l) => l.id),
    });
  };

  const toggleRowCheck = (id: string) => {
    setCheckedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleKeepSelected = () => {
    if (checkedRowIds.size === 0) return;
    const toHide = new Set(hiddenRowIds);
    for (const m of visibleMatches) {
      if (!checkedRowIds.has(m.id)) {
        toHide.add(m.id);
      }
    }
    setHiddenRowIds(toHide);
    setCheckedRowIds(new Set());
  };

  const handleHideSelected = () => {
    if (checkedRowIds.size === 0) return;
    const toHide = new Set(hiddenRowIds);
    for (const id of checkedRowIds) toHide.add(id);
    setHiddenRowIds(toHide);
    setCheckedRowIds(new Set());
  };

  const handleRestoreAllRows = () => {
    setHiddenRowIds(new Set());
    setCheckedRowIds(new Set());
  };

  const miniHub: LeagueHubData | undefined = hub.leagueHubs[miniLeague];

  const favoriteClubNextMatches = useMemo(() => {
    if (favoriteClubIds.size === 0) return [];
    const res: MatchItem[] = [];
    for (const m of hub.matches) {
      if (
        (m.status === 'pre' || m.status === 'in') &&
        (favoriteClubIds.has(m.homeClubId) || favoriteClubIds.has(m.awayClubId))
      ) {
        res.push(m);
        if (res.length >= 2) break;
      }
    }
    return res;
  }, [hub.matches, favoriteClubIds]);

  return (
    <div className="space-y-5">
      {/* Top 3-Card Portal Highlights Strip (对标 500.com 热门赛事 + 智能大数据 + 实时状态台) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Marquee Heavyweight Clash */}
        {marqueeMatch && (
          <div
            onClick={() => onSelectMatch(marqueeMatch)}
            className="rounded-2xl bg-gradient-to-br from-amber-500/15 via-slate-900/90 to-slate-950 border border-amber-400/35 p-4 cursor-pointer hover:border-amber-400 transition-all flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-amber-300">
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                本轮豪门焦点战 · {marqueeMatch.leagueName}
              </span>
              <span className="text-[11px] text-slate-400 font-mono">
                {marqueeMatch.dateBj} {marqueeMatch.timeBj}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 py-1">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {marqueeMatch.homeLogo && (
                  <img src={marqueeMatch.homeLogo} alt="" className="w-8 h-8 object-contain shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-white truncate">
                    {marqueeMatch.homeNameZh}
                  </div>
                  <div className="text-[10px] text-slate-400">排名 #{marqueeMatch.homeRank}</div>
                </div>
              </div>

              <div className="px-2.5 py-1 rounded-xl bg-slate-950/90 border border-slate-800 text-center shrink-0">
                {marqueeMatch.status === 'pre' ? (
                  <div className="text-xs font-fut font-bold text-amber-300">VS</div>
                ) : (
                  <div className="text-base font-fut font-bold text-amber-300">
                    {marqueeMatch.homeScore} - {marqueeMatch.awayScore}
                  </div>
                )}
                <div className="text-[10px] text-slate-400">{marqueeMatch.odds.asian.closeLineZh}</div>
              </div>

              <div className="flex items-center justify-end gap-2 min-w-0 flex-1 text-right">
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-white truncate">
                    {marqueeMatch.awayNameZh}
                  </div>
                  <div className="text-[10px] text-slate-400">排名 #{marqueeMatch.awayRank}</div>
                </div>
                {marqueeMatch.awayLogo && (
                  <img src={marqueeMatch.awayLogo} alt="" className="w-8 h-8 object-contain shrink-0" />
                )}
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-800/80">
              <span className="text-slate-300 truncate pr-2">
                AI 预测: <strong className="text-amber-300">{marqueeMatch.prediction.pickLabel}</strong> (
                主{marqueeMatch.prediction.homeWinProb}% / 平{marqueeMatch.prediction.drawProb}% / 客
                {marqueeMatch.prediction.awayWinProb}%)
              </span>
              <span className="text-amber-400 font-bold shrink-0">11v11对位 →</span>
            </div>
          </div>
        )}

        {/* Card 2: Smart Big Data AI Banker & Parlay Highlight */}
        <div className="rounded-2xl bg-gradient-to-br from-emerald-500/12 via-slate-900/90 to-slate-950 border border-emerald-500/30 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-300">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              智能大数据 · 胜平负锦囊
            </span>
            <button
              type="button"
              onClick={() => onJumpToSimulator('ai')}
              className="text-[11px] font-bold text-emerald-400 hover:underline cursor-pointer"
            >
              更多精选 2串1 →
            </button>
          </div>

          {topBankerMatch ? (
            <div
              onClick={() => onSelectMatch(topBankerMatch)}
              className="rounded-xl bg-slate-950/80 border border-slate-800/90 p-2.5 cursor-pointer hover:border-emerald-400/50 transition-colors"
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-white">
                  {topBankerMatch.issueCode} {topBankerMatch.homeNameZh} vs {topBankerMatch.awayNameZh}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                  稳胆置信 {topBankerMatch.prediction.confidence}%
                </span>
              </div>
              <p className="text-[11px] text-slate-400 line-clamp-2">{topBankerMatch.prediction.insight}</p>
            </div>
          ) : (
            <div className="text-xs text-slate-400">暂无待赛锦囊数据</div>
          )}

          <div className="flex items-center justify-between text-[11px] text-slate-400">
            {hub.aiReviewSummary && onJumpToReview ? (
              <button
                type="button"
                onClick={onJumpToReview}
                className="text-left hover:underline cursor-pointer text-emerald-300 font-bold"
              >
                {hub.aiReviewSummary.frozenReviewed && hub.aiReviewSummary.frozenReviewed > 0 ? (
                  <>
                    实盘赛前冻结 {hub.aiReviewSummary.frozenReviewed} 场 (命中{' '}
                    {hub.aiReviewSummary.frozenHitRatePct}%) · 回测错误率{' '}
                    {hub.aiReviewSummary.calibratedErrorRatePct}% →
                  </>
                ) : (
                  <>
                    经验库已复盘 {hub.aiReviewSummary.totalReviewed} 场 · 错误率降至{' '}
                    {hub.aiReviewSummary.calibratedErrorRatePct}% →
                  </>
                )}
              </button>
            ) : (
              <span>
                本轮待赛 <strong className="text-white">{hub.upcomingCount}</strong> 场 · 已完场复盘{' '}
                <strong className="text-white">{hub.completedCount}</strong> 场
              </span>
            )}
            <div className="flex items-center gap-2 shrink-0">
              {onOpenAgent && (
                <button
                  type="button"
                  onClick={() => onOpenAgent('本轮最稳的胆码和精选2串1有哪些？')}
                  className="inline-flex items-center gap-1 text-sky-300 font-bold hover:text-sky-200 cursor-pointer"
                >
                  <Bot className="w-3.5 h-3.5" />
                  问Agent
                </button>
              )}
              <button
                type="button"
                onClick={() => onJumpToSimulator('slip')}
                className="text-amber-300 font-bold hover:text-amber-200 cursor-pointer"
              >
                进入模拟选号台
              </button>
            </div>
          </div>
        </div>

        {/* Card 3: Live ESPN Refresh Console & My Followed Clubs */}
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-sky-300">
              <Radio className="w-3.5 h-3.5 text-sky-400" />
              即时比分引擎 & 主队追踪
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleAutoRefresh}
                title="有进行中比赛自动45秒轮询，无进行中比赛自动15分钟省流待机并在切回页面时校准"
                className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                  liveStatus.autoRefresh
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {liveStatus.autoRefresh
                  ? (liveStatus.inProgressCount || 0) > 0
                    ? `滚球45s轮询 (${liveStatus.inProgressCount}场)`
                    : '智能轮询: 待机15m'
                  : '智能轮询: 关'}
              </button>
              <button
                type="button"
                onClick={onRefreshLive}
                disabled={liveStatus.loading}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${liveStatus.loading ? 'animate-spin' : ''}`} />
                刷新即时比分
              </button>
            </div>
          </div>

          {favoriteClubNextMatches.length > 0 ? (
            <div className="space-y-1.5">
              {favoriteClubNextMatches.map((fm) => (
                <div
                  key={fm.id}
                  onClick={() => onSelectMatch(fm)}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-amber-400/50 text-xs cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1 text-slate-200 font-semibold truncate">
                    <Heart className="w-3 h-3 text-rose-400 fill-rose-400 shrink-0" />
                    {fm.homeNameZh} vs {fm.awayNameZh}
                  </span>
                  <span className="text-[11px] text-amber-300 font-mono shrink-0">
                    {fm.dateBj.slice(5)} {fm.timeBj}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5 text-[11px] text-slate-400 leading-relaxed">
              可在「联赛资料库」或「96队战术板」点击 ♥ 关注你的主队，此处将自动追踪主队下轮赛程与伤停预警。
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>
              数据源:{' '}
              {liveStatus.online === true ? (
                <strong className="text-emerald-400">ESPN 实时在线同步</strong>
              ) : (
                <strong className="text-slate-300">本地全量赛事盘口快照</strong>
              )}
            </span>
            {liveStatus.lastFetchedAt && <span>最近校验 {liveStatus.lastFetchedAt}</span>}
          </div>
        </div>
      </div>

      {/* Main 2-Column Portal Body */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left 9 Columns: Match Filter Console & Interactive Score/Odds Table */}
        <div className="xl:col-span-9 space-y-4">
          {/* Filter & Curation Control Panel */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 space-y-3.5 shadow-xl">
            {/* Row 1: Status Tabs + Date Dropdown + Search */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'focus', label: '近期焦点全览' },
                  { id: 'pre', label: `待赛预告 (${hub.upcomingCount})` },
                  { id: 'in', label: '进行中' },
                  { id: 'post', label: `完场赛果 (${hub.completedCount})` },
                  { id: 'pinned', label: `我的置顶 ★ (${pinnedIds.size})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      const nextScope = tab.id as StatusScope;
                      const nextDate =
                        tab.id !== 'focus' && selectedDate === 'window'
                          ? 'all'
                          : tab.id === 'focus'
                          ? 'window'
                          : selectedDate;
                      onUpdatePrefs({ statusScope: nextScope, selectedDate: nextDate });
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      statusScope === tab.id
                        ? 'bg-amber-400 text-slate-950 shadow'
                        : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Date Picker */}
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800">
                  <Calendar className="w-3.5 h-3.5 text-amber-400" />
                  <select
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="bg-transparent text-xs font-bold text-slate-200 focus:outline-none cursor-pointer"
                  >
                    <option value="window" className="bg-slate-900">
                      近期焦点窗口 (±7天)
                    </option>
                    <option value="all" className="bg-slate-900">
                      本季全部已收录日期 ({hub.totalMatches}场)
                    </option>
                    {dateCounts.map(([d, cnt]) => (
                      <option key={d} value={d} className="bg-slate-900">
                        {formatDateHeader(d)} ({cnt}场)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Quick Team / Issue Search */}
                <div className="relative flex-1 sm:w-52">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜球队 / 周六001 / 轮次..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: League Checkboxes with Counts (对标 live.500.com 赛事选择) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-800/70">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-slate-400">赛事选择:</span>
                {ALL_LEAGUES.map((lg) => {
                  const checked = activeLeagues.has(lg.id);
                  return (
                    <button
                      key={lg.id}
                      type="button"
                      onClick={() => toggleLeague(lg.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                        checked
                          ? lg.badge
                          : 'bg-slate-950/60 text-slate-500 border-slate-800/80 hover:text-slate-300'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-sm ${
                          checked ? 'bg-current' : 'border border-slate-600'
                        }`}
                      />
                      {lg.name}
                      <span className="text-[10px] opacity-80">[{leagueMatchCounts[lg.id] || 0}]</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={selectAllLeagues}
                  className="px-2 py-1 rounded text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={invertLeagues}
                  className="px-2 py-1 rounded text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  反选
                </button>
              </div>

              {/* Odds & Feature Display Toggles */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-800">
                  {[
                    { id: 'euro', label: '欧指' },
                    { id: 'asian', label: '亚盘' },
                    { id: 'ou', label: '大小球' },
                  ].map((om) => (
                    <button
                      key={om.id}
                      type="button"
                      onClick={() => setOddsMode(om.id as OddsViewMode)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                        oddsMode === om.id
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {om.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showRank}
                    onChange={(e) => setShowRank(e.target.checked)}
                    className="accent-amber-400"
                  />
                  排名
                </label>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showCards}
                    onChange={(e) => setShowCards(e.target.checked)}
                    className="accent-amber-400"
                  />
                  红黄牌
                </label>
              </div>
            </div>

            {/* Row 3: Row Checkbox Curation Bar (保留选中 / 隐藏选中 / 显示全部) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/50 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleKeepSelected}
                  disabled={checkedRowIds.size === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 disabled:opacity-40 cursor-pointer text-[11px] font-semibold"
                >
                  <Eye className="w-3 h-3 text-emerald-400" />
                  保留选中 ({checkedRowIds.size})
                </button>
                <button
                  type="button"
                  onClick={handleHideSelected}
                  disabled={checkedRowIds.size === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 disabled:opacity-40 cursor-pointer text-[11px] font-semibold"
                >
                  <EyeOff className="w-3 h-3 text-rose-400" />
                  隐藏选中
                </button>
                {hiddenCountInScope > 0 && (
                  <button
                    type="button"
                    onClick={handleRestoreAllRows}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-300 cursor-pointer text-[11px] font-bold"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复显示全部
                  </button>
                )}
              </div>

              <div className="text-[11px] text-slate-400">
                当前展示 <strong className="text-white">{visibleMatches.length}</strong> 场
                {hiddenCountInScope > 0 && (
                  <span className="text-amber-300 ml-1.5">（已隐藏 {hiddenCountInScope} 场）</span>
                )}
                <span className="hidden sm:inline text-slate-500 ml-2">
                  · 点击行右侧「3 / 1 / 0」可直接模拟选号组串
                </span>
              </div>
            </div>
          </div>

          {/* Match Table Grouped by Date */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[1020px]">
                <thead>
                  <tr className="bg-slate-950/90 border-b border-slate-800 text-[11px] font-bold text-slate-400">
                    <th className="py-2.5 px-2.5 w-20">场次</th>
                    <th className="py-2.5 px-2 w-24">赛事/轮次</th>
                    <th className="py-2.5 px-2 w-14 text-center">时间</th>
                    <th className="py-2.5 px-2 w-14 text-center">状态</th>
                    <th className="py-2.5 px-2 text-right">主队</th>
                    <th className="py-2.5 px-2 w-24 text-center">比分 / 半场</th>
                    <th className="py-2.5 px-2 text-left">客队</th>
                    <th className="py-2.5 px-2 w-36 text-center">
                      {oddsMode === 'euro'
                        ? '即时欧指 (胜/平/负)'
                        : oddsMode === 'asian'
                        ? '亚盘让球 (主/盘/客)'
                        : '大小球 (大/盘/小)'}
                    </th>
                    <th className="py-2.5 px-2 w-32 text-center">AI 胜率推演</th>
                    <th
                      className="py-2.5 px-2 w-24 text-center leading-tight whitespace-nowrap"
                      title="最后一次赛前 AI 胜率推演时间（北京时间）：绿色「首发锁定/首发重算」表示已结合官方首发；琥珀色「纸面封存」表示开赛前未获取到官方首发、按早期纸面快照封存"
                    >
                      <div>AI推演时间</div>
                      <div className="text-[9px] font-medium text-slate-500">最后一次</div>
                    </th>
                    <th className="py-2.5 px-2 w-28 text-center">模拟选号 (3/1/0)</th>
                    <th className="py-2.5 px-2.5 w-20 text-center">分析/置顶</th>
                  </tr>
                </thead>

                <tbody>
                  {groupedSections.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-16 text-center text-sm text-slate-400">
                        当前筛选条件下暂无比赛，可切换日期范围或点击「全部已收录日期」查看完整赛程。
                      </td>
                    </tr>
                  ) : (
                    groupedSections.map((sec) => (
                      <React.Fragment key={sec.key}>
                        {/* Date / Pinned Group Divider Banner */}
                        <tr
                          className={
                            sec.isPinned
                              ? 'bg-amber-500/10 border-y border-amber-400/30'
                              : 'bg-slate-950/70 border-y border-slate-800/80'
                          }
                        >
                          <td
                            colSpan={12}
                            className={`py-1.5 px-3 text-xs font-extrabold ${
                              sec.isPinned ? 'text-amber-300' : 'text-slate-300'
                            }`}
                          >
                            {sec.title}
                          </td>
                        </tr>

                        {sec.items.map((m) => {
                          const lgMeta =
                            ALL_LEAGUES.find((x) => x.id === m.leagueId) || ALL_LEAGUES[0];
                          const isChecked = checkedRowIds.has(m.id);
                          const isPinned = pinnedIds.has(m.id);
                          const isFlashing = scoreChangedIds.has(m.id);
                          const simSel = simSelections[m.id];
                          const selectedCodes = simSel?.outcomes || [];
                          const settledCode = m.settlement?.resultCode;
                          const xiBadge = lineupBadges?.get(m.id);
                          const predTimeInfo = resolveLastAiPredictionTime({
                            match: m,
                            hubGeneratedAt: hub.generatedAt,
                            snapshotCapturedAt: prematchSnapshotTimes?.get(m.id),
                            reviewRecord: reviewByMatchId?.get(m.id),
                            xiBadge,
                          });

                          return (
                            <tr
                              key={m.id}
                              className={`border-b border-slate-800/60 text-xs transition-colors ${
                                isFlashing
                                  ? 'bg-emerald-950/40'
                                  : isPinned
                                  ? 'bg-amber-500/[0.04] hover:bg-slate-800/65'
                                  : 'hover:bg-slate-800/50'
                              }`}
                            >
                              {/* Checkbox + Issue Code */}
                              <td className="py-2.5 px-2.5 whitespace-nowrap">
                                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleRowCheck(m.id)}
                                    className="accent-amber-400 rounded"
                                  />
                                  <span className="font-mono text-[11px] text-slate-400">
                                    {m.issueCode}
                                  </span>
                                </label>
                              </td>

                              {/* League & Round */}
                              <td className="py-2.5 px-2 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => onJumpToLeague(m.leagueId)}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${lgMeta.badge}`}
                                  title="点击查看该联赛积分与盘路库"
                                >
                                  {m.leagueName}
                                </button>
                                <span className="text-[10px] text-slate-500 ml-1">
                                  第{m.round}轮
                                </span>
                              </td>

                              {/* Time */}
                              <td className="py-2.5 px-2 text-center font-mono text-[11px] text-slate-300">
                                {m.timeBj}
                              </td>

                              {/* Status & Official Starting XI Badge */}
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                <div className="flex flex-col items-center gap-0.5">
                                  {m.status === 'in' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold animate-pulse">
                                      {m.statusLabel}
                                    </span>
                                  ) : m.status === 'post' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-bold">
                                      完
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-slate-500">未</span>
                                  )}

                                  {xiBadge && m.status !== 'post' && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectMatch(m)}
                                      title={
                                        xiBadge.finalLocked
                                          ? `已完成开赛前15分钟最后一次真实首发拉取并锁定 (${xiBadge.fetchedAt})`
                                          : `官方初版首发已出 (${xiBadge.fetchedAt})，将于开赛前15分钟执行最后一次拉取`
                                      }
                                      className={`px-1.5 py-0.2 rounded border text-[9px] font-extrabold cursor-pointer leading-tight ${
                                        xiBadge.hasWarmupSwap
                                          ? 'bg-rose-500/25 border-rose-400/50 text-rose-200 animate-pulse'
                                          : xiBadge.heavyRotationSide
                                          ? 'bg-amber-500/20 border-amber-400/45 text-amber-300'
                                          : 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                                      }`}
                                    >
                                      {xiBadge.hasWarmupSwap
                                        ? '🚨热身换将'
                                        : xiBadge.heavyRotationSide
                                        ? '⚠️主力轮换'
                                        : xiBadge.confirmed && xiBadge.finalLocked
                                        ? '🔒终版首发'
                                        : xiBadge.confirmed
                                        ? '✓官方首发'
                                        : '⚡单方首发'}
                                    </button>
                                  )}
                                </div>
                              </td>

                              {/* Home Team */}
                              <td className="py-2.5 px-2 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {showCards && m.homeRedCards > 0 && (
                                    <span className="px-1 rounded bg-rose-600 text-[10px] font-bold text-white leading-tight">
                                      {m.homeRedCards}
                                    </span>
                                  )}
                                  {showCards && m.homeYellowCards > 0 && (
                                    <span className="px-1 rounded bg-amber-400 text-[10px] font-bold text-slate-950 leading-tight">
                                      {m.homeYellowCards}
                                    </span>
                                  )}
                                  {showRank && (
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      [{m.homeRank}]
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onSelectMatch(m)}
                                    className={`font-bold hover:text-amber-300 cursor-pointer ${
                                      settledCode === '3' ? 'text-amber-200' : 'text-white'
                                    }`}
                                  >
                                    {m.homeNameZh}
                                  </button>
                                  {m.homeLogo && (
                                    <img
                                      src={m.homeLogo}
                                      alt=""
                                      onClick={() => onJumpToClub(m.homeClubId)}
                                      title={`查看${m.homeNameZh}阵容战术板`}
                                      className="w-4 h-4 object-contain shrink-0 cursor-pointer hover:scale-110 transition-transform"
                                    />
                                  )}
                                </div>
                              </td>

                              {/* Score / HT or Handicap */}
                              <td
                                onClick={() => onSelectMatch(m)}
                                className="py-2.5 px-2 text-center cursor-pointer"
                              >
                                {m.status !== 'pre' ? (
                                  <div>
                                    <div className="font-fut text-base font-bold text-amber-300 leading-none">
                                      {m.homeScore} - {m.awayScore}
                                    </div>
                                    {m.htHomeScore !== null && (
                                      <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                        半 {m.htHomeScore}-{m.htAwayScore}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div>
                                    <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-300 font-semibold">
                                      {m.odds.asian.closeLineZh}
                                    </span>
                                  </div>
                                )}
                              </td>

                              {/* Away Team */}
                              <td className="py-2.5 px-2 text-left">
                                <div className="inline-flex items-center gap-1.5">
                                  {m.awayLogo && (
                                    <img
                                      src={m.awayLogo}
                                      alt=""
                                      onClick={() => onJumpToClub(m.awayClubId)}
                                      title={`查看${m.awayNameZh}阵容战术板`}
                                      className="w-4 h-4 object-contain shrink-0 cursor-pointer hover:scale-110 transition-transform"
                                    />
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onSelectMatch(m)}
                                    className={`font-bold hover:text-amber-300 cursor-pointer ${
                                      settledCode === '0' ? 'text-sky-300' : 'text-slate-100'
                                    }`}
                                  >
                                    {m.awayNameZh}
                                  </button>
                                  {showRank && (
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      [{m.awayRank}]
                                    </span>
                                  )}
                                  {showCards && m.awayYellowCards > 0 && (
                                    <span className="px-1 rounded bg-amber-400 text-[10px] font-bold text-slate-950 leading-tight">
                                      {m.awayYellowCards}
                                    </span>
                                  )}
                                  {showCards && m.awayRedCards > 0 && (
                                    <span className="px-1 rounded bg-rose-600 text-[10px] font-bold text-white leading-tight">
                                      {m.awayRedCards}
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* Odds & Settled Handicap/OU */}
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                {oddsMode === 'euro' && (
                                  <div className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                                    <span className="text-amber-200/90">
                                      {m.odds.euro.close[0].toFixed(2)}
                                    </span>
                                    <span className="text-slate-400">
                                      {m.odds.euro.close[1].toFixed(2)}
                                    </span>
                                    <span className="text-sky-200/90">
                                      {m.odds.euro.close[2].toFixed(2)}
                                    </span>
                                  </div>
                                )}
                                {oddsMode === 'asian' && (
                                  <div className="inline-flex items-center gap-1 text-[11px]">
                                    <span className="font-mono text-slate-400">
                                      {m.odds.asian.closeOdds[0].toFixed(2)}
                                    </span>
                                    <span className="px-1 rounded bg-slate-950 text-slate-200 font-semibold text-[10px]">
                                      {m.odds.asian.closeLineZh}
                                    </span>
                                    <span className="font-mono text-slate-400">
                                      {m.odds.asian.closeOdds[1].toFixed(2)}
                                    </span>
                                    {m.settlement && (
                                      <span
                                        className={`ml-0.5 px-1 rounded text-[10px] font-bold ${
                                          m.settlement.asianResult === 'win'
                                            ? 'bg-rose-500/20 text-rose-300'
                                            : m.settlement.asianResult === 'loss'
                                            ? 'bg-emerald-500/20 text-emerald-300'
                                            : 'bg-slate-800 text-slate-400'
                                        }`}
                                      >
                                        {m.settlement.asianResult === 'win'
                                          ? '赢'
                                          : m.settlement.asianResult === 'loss'
                                          ? '输'
                                          : '走'}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {oddsMode === 'ou' && (
                                  <div className="inline-flex items-center gap-1 text-[11px]">
                                    <span className="font-mono text-slate-400">
                                      {m.odds.overUnder.closeOdds[0].toFixed(2)}
                                    </span>
                                    <span className="px-1 rounded bg-slate-950 text-slate-200 font-semibold text-[10px]">
                                      {m.odds.overUnder.lineZh}
                                    </span>
                                    <span className="font-mono text-slate-400">
                                      {m.odds.overUnder.closeOdds[1].toFixed(2)}
                                    </span>
                                    {m.settlement && (
                                      <span
                                        className={`ml-0.5 px-1 rounded text-[10px] font-bold ${
                                          m.settlement.ouResult === 'over'
                                            ? 'bg-rose-500/20 text-rose-300'
                                            : m.settlement.ouResult === 'under'
                                            ? 'bg-sky-500/20 text-sky-300'
                                            : 'bg-slate-800 text-slate-400'
                                        }`}
                                      >
                                        {m.settlement.ouResult === 'over'
                                          ? '大'
                                          : m.settlement.ouResult === 'under'
                                          ? '小'
                                          : '走'}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>

                              {/* AI Win/Draw/Loss Bar & Pick (Locked Pre-Kickoff + Isolated Live In-Play Indicator) */}
                              <td
                                onClick={() => onSelectMatch(m)}
                                className="py-2.5 px-2 cursor-pointer"
                              >
                                <div className="flex items-center justify-between text-[10px] mb-1 gap-1">
                                  <span className="font-bold text-amber-300 truncate inline-flex items-center gap-0.5">
                                    {m.status !== 'pre' && (
                                      <Lock
                                        className="w-2.5 h-2.5 text-emerald-400 shrink-0"
                                        aria-label="开赛前已锁定"
                                      />
                                    )}
                                    {m.prediction.pickLabel}
                                  </span>
                                  {m.status === 'in' ? (
                                    <span
                                      className="px-1 rounded bg-sky-500/20 border border-sky-400/40 text-sky-300 font-extrabold shrink-0"
                                      title="赛前AI预测已于开赛前锁定不变；点击查看独立滚球实时动态推演"
                                    >
                                      赛前已锁
                                    </span>
                                  ) : m.status === 'post' && settledCode ? (
                                    m.prediction.pickCode.split('/').includes(settledCode) ? (
                                      <span className="px-1 rounded bg-emerald-500/20 text-emerald-300 font-extrabold shrink-0">
                                        {m.prediction.pickCode.includes('/') ? '✓防中' : '✓命中'}
                                      </span>
                                    ) : (
                                      <span className="px-1 rounded bg-rose-500/20 text-rose-300 font-extrabold shrink-0">
                                        ✗出入
                                      </span>
                                    )
                                  ) : m.odds.marketSignals?.movementLevel === 'sharp' ? (
                                    <span
                                      className="px-1 rounded bg-rose-500/20 text-rose-300 font-bold shrink-0"
                                      title={m.odds.marketSignals.summaryZh}
                                    >
                                      临场变盘
                                    </span>
                                  ) : m.scheduleContext.homeCrossCompAlert ||
                                    m.scheduleContext.awayCrossCompAlert ? (
                                    <span
                                      className="px-1 rounded bg-fuchsia-500/20 text-fuchsia-300 font-bold shrink-0"
                                      title={
                                        [
                                          m.scheduleContext.homeCrossCompAlert,
                                          m.scheduleContext.awayCrossCompAlert,
                                        ]
                                          .filter(Boolean)
                                          .join(' ｜ ')
                                      }
                                    >
                                      欧战/杯赛
                                    </span>
                                  ) : m.prediction.baselinePickCode &&
                                    m.prediction.baselinePickCode !== m.prediction.pickCode ? (
                                    <span
                                      className="px-1 rounded bg-emerald-500/15 text-emerald-300 font-bold shrink-0"
                                      title={
                                        resolveMatchCorrectionReason(m) ||
                                        `历史复盘经验已由初判【${m.prediction.baselinePickLabel}】修正为【${m.prediction.pickLabel}】`
                                      }
                                    >
                                      经验纠偏
                                    </span>
                                  ) : m.prediction.valueEdgePct >= 4.5 ? (
                                    <span className="text-emerald-400 font-bold shrink-0">
                                      价值+{m.prediction.valueEdgePct}%
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 font-mono shrink-0">
                                      {Math.max(
                                        m.prediction.homeWinProb,
                                        m.prediction.awayWinProb
                                      )}
                                      %
                                    </span>
                                  )}
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden flex">
                                  <div
                                    style={{ width: `${m.prediction.homeWinProb}%` }}
                                    className="bg-amber-400"
                                    title={`主胜 ${m.prediction.homeWinProb}%`}
                                  />
                                  <div
                                    style={{ width: `${m.prediction.drawProb}%` }}
                                    className="bg-slate-500"
                                    title={`平局 ${m.prediction.drawProb}%`}
                                  />
                                  <div
                                    style={{ width: `${m.prediction.awayWinProb}%` }}
                                    className="bg-sky-400"
                                    title={`客胜 ${m.prediction.awayWinProb}%`}
                                  />
                                </div>
                                {m.status === 'in' && (() => {
                                  const liveSnap = computeInPlayAnalysis(m);
                                  return (
                                    <div
                                      className="mt-1 flex items-center justify-between text-[9px] text-sky-300 font-mono leading-tight"
                                      title={`独立滚球动态胜率（不修改上方赛前锁定预测）：主 ${liveSnap.liveProbs[0]}% / 平 ${liveSnap.liveProbs[1]}% / 客 ${liveSnap.liveProbs[2]}%`}
                                    >
                                      <span>
                                        📡滚球 {liveSnap.liveProbs[0].toFixed(0)}/{liveSnap.liveProbs[1].toFixed(0)}/{liveSnap.liveProbs[2].toFixed(0)}%
                                      </span>
                                      {liveSnap.highGoalAlert && (
                                        <span className="text-rose-300 font-bold">🔥高危</span>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* Last AI Win-Probability Inference Time */}
                              <td
                                onClick={() => onSelectMatch(m)}
                                title={predTimeInfo.tooltip}
                                className="py-2.5 px-2 text-center whitespace-nowrap cursor-pointer"
                              >
                                <div className="flex flex-col items-center gap-0.5 leading-tight">
                                  <span
                                    className={`font-mono text-[11px] font-semibold ${
                                      predTimeInfo.tone === 'live'
                                        ? 'text-emerald-300'
                                        : predTimeInfo.tone === 'frozen'
                                        ? 'text-slate-200'
                                        : predTimeInfo.tone === 'pipeline'
                                        ? 'text-sky-200'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {predTimeInfo.shortBj}
                                  </span>
                                  <span
                                    className={`px-1 rounded text-[9px] font-bold leading-tight ${
                                      predTimeInfo.tone === 'live'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : predTimeInfo.tone === 'frozen'
                                        ? 'bg-amber-500/15 text-amber-300'
                                        : predTimeInfo.tone === 'pipeline'
                                        ? 'bg-sky-500/15 text-sky-300'
                                        : 'bg-slate-800/80 text-slate-400'
                                    }`}
                                  >
                                    {predTimeInfo.stageTag}
                                  </span>
                                </div>
                              </td>

                              {/* 500.com Signature 3 / 1 / 0 Quick Bet-Slip Simulation Toggles */}
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {(['3', '1', '0'] as SimOutcomeCode[]).map((code, idx) => {
                                    const active = selectedCodes.includes(code);
                                    const isActualResult = settledCode === code;
                                    const oddVal = m.odds.euro.close[idx];
                                    return (
                                      <button
                                        key={code}
                                        type="button"
                                        onClick={() => onToggleSimOutcome(m.id, code)}
                                        title={`模拟选号 ${
                                          code === '3' ? '主胜' : code === '1' ? '平局' : '客胜'
                                        } (参考指数 ${oddVal.toFixed(2)})`}
                                        className={`w-7 h-6 rounded-md text-[11px] font-extrabold border transition-all cursor-pointer ${
                                          active
                                            ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_10px_rgba(250,204,21,0.4)]'
                                            : isActualResult
                                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                            : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-600 hover:text-white'
                                        }`}
                                      >
                                        {code}
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>

                              {/* Analysis Link (`析`) & Star Pin (`置顶`) */}
                              <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onSelectMatch(m)}
                                    className="px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/35 text-sky-300 text-[11px] font-bold cursor-pointer transition-colors"
                                    title="查看11v11阵容对位、历史交锋、盘路与欧亚指数"
                                  >
                                    析
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onTogglePin(m.id)}
                                    className={`p-1 rounded-md transition-colors cursor-pointer ${
                                      isPinned
                                        ? 'text-amber-400 hover:text-amber-300'
                                        : 'text-slate-600 hover:text-slate-300'
                                    }`}
                                    title={isPinned ? '取消置顶' : '置顶关注本场比赛'}
                                  >
                                    <Star
                                      className={`w-3.5 h-3.5 ${isPinned ? 'fill-amber-400' : ''}`}
                                    />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right 3 Columns: 500.com Portal Sidebar (工具箱 + 五大联赛积分快览 + 价值博冷风向标) */}
        <div className="xl:col-span-3 space-y-4">
          {/* Quick Utility Grid */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300 uppercase tracking-wider">
              <Calculator className="w-3.5 h-3.5" />
              足球大师实用工具箱
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onJumpToSimulator('slip')}
                className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800/90 border border-slate-800 text-left cursor-pointer transition-colors"
              >
                <CheckSquare className="w-4 h-4 text-amber-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold text-white">复式过关计算</div>
                  <div className="text-[10px] text-slate-500">M串1 / 设胆拆注</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onJumpToSimulator('ai')}
                className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800/90 border border-slate-800 text-left cursor-pointer transition-colors"
              >
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold text-white">精选 2串1</div>
                  <div className="text-[10px] text-slate-500">AI 大数据锦囊</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onJumpToSimulator('calendar')}
                className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800/90 border border-slate-800 text-left cursor-pointer transition-colors"
              >
                <Calendar className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold text-white">足彩日历</div>
                  <div className="text-[10px] text-slate-500">赛事密度速查</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onJumpToLeague(miniLeague)}
                className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800/90 border border-slate-800 text-left cursor-pointer transition-colors"
              >
                <BarChart3 className="w-4 h-4 text-fuchsia-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold text-white">盘路大数据</div>
                  <div className="text-[10px] text-slate-500">赢盘率/大小球</div>
                </div>
              </button>
            </div>
          </div>

          {/* Top-5 League Mini Standings Widget (对标 500.com 右侧五大联赛积分榜) */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                五大联赛积分榜
              </h3>
              <button
                type="button"
                onClick={() => onJumpToLeague(miniLeague)}
                className="text-[11px] font-bold text-amber-400 hover:underline cursor-pointer"
              >
                完整榜单 →
              </button>
            </div>

            <div className="grid grid-cols-5 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {ALL_LEAGUES.map((lg) => (
                <button
                  key={lg.id}
                  type="button"
                  onClick={() => setMiniLeague(lg.id)}
                  className={`py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    miniLeague === lg.id
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {lg.name}
                </button>
              ))}
            </div>

            {miniHub && (
              <>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                      <th className="py-1.5 text-left">排名/球队</th>
                      <th className="py-1.5 text-center">赛</th>
                      <th className="py-1.5 text-center">胜/平/负</th>
                      <th className="py-1.5 text-right">积分</th>
                    </tr>
                  </thead>
                  <tbody>
                    {miniHub.standings.total.slice(0, 8).map((row) => (
                      <tr
                        key={row.clubId}
                        onClick={() => onJumpToClub(row.clubId)}
                        className="border-b border-slate-800/50 hover:bg-slate-800/60 cursor-pointer"
                      >
                        <td className="py-1.5 flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-4 h-4 rounded text-[10px] font-fut font-bold flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: row.zoneColor
                                ? `${row.zoneColor}28`
                                : 'rgba(30,41,59,0.7)',
                              color: row.zoneColor || '#94a3b8',
                            }}
                          >
                            {row.rank}
                          </span>
                          {row.logo && (
                            <img src={row.logo} alt="" className="w-3.5 h-3.5 object-contain shrink-0" />
                          )}
                          <span className="font-semibold text-slate-200 truncate">{row.nameZh}</span>
                        </td>
                        <td className="py-1.5 text-center text-slate-400 font-mono">{row.played}</td>
                        <td className="py-1.5 text-center text-slate-400 font-mono text-[10px]">
                          {row.wins}/{row.draws}/{row.losses}
                        </td>
                        <td className="py-1.5 text-right font-fut font-bold text-amber-300">
                          {row.points}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Zone Legend */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1 text-[10px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <i className="w-2 h-2 rounded-full bg-emerald-400" /> 欧冠区
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="w-2 h-2 rounded-full bg-sky-400" /> 欧联区
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="w-2 h-2 rounded-full bg-purple-400" /> 欧协联
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="w-2 h-2 rounded-full bg-rose-400" /> 降级区
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Value Edge Cold-Spot Radar */}
          {topValueMoments.length > 0 && (
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 space-y-3">
              <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                AI 价值指数偏差榜（高性价比方向）
              </h3>
              <div className="space-y-2">
                {topValueMoments.map((vm) => (
                  <div
                    key={vm.id}
                    onClick={() => onSelectMatch(vm)}
                    className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-emerald-400/50 cursor-pointer transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-white truncate">
                        {vm.homeNameZh} vs {vm.awayNameZh}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold shrink-0">
                        +{vm.prediction.valueEdgePct}% 价值差
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        {vm.leagueName} · {vm.dateBj.slice(5)} {vm.timeBj}
                      </span>
                      <span className="text-amber-300 font-bold">
                        关注方向: {vm.prediction.valueLabel}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
