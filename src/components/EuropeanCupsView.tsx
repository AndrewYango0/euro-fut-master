import React, { useMemo, useState } from 'react';
import {
  Bot,
  Calendar,
  ExternalLink,
  Flame,
  Globe2,
  ListOrdered,
  Lock,
  Search,
  Shield,
  Sparkles,
  Star,
  Swords,
  Trophy,
} from 'lucide-react';
import {
  EuroCompetitionId,
  EuroCupMatch,
  EuroCupsDataset,
} from '../types/football';

interface EuropeanCupsViewProps {
  euroCups: EuroCupsDataset | null;
  favoriteClubIds: Set<string>;
  onJumpToClub: (clubId: string) => void;
  onAskAgent: (prompt: string) => void;
}

const COMP_TABS: {
  id: EuroCompetitionId;
  label: string;
  short: string;
  badgeCls: string;
}[] = [
  {
    id: 'uefa.champions',
    label: '🏆 欧冠联赛 (UCL)',
    short: 'UCL',
    badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-400/40',
  },
  {
    id: 'uefa.europa',
    label: '🔶 欧联杯 (UEL)',
    short: 'UEL',
    badgeCls: 'bg-amber-400/15 text-amber-300 border-amber-400/40',
  },
  {
    id: 'uefa.europa.conf',
    label: '🟢 欧协联 (UECL)',
    short: 'UECL',
    badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
  },
];

export const EuropeanCupsView: React.FC<EuropeanCupsViewProps> = ({
  euroCups,
  favoriteClubIds,
  onJumpToClub,
  onAskAgent,
}) => {
  const [compId, setCompId] = useState<EuroCompetitionId>('uefa.champions');
  const [subMode, setSubMode] = useState<'fixtures' | 'standings'>('fixtures');
  const [statusFilter, setStatusFilter] = useState<'pre' | 'post' | 'all'>('pre');
  const [onlyTop5, setOnlyTop5] = useState<boolean>(false);
  const [onlyFavorites, setOnlyFavorites] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');

  const compSummary = euroCups?.competitions[compId] ?? null;

  const compMatches = useMemo(() => {
    if (!euroCups) return [];
    return euroCups.matches.filter((m) => m.competitionId === compId);
  }, [euroCups, compId]);

  const counts = useMemo(() => {
    let pre = 0;
    let post = 0;
    for (const m of compMatches) {
      if (m.status === 'pre' || m.status === 'in') pre++;
      else post++;
    }
    return { pre, post, all: compMatches.length };
  }, [compMatches]);

  // If a competition happens to have 0 upcoming matches, fall back cleanly when rendering
  const effectiveStatus =
    statusFilter === 'pre' && counts.pre === 0 && counts.post > 0 ? 'post' : statusFilter;

  const filteredMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = compMatches.filter((m) => {
      if (effectiveStatus === 'pre' && m.status === 'post') return false;
      if (effectiveStatus === 'post' && m.status !== 'post') return false;
      if (onlyTop5 && !m.hasTop5Club) return false;
      if (onlyFavorites) {
        const hFav = m.home.top5ClubId ? favoriteClubIds.has(m.home.top5ClubId) : false;
        const aFav = m.away.top5ClubId ? favoriteClubIds.has(m.away.top5ClubId) : false;
        if (!hFav && !aFav) return false;
      }
      if (q) {
        const hay = `${m.home.nameZh} ${m.home.nameEn} ${m.home.leagueTag} ${m.away.nameZh} ${m.away.nameEn} ${m.away.leagueTag} ${m.dateBj}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (effectiveStatus === 'post') {
      return [...list].sort((a, b) => b.kickoffUtc.localeCompare(a.kickoffUtc));
    }
    return [...list].sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc));
  }, [compMatches, effectiveStatus, onlyTop5, onlyFavorites, favoriteClubIds, query]);

  if (!euroCups) {
    return (
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-10 text-center space-y-2">
        <Globe2 className="w-8 h-8 text-amber-400 mx-auto" />
        <h3 className="text-sm font-extrabold text-white">正在加载欧洲洲际杯赛数据中心...</h3>
        <p className="text-xs text-slate-400">
          如首次访问未同步，请刷新页面或运行 <code className="font-mono">pnpm run generate:euro</code>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Hero Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-[#10192e] to-slate-900 border border-sky-400/30 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 text-[11px] font-extrabold">
                <Globe2 className="w-3.5 h-3.5" />
                UEFA 欧洲三大杯跨联赛量化引擎
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-[11px] font-extrabold">
                <Lock className="w-3 h-3" />
                赛前胜率硬锁定快照 · 零赛后篡改
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-400" />
              欧冠 / 欧联杯 / 欧协联 · 跨联赛焦点战与 36 队瑞士轮积分榜
            </h2>
            <p className="text-xs text-slate-400">
              基于五大联赛 11v11 实盘球员卡库战力锚点与欧洲主流次级联赛系数校准，支持单场 Dixon-Coles 泊松胜率、两回合淘汰赛晋级率及瑞士轮晋级分区实时追踪。
            </p>
          </div>

          {/* Global KPI Pills */}
          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            <div className="rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] font-bold text-slate-400">欧战总收录</div>
              <div className="text-lg font-fut font-extrabold text-white">
                {euroCups.totalMatches}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] font-bold text-slate-400">已完场交锋</div>
              <div className="text-lg font-fut font-extrabold text-emerald-400">
                {euroCups.completedCount}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] font-bold text-slate-400">待赛焦点战</div>
              <div className="text-lg font-fut font-extrabold text-amber-300">
                {euroCups.upcomingCount}
              </div>
            </div>
          </div>
        </div>

        {/* Competition Tabs + Sub-mode Switcher */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            {COMP_TABS.map((c) => {
              const summary = euroCups.competitions[c.id];
              const active = compId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCompId(c.id)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold border cursor-pointer transition-all ${
                    active
                      ? 'bg-amber-400 text-slate-950 border-amber-400 shadow'
                      : 'bg-slate-950 text-slate-200 border-slate-800 hover:border-amber-400/40'
                  }`}
                >
                  <span>{c.label}</span>
                  {summary && (
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                        active ? 'bg-slate-950/15 text-slate-950' : 'bg-slate-900 text-slate-400'
                      }`}
                    >
                      {summary.totalMatches}场
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800 self-start md:self-auto">
            <button
              type="button"
              onClick={() => setSubMode('fixtures')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                subMode === 'fixtures'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Swords className="w-3.5 h-3.5" />
              跨联赛对阵 & 两回合晋级率
            </button>
            <button
              type="button"
              onClick={() => setSubMode('standings')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                subMode === 'standings'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              36 队瑞士轮积分榜
            </button>
          </div>
        </div>
      </div>

      {/* SUB-MODE A: Cross-League Fixtures & Two-Leg Advancement */}
      {subMode === 'fixtures' && (
        <div className="space-y-4">
          {/* Filter Toolbar */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'pre', label: `待赛焦点 (${counts.pre})` },
                { id: 'post', label: `完场赛果 (${counts.post})` },
                { id: 'all', label: `全部 (${counts.all})` },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id as 'pre' | 'post' | 'all')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                    effectiveStatus === st.id
                      ? 'bg-amber-400 text-slate-950 border-amber-400'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                  }`}
                >
                  {st.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setOnlyTop5((v) => !v)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                  onlyTop5
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/50'
                    : 'bg-slate-950 text-slate-300 border-slate-800'
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                仅五大联赛参战
              </button>

              {favoriteClubIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyFavorites((v) => !v)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                    onlyFavorites
                      ? 'bg-amber-400/20 text-amber-300 border-amber-400/50'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                  }`}
                >
                  <Star className="w-3.5 h-3.5" />
                  仅我的主队
                </button>
              )}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜皇马、拜仁、阿森纳、葡超..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500"
              />
            </div>
          </div>

          {filteredMatches.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 py-12 text-center text-xs text-slate-400">
              当前筛选条件下暂无欧战赛事，请切换「待赛 / 完场」或清空搜索词。
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {filteredMatches.slice(0, 48).map((m) => (
                <EuroMatchCard
                  key={m.id}
                  match={m}
                  onJumpToClub={onJumpToClub}
                  onAskAgent={onAskAgent}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-MODE B: 36-Club Swiss-Phase Standings */}
      {subMode === 'standings' && compSummary && (
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-400" />
                {compSummary.fullName} · 瑞士轮联赛阶段积分榜 ({compSummary.standings.length} 队)
              </h3>
              <p className="text-[11px] text-slate-400">
                前 8 名直通 16 强淘汰赛；第 9–24 名进入两回合淘汰赛附加赛；第 25 名及以后直接淘汰出局。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                1–8 直通16强
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-400/30">
                9–24 附加赛区
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-400/30">
                25+ 淘汰区
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                  <th className="text-left py-2.5 px-2">排名 / 分区</th>
                  <th className="text-left py-2.5 px-2">俱乐部 & 所属联赛</th>
                  <th className="text-center py-2.5 px-2">战力OVR</th>
                  <th className="text-center py-2.5 px-2">赛</th>
                  <th className="text-center py-2.5 px-2">胜/平/负</th>
                  <th className="text-center py-2.5 px-2">进/失</th>
                  <th className="text-center py-2.5 px-2">净胜</th>
                  <th className="text-center py-2.5 px-2">积分</th>
                  <th className="text-left py-2.5 px-2">近况</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {compSummary.standings.map((row) => {
                  const zoneBadge =
                    row.zoneTone === 'emerald'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                      : row.zoneTone === 'sky'
                      ? 'bg-sky-500/15 text-sky-300 border-sky-400/30'
                      : 'bg-rose-500/15 text-rose-300 border-rose-400/30';
                  return (
                    <tr key={row.teamKey} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-950 border border-slate-800 font-fut font-bold text-white mr-1.5">
                          {row.rank}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${zoneBadge}`}
                        >
                          {row.zone}
                        </span>
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-2">
                          {row.logo ? (
                            <img
                              src={row.logo}
                              alt={row.nameZh}
                              className="w-5 h-5 object-contain shrink-0"
                            />
                          ) : (
                            <Shield className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <span className="font-extrabold text-white">{row.nameZh}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              row.isTop5
                                ? 'bg-amber-400/15 text-amber-300'
                                : 'bg-slate-950 text-slate-400 border border-slate-800'
                            }`}
                          >
                            {row.leagueTag}
                          </span>
                          {row.top5ClubId && (
                            <button
                              type="button"
                              onClick={() => onJumpToClub(row.top5ClubId!)}
                              className="inline-flex items-center gap-0.5 text-[10px] font-bold text-sky-400 hover:underline cursor-pointer"
                            >
                              战术板
                              <ExternalLink className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center font-fut font-bold text-amber-300">
                        {row.ovr}
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono text-slate-300">
                        {row.played}
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono text-slate-300">
                        {row.wins}/{row.draws}/{row.losses}
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono text-slate-300">
                        {row.gf}:{row.ga}
                      </td>
                      <td
                        className={`py-2.5 px-2 text-center font-mono font-bold ${
                          row.gd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {row.gd >= 0 ? `+${row.gd}` : row.gd}
                      </td>
                      <td className="py-2.5 px-2 text-center font-fut text-sm font-extrabold text-white">
                        {row.points}
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-1">
                          {row.recent.map((r, idx) => (
                            <span
                              key={idx}
                              className={`w-4 h-4 rounded flex items-center justify-center text-[10px] font-extrabold ${
                                r === 'W'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : r === 'D'
                                  ? 'bg-amber-400/20 text-amber-300'
                                  : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

interface EuroMatchCardProps {
  match: EuroCupMatch;
  onJumpToClub: (clubId: string) => void;
  onAskAgent: (prompt: string) => void;
}

const EuroMatchCard: React.FC<EuroMatchCardProps> = ({
  match: m,
  onJumpToClub,
  onAskAgent,
}) => {
  const p = m.prediction;
  const isPost = m.status === 'post';
  const actualCode =
    isPost && m.homeScore !== null && m.awayScore !== null
      ? m.homeScore > m.awayScore
        ? '3'
        : m.homeScore < m.awayScore
        ? '0'
        : '1'
      : null;
  const hit = actualCode ? p.pickCode.split('/').includes(actualCode) : null;

  return (
    <div className="rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-sky-400/40 p-4 space-y-3.5 transition-all">
      {/* Card Top Meta */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 text-slate-400">
          <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 font-extrabold">
            {m.competitionName}
          </span>
          <span className="inline-flex items-center gap-1 font-mono">
            <Calendar className="w-3 h-3" />
            {m.dateBj} {m.timeBj}
          </span>
          {m.bothTop5Clubs && (
            <span className="px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 font-bold">
              五大联赛强强对话
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isPost ? (
            <span
              className={`px-2 py-0.5 rounded-md font-extrabold ${
                hit
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              完场 {hit ? '· AI命中' : ''}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 text-amber-300 font-extrabold">
              <Lock className="w-3 h-3" />
              赛前锁定快照
            </span>
          )}
        </div>
      </div>

      {/* Teams & Score/Odds Row */}
      <div className="grid grid-cols-11 items-center gap-2 rounded-xl bg-slate-950 border border-slate-800 p-3">
        {/* Home */}
        <div className="col-span-4 space-y-1">
          <div className="flex items-center gap-2">
            {m.home.logo ? (
              <img
                src={m.home.logo}
                alt={m.home.nameZh}
                className="w-7 h-7 object-contain shrink-0"
              />
            ) : (
              <Shield className="w-6 h-6 text-slate-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-extrabold text-sm text-white truncate">
                {m.home.nameZh}
              </div>
              <div className="flex items-center gap-1 text-[10px]">
                <span className="px-1.5 rounded bg-slate-900 border border-slate-800 text-slate-300 font-bold">
                  {m.home.leagueTag}
                </span>
                <span className="font-mono text-amber-300 font-bold">
                  OVR {m.home.ovr}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-slate-400">
            <span>{m.home.formation}</span>
            {m.home.top5ClubId && (
              <button
                type="button"
                onClick={() => onJumpToClub(m.home.top5ClubId!)}
                className="text-sky-400 hover:underline font-bold cursor-pointer"
              >
                战术板 ↗
              </button>
            )}
          </div>
        </div>

        {/* Center Score or Odds */}
        <div className="col-span-3 text-center space-y-1">
          {isPost ? (
            <div className="text-2xl font-fut font-extrabold text-amber-300">
              {m.homeScore} - {m.awayScore}
            </div>
          ) : (
            <div className="text-sm font-fut font-extrabold text-slate-400">VS</div>
          )}
          <div className="text-[10px] font-mono text-slate-400">
            欧赔 {m.euroOdds[0].toFixed(2)} / {m.euroOdds[1].toFixed(2)} /{' '}
            {m.euroOdds[2].toFixed(2)}
          </div>
          <div className="text-[10px] font-mono text-sky-300">
            xG {p.homeXg.toFixed(2)} : {p.awayXg.toFixed(2)}
          </div>
        </div>

        {/* Away */}
        <div className="col-span-4 space-y-1 text-right">
          <div className="flex items-center justify-end gap-2">
            <div className="min-w-0">
              <div className="font-extrabold text-sm text-white truncate">
                {m.away.nameZh}
              </div>
              <div className="flex items-center justify-end gap-1 text-[10px]">
                <span className="font-mono text-amber-300 font-bold">
                  OVR {m.away.ovr}
                </span>
                <span className="px-1.5 rounded bg-slate-900 border border-slate-800 text-slate-300 font-bold">
                  {m.away.leagueTag}
                </span>
              </div>
            </div>
            {m.away.logo ? (
              <img
                src={m.away.logo}
                alt={m.away.nameZh}
                className="w-7 h-7 object-contain shrink-0"
              />
            ) : (
              <Shield className="w-6 h-6 text-slate-400 shrink-0" />
            )}
          </div>
          <div className="flex items-center justify-end gap-2 text-[10px] text-slate-400">
            {m.away.top5ClubId && (
              <button
                type="button"
                onClick={() => onJumpToClub(m.away.top5ClubId!)}
                className="text-sky-400 hover:underline font-bold cursor-pointer"
              >
                ↗ 战术板
              </button>
            )}
            <span>{m.away.formation}</span>
          </div>
        </div>
      </div>

      {/* 1X2 Probability Bar & Two-Leg Tie Advancement */}
      <div className="space-y-2 text-[11px]">
        <div className="flex items-center justify-between font-bold">
          <span className="text-emerald-400">主胜 {p.homeWinProb}%</span>
          <span className="text-slate-400">平局 {p.drawProb}%</span>
          <span className="text-sky-400">客胜 {p.awayWinProb}%</span>
        </div>
        <div className="h-2 rounded-full bg-slate-950 overflow-hidden flex">
          <div
            style={{ width: `${p.homeWinProb}%` }}
            className="bg-emerald-500 transition-all"
          />
          <div
            style={{ width: `${p.drawProb}%` }}
            className="bg-slate-500 transition-all"
          />
          <div
            style={{ width: `${p.awayWinProb}%` }}
            className="bg-sky-500 transition-all"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 font-extrabold">
              <Sparkles className="w-3 h-3 inline mr-0.5" />
              AI主推: {p.pickLabel} ({p.confidence}%)
              {p.isBanker ? ' · 稳胆' : ''}
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300 font-mono">
              两回合晋级率 {p.tieAdvanceProb[0]}% : {p.tieAdvanceProb[1]}%
            </span>
          </div>

          <div className="flex items-center gap-1 font-mono text-[10px] text-slate-400">
            {p.topScores.slice(0, 3).map((sc) => (
              <span
                key={sc.score}
                className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800"
              >
                {sc.score} ({sc.prob}%)
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Insight & Ask Master Agent Footer */}
      <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400 line-clamp-1 flex-1">{p.insight}</p>
        <button
          type="button"
          onClick={() =>
            onAskAgent(
              `深度剖析${m.competitionName} ${m.home.nameZh} vs ${m.away.nameZh} 的跨联赛战力对比与两回合晋级形势`
            )
          }
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-300 text-[11px] font-extrabold shrink-0 cursor-pointer"
        >
          <Bot className="w-3.5 h-3.5" />
          问大师 Agent
        </button>
      </div>
    </div>
  );
};
