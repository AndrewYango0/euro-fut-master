import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Ban,
  ChevronLeft,
  ChevronRight,
  Filter,
  Heart,
  HeartPulse,
  MessageSquareWarning,
  RotateCcw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { CardRarity, ClubSummary, FutCard, LeagueId, LeagueSummary } from '../types/football';
import { FutCardView } from './FutCardView';

interface DatabaseExplorerViewProps {
  cards: FutCard[];
  leagues: LeagueSummary[];
  clubs: ClubSummary[];
  onSelectCard: (card: FutCard) => void;
  onCompareToggle: (card: FutCard, e: React.MouseEvent) => void;
  comparedIds: Set<string>;
  favoriteCardIds?: Set<string>;
}

type SortKey =
  | 'ovr_desc'
  | 'form_desc'
  | 'delta_desc'
  | 'delta_asc'
  | 'goals_desc'
  | 'assists_desc'
  | 'yc_desc'
  | 'rc_desc'
  | 's1_desc'
  | 's2_desc'
  | 's3_desc'
  | 's4_desc'
  | 's5_desc'
  | 's6_desc'
  | 'age_asc';

type IntelQuickFilter = 'all' | 'injured' | 'suspended' | 'yellow_warn' | 'conflict';

const PAGE_SIZE = 36;

export const DatabaseExplorerView: React.FC<DatabaseExplorerViewProps> = ({
  cards,
  leagues,
  clubs,
  onSelectCard,
  onCompareToggle,
  comparedIds,
  favoriteCardIds,
}) => {
  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [roleFilter, setRoleFilter] = useState<'all' | 'player' | 'coach'>('all');
  const [leagueFilter, setLeagueFilter] = useState<'all' | LeagueId>('all');
  const [clubFilter, setClubFilter] = useState<string>('all');
  const [posGroupFilter, setPosGroupFilter] = useState<string>('all');
  const [exactPosFilter, setExactPosFilter] = useState<string>('all');
  const [rarityFilter, setRarityFilter] = useState<'all' | CardRarity>('all');
  const [minOvr, setMinOvr] = useState<number>(0);
  const [deltaMode, setDeltaMode] = useState<'all' | 'up' | 'down'>('all');
  const [intelFilter, setIntelFilter] = useState<IntelQuickFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('ovr_desc');
  const [page, setPage] = useState<number>(1);

  const availableClubs = useMemo(() => {
    const filtered =
      leagueFilter === 'all'
        ? clubs
        : clubs.filter((c) => c.leagueId === leagueFilter);
    return [...filtered].sort((a, b) =>
      a.leagueId === b.leagueId ? a.rank - b.rank : a.leagueId.localeCompare(b.leagueId)
    );
  }, [clubs, leagueFilter]);

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    const res = cards.filter((c) => {
      if (onlyFavorites && favoriteCardIds && !favoriteCardIds.has(c.id)) return false;
      if (roleFilter !== 'all' && c.role !== roleFilter) return false;
      if (leagueFilter !== 'all' && c.leagueId !== leagueFilter) return false;
      if (clubFilter !== 'all' && c.clubId !== clubFilter) return false;
      if (posGroupFilter !== 'all' && c.positionGroup !== posGroupFilter) return false;
      if (exactPosFilter !== 'all' && c.position !== exactPosFilter) return false;
      if (rarityFilter !== 'all' && c.rarity !== rarityFilter) return false;
      if (minOvr > 0 && c.ovr < minOvr) return false;
      if (deltaMode === 'up' && c.ovrDelta <= 0) return false;
      if (deltaMode === 'down' && c.ovrDelta >= 0) return false;
      if (intelFilter === 'injured') {
        const av = c.weeklyIntel?.availability;
        if (av !== 'injured' && av !== 'doubtful') return false;
      } else if (intelFilter === 'suspended') {
        if (!c.weeklyIntel?.isSuspended) return false;
      } else if (intelFilter === 'yellow_warn') {
        if (!c.weeklyIntel?.yellowWarning) return false;
      } else if (intelFilter === 'conflict') {
        if (!c.weeklyIntel || c.weeklyIntel.conflictSeverity === 'none') return false;
      }

      if (q) {
        const hay = [
          c.name,
          c.nameZh || '',
          c.shortName,
          c.clubName,
          c.clubNameZh,
          c.nationality,
          c.position,
          c.tacticalStyle || '',
          c.weeklyIntel?.injuryType || '',
          c.weeklyIntel?.suspensionReason || '',
          c.weeklyIntel?.conflictTag || '',
          c.weeklyIntel?.conflictSummary || '',
          ...(c.playStyles || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.sort((a, b) => {
      switch (sortBy) {
        case 'form_desc':
          return b.formScore - a.formScore || b.ovr - a.ovr;
        case 'delta_desc':
          return b.ovrDelta - a.ovrDelta || b.formScore - a.formScore || b.ovr - a.ovr;
        case 'delta_asc':
          return a.ovrDelta - b.ovrDelta || a.formScore - b.formScore;
        case 'goals_desc':
          return (b.playerStats?.goals || 0) - (a.playerStats?.goals || 0) || b.ovr - a.ovr;
        case 'assists_desc':
          return (b.playerStats?.assists || 0) - (a.playerStats?.assists || 0) || b.ovr - a.ovr;
        case 'yc_desc':
          return (
            (b.weeklyIntel?.seasonYellows || 0) - (a.weeklyIntel?.seasonYellows || 0) ||
            b.ovr - a.ovr
          );
        case 'rc_desc':
          return (
            (b.weeklyIntel?.seasonReds || 0) - (a.weeklyIntel?.seasonReds || 0) ||
            (b.weeklyIntel?.seasonYellows || 0) - (a.weeklyIntel?.seasonYellows || 0) ||
            b.ovr - a.ovr
          );
        case 's1_desc':
          return b.attributes.s1 - a.attributes.s1 || b.ovr - a.ovr;
        case 's2_desc':
          return b.attributes.s2 - a.attributes.s2 || b.ovr - a.ovr;
        case 's3_desc':
          return b.attributes.s3 - a.attributes.s3 || b.ovr - a.ovr;
        case 's4_desc':
          return b.attributes.s4 - a.attributes.s4 || b.ovr - a.ovr;
        case 's5_desc':
          return b.attributes.s5 - a.attributes.s5 || b.ovr - a.ovr;
        case 's6_desc':
          return b.attributes.s6 - a.attributes.s6 || b.ovr - a.ovr;
        case 'age_asc':
          return a.age - b.age || b.ovr - a.ovr;
        case 'ovr_desc':
        default:
          return b.ovr - a.ovr || b.formScore - a.formScore;
      }
    });
    return res;
  }, [
    cards,
    query,
    roleFilter,
    leagueFilter,
    clubFilter,
    posGroupFilter,
    exactPosFilter,
    rarityFilter,
    minOvr,
    deltaMode,
    intelFilter,
    sortBy,
    onlyFavorites,
    favoriteCardIds,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredCards.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleCards = useMemo(
    () => filteredCards.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredCards, safePage]
  );

  const resetFilters = () => {
    setQuery('');
    setOnlyFavorites(false);
    setRoleFilter('all');
    setLeagueFilter('all');
    setClubFilter('all');
    setPosGroupFilter('all');
    setExactPosFilter('all');
    setRarityFilter('all');
    setMinOvr(0);
    setDeltaMode('all');
    setIntelFilter('all');
    setSortBy('ovr_desc');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Multi-Dimensional Filter Control Panel */}
      <div className="rounded-2xl bg-slate-900/80 border border-slate-800/90 p-4 sm:p-5 shadow-xl space-y-4">
        {/* Top Row: Search + Role Switcher + Sort + Reset */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="搜索球员/教练中英文名、球队、国籍、技术特点（如：萨拉赫 / 巴塞罗那 / 定位球 / 瓜迪奥拉）..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Role Segment */}
            <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800">
              {[
                { id: 'all', label: '全部角色' },
                { id: 'player', label: '球员卡' },
                { id: 'coach', label: '主帅卡' },
              ].map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRoleFilter(r.id as 'all' | 'player' | 'coach');
                    if (r.id === 'coach') {
                      setPosGroupFilter('all');
                      setExactPosFilter('all');
                    }
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    roleFilter === r.id
                      ? 'bg-amber-400 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {/* Sort Dropdown */}
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as SortKey);
                  setPage(1);
                }}
                className="bg-transparent text-xs font-bold text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="ovr_desc" className="bg-slate-900">按总评 OVR 降序</option>
                <option value="form_desc" className="bg-slate-900">按当月状态指数降序</option>
                <option value="delta_desc" className="bg-slate-900">按本月涨幅 ▲ 降序</option>
                <option value="delta_asc" className="bg-slate-900">按本月跌幅 ▼ 排序</option>
                <option value="goals_desc" className="bg-slate-900">按本月进球数降序</option>
                <option value="assists_desc" className="bg-slate-900">按本月助攻数降序</option>
                <option value="yc_desc" className="bg-slate-900">按本赛季累计黄牌数降序</option>
                <option value="rc_desc" className="bg-slate-900">按本赛季累计红牌数降序</option>
                <option value="s1_desc" className="bg-slate-900">按速度 PAC / 扑救 / 战术降序</option>
                <option value="s2_desc" className="bg-slate-900">按射门 SHO / 手型 / 进攻降序</option>
                <option value="s3_desc" className="bg-slate-900">按传球 PAS / 开球 / 防线降序</option>
                <option value="s4_desc" className="bg-slate-900">按盘带 DRI / 反应 / 管理降序</option>
                <option value="s5_desc" className="bg-slate-900">按防守 DEF / 速度 / 临场降序</option>
                <option value="s6_desc" className="bg-slate-900">按身体 PHY / 站位 / 培养降序</option>
                <option value="age_asc" className="bg-slate-900">按年龄由小到大（新星优先）</option>
              </select>
            </div>

            {favoriteCardIds && (
              <button
                type="button"
                onClick={() => {
                  setOnlyFavorites((v) => !v);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                  onlyFavorites
                    ? 'bg-rose-500/20 border-rose-400 text-rose-300'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${onlyFavorites ? 'fill-rose-400 text-rose-400' : ''}`} />
                我的收藏 ({favoriteCardIds.size})
              </button>
            )}

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
        </div>

        {/* Second Row: Leagues + Club Select + Rarity + Position */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* League Selector */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              五大联赛筛选
            </label>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => {
                  setLeagueFilter('all');
                  setClubFilter('all');
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                  leagueFilter === 'all'
                    ? 'bg-amber-400/20 border-amber-400 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                全部
              </button>
              {leagues.map((lg) => (
                <button
                  key={lg.id}
                  type="button"
                  onClick={() => {
                    setLeagueFilter(lg.id);
                    setClubFilter('all');
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                    leagueFilter === lg.id
                      ? 'bg-amber-400/20 border-amber-400 text-amber-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lg.name}
                </button>
              ))}
            </div>
          </div>

          {/* Club Dropdown */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              俱乐部 ({availableClubs.length} 支球队)
            </label>
            <select
              value={clubFilter}
              onChange={(e) => {
                setClubFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-amber-400"
            >
              <option value="all">全部俱乐部 ({availableClubs.length}队)</option>
              {availableClubs.map((c) => (
                <option key={c.id} value={c.id}>
                  [{c.leagueName} #{c.rank}] {c.nameZh} ({c.name}) · 均评{c.avgSquadOvr}
                </option>
              ))}
            </select>
          </div>

          {/* Card Rarity Dropdown */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              FIFA 卡面稀有度
            </label>
            <select
              value={rarityFilter}
              onChange={(e) => {
                setRarityFilter(e.target.value as 'all' | CardRarity);
                setPage(1);
              }}
              className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-amber-400"
            >
              <option value="all">全部卡种</option>
              <option value="potm">★ POTM 月度最佳紫金特卡</option>
              <option value="totw">◆ TOTW 月度状态黑金卡</option>
              <option value="gold_rare">闪金球员卡 (OVR 82+)</option>
              <option value="gold_common">普通金卡 (OVR 75-81)</option>
              <option value="silver_rare">闪银球员卡 (OVR 65-74)</option>
              <option value="bronze_rare">铜卡球员 (OVR &lt;65)</option>
              <option value="coach_elite">传奇名帅卡 (OVR 84+)</option>
              <option value="coach_pro">职业主帅卡</option>
            </select>
          </div>

          {/* Position Selector */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              场上位置 / 职能
            </label>
            <div className="flex gap-1.5">
              <select
                value={posGroupFilter}
                onChange={(e) => {
                  setPosGroupFilter(e.target.value);
                  setExactPosFilter('all');
                  setPage(1);
                }}
                className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-amber-400"
              >
                <option value="all">全部位置线</option>
                <option value="FWD">锋线 FWD</option>
                <option value="MID">中场 MID</option>
                <option value="DEF">后防 DEF</option>
                <option value="GK">门将 GK</option>
                <option value="COACH">主教练 MGR</option>
              </select>

              <select
                value={exactPosFilter}
                onChange={(e) => {
                  setExactPosFilter(e.target.value);
                  setPage(1);
                }}
                className="w-24 px-2 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-amber-400"
              >
                <option value="all">细分位置</option>
                {['ST', 'CF', 'RW', 'LW', 'CAM', 'CM', 'CDM', 'RM', 'LM', 'CB', 'RB', 'LB', 'GK', 'MGR'].map(
                  (p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>
        </div>

        {/* Third Row: Quick Filter Chips (OVR threshold & Monthly Delta) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 mr-1">
              <Filter className="w-3 h-3" /> 快捷筛选:
            </span>

            {[
              { label: '全部总评', val: 0 },
              { label: '88+ 巨星', val: 88 },
              { label: '84+ 球星', val: 84 },
              { label: '80+ 主力', val: 80 },
            ].map((chip) => (
              <button
                key={chip.val}
                type="button"
                onClick={() => {
                  setMinOvr(chip.val);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                  minOvr === chip.val
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {chip.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                setDeltaMode(deltaMode === 'up' ? 'all' : 'up');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                deltaMode === 'up'
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-emerald-300'
              }`}
            >
              <TrendingUp className="w-3 h-3" /> 本月涨分卡
            </button>

            <button
              type="button"
              onClick={() => {
                setDeltaMode(deltaMode === 'down' ? 'all' : 'down');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                deltaMode === 'down'
                  ? 'bg-rose-500/20 border-rose-400 text-rose-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-rose-300'
              }`}
            >
              <TrendingDown className="w-3 h-3" /> 本月跌分卡
            </button>

            <button
              type="button"
              onClick={() => {
                setRarityFilter(rarityFilter === 'potm' ? 'all' : 'potm');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                rarityFilter === 'potm'
                  ? 'bg-fuchsia-500/25 border-fuchsia-400 text-fuchsia-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-fuchsia-300'
              }`}
            >
              <Sparkles className="w-3 h-3" /> 仅看月度最佳 POTM
            </button>

            <button
              type="button"
              onClick={() => {
                setIntelFilter(intelFilter === 'injured' ? 'all' : 'injured');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                intelFilter === 'injured'
                  ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-rose-300'
              }`}
            >
              <HeartPulse className="w-3 h-3" /> 当前伤缺/存疑
            </button>

            <button
              type="button"
              onClick={() => {
                setIntelFilter(intelFilter === 'suspended' ? 'all' : 'suspended');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                intelFilter === 'suspended'
                  ? 'bg-red-600/25 border-red-400 text-red-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-red-300'
              }`}
            >
              <Ban className="w-3 h-3" /> 本轮禁赛
            </button>

            <button
              type="button"
              onClick={() => {
                setIntelFilter(intelFilter === 'yellow_warn' ? 'all' : 'yellow_warn');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                intelFilter === 'yellow_warn'
                  ? 'bg-yellow-400/25 border-yellow-300 text-yellow-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-yellow-300'
              }`}
            >
              <AlertTriangle className="w-3 h-3" /> 黄牌停赛预警
            </button>

            <button
              type="button"
              onClick={() => {
                setIntelFilter(intelFilter === 'conflict' ? 'all' : 'conflict');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                intelFilter === 'conflict'
                  ? 'bg-orange-500/25 border-orange-400 text-orange-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-orange-300'
              }`}
            >
              <MessageSquareWarning className="w-3 h-3" /> 队内矛盾/风波
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Users className="w-3.5 h-3.5 text-amber-400" />
            <span>
              共匹配 <strong className="text-white">{filteredCards.length}</strong> 张角色卡（第{' '}
              {safePage}/{totalPages} 页）
            </span>
          </div>
        </div>
      </div>

      {/* FIFA Cards Responsive Grid */}
      {visibleCards.length === 0 ? (
        <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-12 text-center">
          <p className="text-slate-300 font-semibold">未找到符合当前筛选条件的角色卡片</p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-3 px-4 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
          >
            清除筛选条件
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 min-[460px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-y-7 gap-x-4 justify-items-center pt-2">
          {visibleCards.map((card) => (
            <FutCardView
              key={card.id}
              card={card}
              size="md"
              onClick={onSelectCard}
              onCompareToggle={onCompareToggle}
              isCompared={comparedIds.has(card.id)}
            />
          ))}
        </div>
      )}

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 pt-4 pb-6">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => {
              setPage((p) => Math.max(1, p - 1));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-bold text-slate-200 hover:border-amber-400 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" /> 上一页
          </button>

          <span className="px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-amber-300">
            {safePage} / {totalPages}
          </span>

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => {
              setPage((p) => Math.min(totalPages, p + 1));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-bold text-slate-200 hover:border-amber-400 disabled:opacity-40 cursor-pointer"
          >
            下一页 <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
