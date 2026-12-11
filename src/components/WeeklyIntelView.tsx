import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ExternalLink,
  HeartPulse,
  MessageSquareWarning,
  Search,
  Shield,
  Siren,
} from 'lucide-react';
import {
  ClubSummary,
  FutCard,
  LeagueId,
  LeagueSummary,
  WeeklyIntelMeta,
} from '../types/football';
import { formatShortBilingualName } from '../utils/nameFormat';
import { FutCardView } from './FutCardView';

interface WeeklyIntelViewProps {
  weeklyMeta?: WeeklyIntelMeta | null;
  cards: FutCard[];
  clubs: ClubSummary[];
  leagues: LeagueSummary[];
  onSelectCard: (card: FutCard) => void;
  onCompareToggle: (card: FutCard, e: React.MouseEvent) => void;
  comparedIds: Set<string>;
  onJumpToClub: (clubId: string) => void;
}

type IntelSection = 'all' | 'conflicts' | 'suspensions' | 'injuries';

export const WeeklyIntelView: React.FC<WeeklyIntelViewProps> = ({
  weeklyMeta,
  cards,
  clubs,
  leagues,
  onSelectCard,
  onCompareToggle,
  comparedIds,
  onJumpToClub,
}) => {
  const [leagueFilter, setLeagueFilter] = useState<'all' | LeagueId>('all');
  const [section, setSection] = useState<IntelSection>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllHarmonyClubs, setShowAllHarmonyClubs] = useState(false);
  const [injuryShowAll, setInjuryShowAll] = useState(false);

  const q = searchQuery.trim().toLowerCase();

  const coachByClub = useMemo(() => {
    const map = new Map<string, FutCard>();
    for (const c of cards) {
      if (c.role === 'coach') map.set(c.clubId, c);
    }
    return map;
  }, [cards]);

  const scopedPlayers = useMemo(() => {
    return cards.filter((c) => {
      if (c.role !== 'player') return false;
      if (leagueFilter !== 'all' && c.leagueId !== leagueFilter) return false;
      if (q) {
        const hay = [
          c.name,
          c.nameZh || '',
          c.shortName,
          c.clubName,
          c.clubNameZh,
          c.weeklyIntel?.injuryType || '',
          c.weeklyIntel?.suspensionReason || '',
          c.weeklyIntel?.conflictSummary || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cards, leagueFilter, q]);

  const conflictClubs = useMemo(() => {
    const rankMap = { conflict: 3, tension: 2, rumor: 1, none: 0 };
    return clubs
      .filter((cl) => (leagueFilter === 'all' ? true : cl.leagueId === leagueFilter))
      .filter((cl) => {
        const sev = cl.weeklyIntel?.conflictSeverity || 'none';
        if (!showAllHarmonyClubs && sev === 'none') return false;
        if (q) {
          const hay = [
            cl.name,
            cl.nameZh,
            cl.coachName,
            cl.weeklyIntel?.harmonyLabel || '',
            ...(cl.weeklyIntel?.conflictNews.map((n) => n.title) || []),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const sa = rankMap[a.weeklyIntel?.conflictSeverity || 'none'];
        const sb = rankMap[b.weeklyIntel?.conflictSeverity || 'none'];
        return (
          sb - sa ||
          (b.weeklyIntel?.conflictNews.length || 0) - (a.weeklyIntel?.conflictNews.length || 0) ||
          b.avgSquadOvr - a.avgSquadOvr
        );
      });
  }, [clubs, leagueFilter, showAllHarmonyClubs, q]);

  const suspendedPlayers = useMemo(
    () =>
      scopedPlayers
        .filter((p) => p.weeklyIntel?.isSuspended)
        .sort((a, b) => b.ovr - a.ovr),
    [scopedPlayers]
  );

  const yellowWarningPlayers = useMemo(
    () =>
      scopedPlayers
        .filter((p) => p.weeklyIntel?.yellowWarning && !p.weeklyIntel?.isSuspended)
        .sort(
          (a, b) =>
            (b.weeklyIntel?.seasonYellows || 0) - (a.weeklyIntel?.seasonYellows || 0) ||
            b.ovr - a.ovr
        ),
    [scopedPlayers]
  );

  const injuredPlayers = useMemo(
    () =>
      scopedPlayers
        .filter(
          (p) =>
            p.weeklyIntel?.availability === 'injured' ||
            p.weeklyIntel?.availability === 'doubtful'
        )
        .sort((a, b) => {
          const aInj = a.weeklyIntel?.availability === 'injured' ? 1 : 0;
          const bInj = b.weeklyIntel?.availability === 'injured' ? 1 : 0;
          return b.ovr - a.ovr || bInj - aInj;
        }),
    [scopedPlayers]
  );

  const visibleInjured = injuryShowAll ? injuredPlayers.slice(0, 72) : injuredPlayers.slice(0, 18);

  return (
    <div className="space-y-7">
      {/* Top Weekly Intelligence Header & KPIs */}
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-[#0d1526] to-slate-950 border border-slate-800 p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-xs font-extrabold text-rose-300">
                <Siren className="w-3.5 h-3.5" />
                每周实时情报追踪
              </span>
              {weeklyMeta && (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-xs font-bold text-amber-300">
                  {weeklyMeta.weekLabel}
                </span>
              )}
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white">
              五大联赛每周球员伤病 · 禁赛红黄牌 · 队内更衣室矛盾情报中心
            </h2>
            <p className="text-xs text-slate-400">
              每周自动抓取 96 支俱乐部最新伤病复出表、联赛累积红黄牌与停赛预警，以及将帅失和、更衣室风波与帅位危机报道，并实时同步至每张球员卡与主教练卡。
            </p>
          </div>

          {/* KPI Summary Boxes */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
            {[
              {
                label: '确认伤缺球员',
                val: weeklyMeta?.totalInjured ?? injuredPlayers.length,
                sub: `另有 ${weeklyMeta?.totalDoubtful ?? 0} 人存疑`,
                cls: 'text-rose-400 border-rose-500/30 bg-rose-950/20',
              },
              {
                label: '本轮禁赛停赛',
                val: weeklyMeta?.totalSuspended ?? suspendedPlayers.length,
                sub: '直红 / 累积黄牌',
                cls: 'text-red-400 border-red-500/30 bg-red-950/20',
              },
              {
                label: '差1黄停赛预警',
                val: weeklyMeta?.totalYellowWarning ?? yellowWarningPlayers.length,
                sub: '4黄 / 9黄临界点',
                cls: 'text-yellow-300 border-yellow-400/30 bg-yellow-950/20',
              },
              {
                label: '更衣室/帅位风波',
                val: `${weeklyMeta?.conflictClubsCount ?? conflictClubs.length} 队`,
                sub: `${weeklyMeta?.conflictItemsCount ?? 0} 条矛盾动态`,
                cls: 'text-orange-300 border-orange-400/30 bg-orange-950/20',
              },
            ].map((k) => (
              <div
                key={k.label}
                className={`rounded-xl border px-3.5 py-2.5 text-center ${k.cls}`}
              >
                <div className="text-[11px] text-slate-300 font-semibold">{k.label}</div>
                <div className="font-fut text-2xl font-bold leading-tight mt-0.5">{k.val}</div>
                <div className="text-[10px] text-slate-400">{k.sub}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Filter Controls: League + Section + Search */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLeagueFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                leagueFilter === 'all'
                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                  : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
              }`}
            >
              全部五大联赛
            </button>
            {leagues.map((lg) => (
              <button
                key={lg.id}
                type="button"
                onClick={() => setLeagueFilter(lg.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  leagueFilter === lg.id
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                }`}
              >
                {lg.name}
              </button>
            ))}

            <span className="mx-1 text-slate-700 hidden sm:inline">|</span>

            {[
              { id: 'all', label: '全部情报' },
              { id: 'conflicts', label: '⚡ 队内矛盾与更衣室' },
              { id: 'suspensions', label: '🟥 禁赛与红黄牌预警' },
              { id: 'injuries', label: '🏥 球员伤病名单' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id as IntelSection)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  section === tab.id
                    ? 'bg-sky-500/20 text-sky-300 border-sky-400'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索球队、球员、伤病类型或更衣室风波..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>
        </div>
      </div>

      {/* SECTION 1: Internal Squad / Dressing-Room Conflict & Coaching Pressure Radar */}
      {(section === 'all' || section === 'conflicts') && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquareWarning className="w-5 h-5 text-orange-400" />
              <h3 className="text-base sm:text-lg font-extrabold text-white">
                队内是否有矛盾 · 更衣室暗流与主帅帅位风波 ({conflictClubs.length} 支俱乐部)
              </h3>
            </div>

            <button
              type="button"
              onClick={() => setShowAllHarmonyClubs((v) => !v)}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
            >
              {showAllHarmonyClubs ? '仅看有风波/矛盾报道的球队' : '查看全部 96 队更衣室稳定状态'}
            </button>
          </div>

          {conflictClubs.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-8 text-center text-xs text-slate-400">
              当前筛选范围内暂无队内矛盾或更衣室冲突报道，各队更衣室秩序平稳。
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {conflictClubs.map((cl) => {
                const cwi = cl.weeklyIntel;
                const coachCard = coachByClub.get(cl.id);
                const sev = cwi?.conflictSeverity || 'none';
                const badgeCls =
                  sev === 'conflict'
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                    : sev === 'tension'
                    ? 'bg-orange-500/20 border-orange-400/50 text-orange-300'
                    : sev === 'rumor'
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                    : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';

                return (
                  <div
                    key={cl.id}
                    className="rounded-2xl bg-slate-900/85 border border-slate-800 hover:border-slate-700 p-4 flex flex-col justify-between gap-3 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {cl.logo ? (
                            <img src={cl.logo} alt={cl.nameZh} className="w-10 h-10 object-contain shrink-0" />
                          ) : (
                            <Shield className="w-9 h-9 text-slate-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-base font-extrabold text-white truncate">
                                {cl.nameZh}
                              </span>
                              <span className="text-xs text-slate-400">
                                {cl.leagueName} #{cl.rank}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${badgeCls}`}
                              >
                                {cwi?.harmonyLabel || '更衣室稳定'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5">
                              主教练:{' '}
                              <button
                                type="button"
                                onClick={() => coachCard && onSelectCard(coachCard)}
                                className="text-sky-300 hover:underline font-bold cursor-pointer"
                              >
                                {coachCard ? formatShortBilingualName(coachCard) : cl.coachName}
                                {coachCard ? ` (OVR ${coachCard.ovr} · 管理 ${coachCard.attributes.s4})` : ''}
                              </button>
                              {' · '}伤缺 {cwi?.injuredCount || 0}人 / 禁赛 {cwi?.suspendedCount || 0}人
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onJumpToClub(cl.id)}
                          className="shrink-0 px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-amber-300 cursor-pointer"
                        >
                          球队战术板 →
                        </button>
                      </div>

                      {cwi?.conflictNews && cwi.conflictNews.length > 0 ? (
                        <div className="space-y-2 rounded-xl bg-slate-950/80 border border-slate-800/90 p-3">
                          {cwi.conflictNews.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-start justify-between gap-2 border-b border-slate-800/60 last:border-0 pb-2 last:pb-0"
                            >
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                      item.severity === 'conflict'
                                        ? 'bg-rose-500/25 text-rose-300'
                                        : item.severity === 'tension'
                                        ? 'bg-orange-500/25 text-orange-300'
                                        : 'bg-amber-500/20 text-amber-300'
                                    }`}
                                  >
                                    {item.categoryLabel}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-100 leading-snug">
                                    {item.title}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                  <span>
                                    {item.source} · {item.date}
                                  </span>
                                  {item.involvedNames && item.involvedNames.length > 0 && (
                                    <span className="text-amber-300 font-semibold">
                                      涉及球员: {item.involvedNames.join('、')}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {item.url && (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="shrink-0 p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-amber-300"
                                  title="阅读新闻来源"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-xs text-emerald-300/90 bg-emerald-950/20 border border-emerald-500/20 rounded-xl px-3 py-2">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{cwi?.conflictSummary || '近期更衣室秩序良好，暂无内部矛盾报道。'}</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: Suspended Players & 1-Yellow-Away Tightrope Watch */}
      {(section === 'all' || section === 'suspensions') && (
        <section className="space-y-5">
          {/* 2A. Active Suspensions */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Ban className="w-5 h-5 text-red-400" />
                <h3 className="text-base sm:text-lg font-extrabold text-white">
                  本轮禁赛停赛球员卡 ({suspendedPlayers.length} 人)
                </h3>
              </div>
              <span className="text-xs text-slate-400">包含直红、两黄变一红及累积 5/10 黄自动停赛</span>
            </div>

            {suspendedPlayers.length === 0 ? (
              <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-6 text-center text-xs text-slate-400">
                当前筛选范围暂无本轮停赛球员
              </div>
            ) : (
              <div className="grid grid-cols-1 min-[460px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-y-6 gap-x-4 justify-items-center rounded-2xl bg-red-950/15 border border-red-500/25 p-5">
                {suspendedPlayers.map((p) => (
                  <div key={p.id} className="flex flex-col items-center gap-1.5">
                    <FutCardView
                      card={p}
                      size="md"
                      onClick={onSelectCard}
                      onCompareToggle={onCompareToggle}
                      isCompared={comparedIds.has(p.id)}
                    />
                    <span className="px-2 py-0.5 rounded-md bg-red-500/20 border border-red-500/40 text-[11px] font-bold text-red-200 text-center max-w-[205px] truncate">
                      {p.weeklyIntel?.suspensionReason || '本轮停赛'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2B. Yellow-Card Suspension Tightrope (1 Yellow Away) */}
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-yellow-400" />
                <h3 className="text-base font-extrabold text-white">
                  身背红黄牌 · 差 1 张黄牌自动停赛预警榜 ({yellowWarningPlayers.length} 人)
                </h3>
              </div>
              <span className="text-xs text-slate-400">
                五大联赛统一执行累积 5 黄 / 10 黄（意甲 5/10/14 黄）停赛规则
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {yellowWarningPlayers.slice(0, 24).map((p) => (
                <div
                  key={p.id}
                  onClick={() => onSelectCard(p)}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/80 hover:bg-slate-800/80 border border-slate-800 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {p.clubLogo && (
                      <img src={p.clubLogo} alt="" className="w-6 h-6 object-contain shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {formatShortBilingualName(p)}{' '}
                        <span className="text-slate-400 font-normal">· {p.position}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {p.leagueName} · {p.clubNameZh}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-yellow-400/20 border border-yellow-400/45 text-[11px] font-extrabold text-yellow-300">
                      <span className="inline-block w-2 h-3 rounded-[1.5px] bg-yellow-400" />
                      {p.weeklyIntel?.seasonYellows}黄 · 差1停赛
                    </span>
                    <span className="font-fut text-lg font-bold text-amber-300 w-6 text-right">
                      {p.ovr}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* SECTION 3: Live Injured & Doubtful Players Showcase */}
      {(section === 'all' || section === 'injuries') && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HeartPulse className="w-5 h-5 text-rose-400" />
              <h3 className="text-base sm:text-lg font-extrabold text-white">
                五大联赛实时伤病与出战存疑角色卡 ({injuredPlayers.length} 人)
              </h3>
            </div>
            {injuredPlayers.length > 18 && (
              <button
                type="button"
                onClick={() => setInjuryShowAll((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-amber-300 cursor-pointer"
              >
                {injuryShowAll ? '收起仅看前 18 位高评球星' : `展开查看更多伤停球员 (共 ${injuredPlayers.length} 人)`}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 min-[460px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-y-7 gap-x-4 justify-items-center">
            {visibleInjured.map((p) => (
              <div key={p.id} className="flex flex-col items-center gap-1.5">
                <FutCardView
                  card={p}
                  size="md"
                  onClick={onSelectCard}
                  onCompareToggle={onCompareToggle}
                  isCompared={comparedIds.has(p.id)}
                />
                <div className="text-center max-w-[208px] space-y-0.5">
                  <div
                    className={`text-[11px] font-bold truncate ${
                      p.weeklyIntel?.availability === 'injured'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {p.weeklyIntel?.injuryType || '伤情观察'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {p.weeklyIntel?.expectedReturn
                      ? `预计复出: ${p.weeklyIntel.expectedReturn}`
                      : p.weeklyIntel?.injurySince
                      ? `伤停自: ${p.weeklyIntel.injurySince}`
                      : '复出时间待定'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
