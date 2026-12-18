import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Calendar,
  Compass,
  Dices,
  Flame,
  Heart,
  RefreshCw,
  Shield,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import {
  FutCard,
  LeagueHubData,
  LeagueId,
  MatchHubDataset,
  MatchItem,
} from '../types/football';
import {
  LeagueDbPrefs,
  LeagueDbSubTab,
  PlayerBoardType,
  StandingsScope,
} from '../utils/userPreferences';
import { runLeagueMonteCarloSimulation } from '../utils/monteCarloEngine';

interface LeagueDatabaseViewProps {
  hub: MatchHubDataset;
  dbPrefs: LeagueDbPrefs;
  onUpdateDbPrefs: (patch: Partial<LeagueDbPrefs>) => void;
  cards: FutCard[];
  favoriteClubIds: Set<string>;
  onToggleFavoriteClub: (clubId: string) => void;
  onSelectMatch: (match: MatchItem) => void;
  onSelectCard: (card: FutCard) => void;
  onJumpToClub: (clubId: string) => void;
}

type DbSubTab = LeagueDbSubTab;

const LEAGUE_TABS: { id: LeagueId; name: string; en: string }[] = [
  { id: 'eng.1', name: '英超', en: 'Premier League' },
  { id: 'esp.1', name: '西甲', en: 'LaLiga' },
  { id: 'ita.1', name: '意甲', en: 'Serie A' },
  { id: 'ger.1', name: '德甲', en: 'Bundesliga' },
  { id: 'fra.1', name: '法甲', en: 'Ligue 1' },
];

export const LeagueDatabaseView: React.FC<LeagueDatabaseViewProps> = ({
  hub,
  dbPrefs,
  onUpdateDbPrefs,
  cards,
  favoriteClubIds,
  onToggleFavoriteClub,
  onSelectMatch,
  onSelectCard,
  onJumpToClub,
}) => {
  const selectedLeague = dbPrefs.selectedLeague;
  const subTab = dbPrefs.subTab;
  const standingsScope = dbPrefs.standingsScope;
  const playerBoard = dbPrefs.playerBoard;

  const setSelectedLeague = (next: LeagueId) => onUpdateDbPrefs({ selectedLeague: next });
  const setSubTab = (next: DbSubTab) => onUpdateDbPrefs({ subTab: next });
  const setStandingsScope = (next: StandingsScope) => onUpdateDbPrefs({ standingsScope: next });
  const setPlayerBoard = (next: PlayerBoardType) => onUpdateDbPrefs({ playerBoard: next });

  // Schedule filters (对标 liansai.500.com 轮次 + 单队/两队对阵查询)
  const [selectedRound, setSelectedRound] = useState<number | 'all'>('all');
  const [teamAFilter, setTeamAFilter] = useState<string>('all');
  const [teamBFilter, setTeamBFilter] = useState<string>('all');
  const [mcSeed, setMcSeed] = useState<number>(20261218);

  const mcReport = useMemo(
    () =>
      subTab === 'monteCarlo'
        ? runLeagueMonteCarloSimulation(hub, selectedLeague, 10_000, mcSeed)
        : null,
    [hub, selectedLeague, subTab, mcSeed]
  );

  useEffect(() => {
    setSelectedRound('all');
    setTeamAFilter('all');
    setTeamBFilter('all');
  }, [selectedLeague]);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const currentHub: LeagueHubData = hub.leagueHubs[selectedLeague];

  const leagueMatches = useMemo(
    () =>
      hub.matches
        .filter((m) => m.leagueId === selectedLeague)
        .sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc)),
    [hub.matches, selectedLeague]
  );

  const availableRounds = useMemo(() => {
    const rSet = new Set<number>();
    for (const m of leagueMatches) rSet.add(m.round);
    return Array.from(rSet).sort((a, b) => a - b);
  }, [leagueMatches]);

  const filteredFixtures = useMemo(() => {
    return leagueMatches.filter((m) => {
      if (selectedRound !== 'all' && m.round !== selectedRound) return false;
      if (teamAFilter !== 'all' && teamBFilter !== 'all') {
        const pairMatch =
          (m.homeClubId === teamAFilter && m.awayClubId === teamBFilter) ||
          (m.homeClubId === teamBFilter && m.awayClubId === teamAFilter);
        if (!pairMatch) return false;
      } else if (teamAFilter !== 'all') {
        if (m.homeClubId !== teamAFilter && m.awayClubId !== teamAFilter) return false;
      } else if (teamBFilter !== 'all') {
        if (m.homeClubId !== teamBFilter && m.awayClubId !== teamBFilter) return false;
      }
      return true;
    });
  }, [leagueMatches, selectedRound, teamAFilter, teamBFilter]);

  if (!currentHub) return null;

  const ds = currentHub.deepStats;
  const activeStandings = currentHub.standings[standingsScope];
  const activePlayers = currentHub.seasonLeaders[playerBoard];

  return (
    <div className="space-y-5">
      {/* Top League Switcher & Extremes Dashboard (对标 liansai.500.com 联赛首页) */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {LEAGUE_TABS.map((lg) => (
              <button
                key={lg.id}
                type="button"
                onClick={() => {
                  setSelectedLeague(lg.id);
                  setSelectedRound('all');
                  setTeamAFilter('all');
                  setTeamBFilter('all');
                }}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                  selectedLeague === lg.id
                    ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-[0_4px_14px_rgba(250,204,21,0.3)]'
                    : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
                }`}
              >
                {lg.name}
                <span className="hidden sm:inline text-[10px] font-normal ml-1 opacity-75">
                  {lg.en}
                </span>
              </button>
            ))}
          </div>

          {/* 5 Sub-View Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
            {[
              { id: 'standings', label: '赛程积分榜', icon: Trophy },
              { id: 'monteCarlo', label: '万次结局仿真', icon: Dices },
              { id: 'fixtures', label: '分轮次与对阵查询', icon: Calendar },
              { id: 'players', label: '球员赛季榜', icon: Award },
              { id: 'deepStats', label: '盘路与联赛大数据', icon: BarChart3 },
            ].map((st) => {
              const Icon = st.icon;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setSubTab(st.id as DbSubTab)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    subTab === st.id
                      ? 'bg-slate-800 text-amber-300 border border-amber-400/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* League Extremes KPI Strip (联赛之最) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-800/70">
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-2.5">
            <div className="text-[10px] text-slate-400">主胜 / 平 / 客胜</div>
            <div className="text-xs font-fut font-bold text-white mt-0.5">
              {ds.homeWinPct}% / {ds.drawPct}% / {ds.awayWinPct}%
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-2.5">
            <div className="text-[10px] text-slate-400">场均总进球 (大2.5球率)</div>
            <div className="text-xs font-fut font-bold text-amber-300 mt-0.5">
              {ds.avgGoals} 球 ({ds.over25Pct}%)
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-2.5">
            <div className="text-[10px] text-slate-400">最强进攻火力</div>
            <div className="text-xs font-bold text-emerald-300 mt-0.5 truncate">
              {ds.extremes.bestAttack?.nameZh} · {ds.extremes.bestAttack?.value}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-2.5">
            <div className="text-[10px] text-slate-400">最稳固防线</div>
            <div className="text-xs font-bold text-sky-300 mt-0.5 truncate">
              {ds.extremes.bestDefense?.nameZh} · {ds.extremes.bestDefense?.value}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-2.5">
            <div className="text-[10px] text-slate-400">让球盘路王</div>
            <div className="text-xs font-bold text-rose-300 mt-0.5 truncate">
              {ds.extremes.handicapKing?.nameZh} · {ds.extremes.handicapKing?.value}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800/80 p-2.5">
            <div className="text-[10px] text-slate-400">大小球大球王</div>
            <div className="text-xs font-bold text-fuchsia-300 mt-0.5 truncate">
              {ds.extremes.overGoalsKing?.nameZh} · {ds.extremes.overGoalsKing?.value}
            </div>
          </div>
        </div>
      </div>

      {/* SUB-VIEW 1: Total / Home / Away Standings Table */}
      {subTab === 'standings' && (
        <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 sm:p-5 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800">
              {[
                { id: 'total', label: '总积分榜' },
                { id: 'home', label: '主场积分榜' },
                { id: 'away', label: '客场积分榜' },
              ].map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setStandingsScope(sc.id as StandingsScope)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    standingsScope === sc.id
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-2.5 rounded-sm bg-emerald-400" /> 欧冠区
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> 欧联杯
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-2.5 rounded-sm bg-purple-400" /> 欧协联
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-2.5 rounded-sm bg-amber-400" /> 保级附加赛
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> 降级区
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-center min-w-[820px]">
              <thead>
                <tr className="text-[11px] text-slate-400 border-b border-slate-800 bg-slate-950/70">
                  <th className="py-2.5 px-2 w-14">排名</th>
                  <th className="py-2.5 px-3 text-left">俱乐部</th>
                  {standingsScope === 'total' && <th className="py-2.5 px-2">主帅 / 阵型</th>}
                  {standingsScope === 'total' && <th className="py-2.5 px-2">FIFA均评</th>}
                  <th className="py-2.5 px-2">已赛</th>
                  <th className="py-2.5 px-2">胜</th>
                  <th className="py-2.5 px-2">平</th>
                  <th className="py-2.5 px-2">负</th>
                  <th className="py-2.5 px-2">进 / 失</th>
                  <th className="py-2.5 px-2">净胜</th>
                  <th className="py-2.5 px-2">胜率</th>
                  {standingsScope === 'total' && <th className="py-2.5 px-2">赢盘率</th>}
                  <th className="py-2.5 px-2">积分</th>
                  {standingsScope === 'total' && <th className="py-2.5 px-2">近5场</th>}
                  <th className="py-2.5 px-2">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {activeStandings.map((row) => {
                  const isFav = favoriteClubIds.has(row.clubId);
                  return (
                    <tr key={row.clubId} className="hover:bg-slate-800/50 transition-colors">
                      <td className="py-2.5 px-2">
                        <div className="inline-flex items-center gap-1">
                          <span
                            className="w-6 h-5 rounded text-xs font-fut font-bold inline-flex items-center justify-center"
                            style={{
                              backgroundColor: row.zoneColor
                                ? `${row.zoneColor}25`
                                : 'rgba(30,41,59,0.7)',
                              color: row.zoneColor || '#cbd5e1',
                            }}
                            title={row.zone || ''}
                          >
                            {row.rank}
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-left">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onToggleFavoriteClub(row.clubId)}
                            className="cursor-pointer text-slate-500 hover:text-rose-400"
                            title={isFav ? '取消关注主队' : '设为关注主队'}
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${
                                isFav ? 'text-rose-400 fill-rose-400' : ''
                              }`}
                            />
                          </button>
                          {row.logo && (
                            <img src={row.logo} alt="" className="w-5 h-5 object-contain shrink-0" />
                          )}
                          <button
                            type="button"
                            onClick={() => onJumpToClub(row.clubId)}
                            className="font-extrabold text-white hover:text-amber-300 cursor-pointer"
                          >
                            {row.nameZh}
                          </button>
                          {row.zone && (
                            <span
                              className="hidden sm:inline-block px-1.5 py-0.2 rounded text-[10px] font-bold"
                              style={{
                                backgroundColor: `${row.zoneColor}20`,
                                color: row.zoneColor,
                              }}
                            >
                              {row.zone}
                            </span>
                          )}
                        </div>
                      </td>

                      {standingsScope === 'total' && (
                        <td className="py-2.5 px-2 text-slate-400">
                          {row.coachName} · <span className="font-mono">{row.formation}</span>
                        </td>
                      )}

                      {standingsScope === 'total' && (
                        <td className="py-2.5 px-2 font-fut text-sm font-bold text-amber-200">
                          {row.avgSquadOvr}
                        </td>
                      )}

                      <td className="py-2.5 px-2 font-mono">{row.played}</td>
                      <td className="py-2.5 px-2 font-mono text-emerald-300 font-bold">
                        {row.wins}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-300">{row.draws}</td>
                      <td className="py-2.5 px-2 font-mono text-rose-300">{row.losses}</td>
                      <td className="py-2.5 px-2 font-mono text-slate-300">
                        {row.gf} / {row.ga}
                      </td>
                      <td className="py-2.5 px-2 font-mono font-bold text-slate-200">
                        {row.gd > 0 ? `+${row.gd}` : row.gd}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-300">{row.winPct}%</td>

                      {standingsScope === 'total' && (
                        <td className="py-2.5 px-2 font-mono text-emerald-300 font-semibold">
                          {row.ahWinPct}%
                        </td>
                      )}

                      <td className="py-2.5 px-2 font-fut text-base font-bold text-amber-300">
                        {row.points}
                      </td>

                      {standingsScope === 'total' && (
                        <td className="py-2.5 px-2">
                          <div className="inline-flex items-center gap-0.5">
                            {(row.recent5 || []).map((r, idx) => (
                              <span
                                key={idx}
                                className={`w-4 h-4 rounded text-[9px] font-bold inline-flex items-center justify-center ${
                                  r === 'W'
                                    ? 'bg-emerald-500/25 text-emerald-300'
                                    : r === 'D'
                                    ? 'bg-slate-800 text-slate-300'
                                    : 'bg-rose-500/25 text-rose-300'
                                }`}
                              >
                                {r === 'W' ? '胜' : r === 'D' ? '平' : '负'}
                              </span>
                            ))}
                          </div>
                        </td>
                      )}

                      <td className="py-2.5 px-2">
                        <button
                          type="button"
                          onClick={() => onJumpToClub(row.clubId)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-[11px] font-bold text-amber-300 cursor-pointer"
                        >
                          <Compass className="w-3 h-3" />
                          战术板
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: Round-by-Round Schedule & Team-vs-Team Query (对标 liansai.500.com 赛程表) */}
      {subTab === 'fixtures' && (
        <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 sm:p-5 space-y-4 shadow-xl">
          {/* Team Matchup Query Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-300">球队赛程与对阵查询:</span>
              <select
                value={teamAFilter}
                onChange={(e) => setTeamAFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-semibold cursor-pointer"
              >
                <option value="all">全部球队</option>
                {currentHub.standings.total.map((t) => (
                  <option key={t.clubId} value={t.clubId}>
                    {t.nameZh}
                  </option>
                ))}
              </select>
              <span className="font-fut text-amber-400 font-bold">VS</span>
              <select
                value={teamBFilter}
                onChange={(e) => setTeamBFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-semibold cursor-pointer"
              >
                <option value="all">任意对手</option>
                {currentHub.standings.total.map((t) => (
                  <option key={t.clubId} value={t.clubId}>
                    {t.nameZh}
                  </option>
                ))}
              </select>
              {(teamAFilter !== 'all' || teamBFilter !== 'all' || selectedRound !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setTeamAFilter('all');
                    setTeamBFilter('all');
                    setSelectedRound('all');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white text-[11px] cursor-pointer"
                >
                  重置条件
                </button>
              )}
            </div>

            <span className="text-xs text-slate-400">
              共匹配 <strong className="text-white">{filteredFixtures.length}</strong> 场比赛
            </span>
          </div>

          {/* Clickable Round Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 mr-1">轮次导航:</span>
            <button
              type="button"
              onClick={() => setSelectedRound('all')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                selectedRound === 'all'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              全部
            </button>
            {availableRounds.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSelectedRound(r)}
                className={`w-8 py-1 rounded-lg text-xs font-fut font-bold cursor-pointer ${
                  selectedRound === r
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          {/* Fixtures Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-center min-w-[760px]">
              <thead>
                <tr className="text-[11px] text-slate-400 border-b border-slate-800 bg-slate-950/70">
                  <th className="py-2 px-2">轮次</th>
                  <th className="py-2 px-2">比赛时间</th>
                  <th className="py-2 px-2 text-right">主队</th>
                  <th className="py-2 px-2">比分 (半场)</th>
                  <th className="py-2 px-2 text-left">客队</th>
                  <th className="py-2 px-2">欧指 (胜/平/负)</th>
                  <th className="py-2 px-2">亚盘 / 盘路</th>
                  <th className="py-2 px-2">大小 / 赛果</th>
                  <th className="py-2 px-2">深度分析</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredFixtures.slice(0, 120).map((m) => (
                  <tr key={m.id} className="hover:bg-slate-800/50">
                    <td className="py-2 px-2 font-mono text-slate-400">{m.roundLabel}</td>
                    <td className="py-2 px-2 font-mono text-slate-300">
                      {m.dateBj} {m.timeBj}
                    </td>
                    <td className="py-2 px-2 text-right font-bold text-white">
                      <span className="text-[10px] text-slate-500 mr-1">[{m.homeRank}]</span>
                      {m.homeNameZh}
                    </td>
                    <td className="py-2 px-2">
                      {m.status === 'pre' ? (
                        <span className="text-slate-500">未开赛</span>
                      ) : (
                        <span className="font-fut text-sm font-bold text-amber-300">
                          {m.homeScore}-{m.awayScore}{' '}
                          <span className="text-[10px] text-slate-500 font-mono">
                            ({m.htHomeScore}-{m.htAwayScore})
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-left font-bold text-slate-100">
                      {m.awayNameZh}
                      <span className="text-[10px] text-slate-500 ml-1">[{m.awayRank}]</span>
                    </td>
                    <td className="py-2 px-2 font-mono text-[11px] text-slate-300">
                      {m.odds.euro.close.map((v) => v.toFixed(2)).join(' / ')}
                    </td>
                    <td className="py-2 px-2">
                      <span className="text-slate-300">{m.odds.asian.closeLineZh}</span>
                      {m.settlement && (
                        <span
                          className={`ml-1 px-1 rounded text-[10px] font-bold ${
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
                    </td>
                    <td className="py-2 px-2">
                      <span className="text-slate-400">{m.odds.overUnder.lineZh}</span>
                      {m.settlement && (
                        <span className="ml-1 text-[10px] font-bold text-sky-300">
                          {m.settlement.ouResult === 'over'
                            ? '大'
                            : m.settlement.ouResult === 'under'
                            ? '小'
                            : '走'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      <button
                        type="button"
                        onClick={() => onSelectMatch(m)}
                        className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/35 text-sky-300 text-[11px] font-bold cursor-pointer"
                      >
                        析
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: Season Player Leaderboards (Linked to FIFA Dynamic Cards) */}
      {subTab === 'players' && (
        <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 sm:p-5 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800">
              {[
                { id: 'scorers', label: '赛季射手榜' },
                { id: 'assisters', label: '赛季助攻榜' },
                { id: 'contributors', label: '直接参与进球榜 (球+助)' },
                { id: 'discipline', label: '红黄牌纪律榜' },
              ].map((pb) => (
                <button
                  key={pb.id}
                  type="button"
                  onClick={() => setPlayerBoard(pb.id as PlayerBoardType)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    playerBoard === pb.id
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {pb.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-400">
              点击任意球员可直接打开其最新 FIFA 月度动态能力卡与历史涨跌曲线
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-center min-w-[680px]">
              <thead>
                <tr className="text-[11px] text-slate-400 border-b border-slate-800 bg-slate-950/70">
                  <th className="py-2.5 px-2 w-14">排名</th>
                  <th className="py-2.5 px-3 text-left">球员</th>
                  <th className="py-2.5 px-2 text-left">俱乐部</th>
                  <th className="py-2.5 px-2">位置</th>
                  <th className="py-2.5 px-2">当月 FIFA OVR</th>
                  <th className="py-2.5 px-2">进球 (点球)</th>
                  <th className="py-2.5 px-2">助攻</th>
                  <th className="py-2.5 px-2">制造进球</th>
                  <th className="py-2.5 px-2">黄 / 红牌</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {activePlayers.map((p, idx) => {
                  const linkedCard = p.cardId ? cardById.get(p.cardId) : null;
                  return (
                    <tr
                      key={`${p.clubId}_${p.name}_${idx}`}
                      onClick={() => linkedCard && onSelectCard(linkedCard)}
                      className={`hover:bg-slate-800/60 transition-colors ${
                        linkedCard ? 'cursor-pointer' : ''
                      }`}
                    >
                      <td className="py-2.5 px-2 font-fut text-sm font-bold text-slate-300">
                        #{idx + 1}
                      </td>
                      <td className="py-2.5 px-3 text-left font-extrabold text-white">
                        {p.name}
                        {linkedCard && (
                          <span className="ml-1.5 text-[10px] text-amber-400 font-normal">
                            查看卡面 →
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-left">
                        <div className="inline-flex items-center gap-1.5 text-slate-300">
                          {p.clubLogo && (
                            <img src={p.clubLogo} alt="" className="w-4 h-4 object-contain" />
                          )}
                          {p.clubNameZh}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-400">{p.position}</td>
                      <td className="py-2.5 px-2">
                        <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 font-fut text-sm font-bold text-amber-300">
                          {p.ovr}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-fut text-base font-bold text-emerald-300">
                        {p.goals}
                        {p.penalties > 0 && (
                          <span className="text-[10px] text-slate-400 ml-0.5">({p.penalties})</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 font-fut text-base font-bold text-sky-300">
                        {p.assists}
                      </td>
                      <td className="py-2.5 px-2 font-fut text-base font-bold text-amber-300">
                        {p.goals + p.assists}
                      </td>
                      <td className="py-2.5 px-2 font-mono">
                        <span className="text-amber-300">{p.yellowCards}</span> /{' '}
                        <span className="text-rose-400 font-bold">{p.redCards}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-VIEW 4: Deep Handicap, Over/Under, Goal Buckets & HT/FT Statistics (对标 liansai.500.com/shuju) */}
      {subTab === 'deepStats' && (
        <div className="space-y-5">
          {/* Macro Distribution Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Goal Count Distribution 0..5+ */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="text-xs font-extrabold text-white">
                单场总进球数分布（已完场 {ds.totalCompleted} 场）
              </h4>
              <div className="space-y-2">
                {ds.goalBuckets.map((b) => (
                  <div key={b.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-semibold">{b.label}</span>
                      <span className="font-mono text-slate-400">
                        {b.count} 场 (<strong className="text-amber-300">{b.pct}%</strong>)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-950 overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, b.pct * 2.2)}%` }}
                        className="h-full bg-gradient-to-r from-amber-400 to-emerald-400 rounded-full"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* HT / FT 9-Grid Statistics (半全场统计) */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="text-xs font-extrabold text-white">半全场胜平负统计分布</h4>
              <div className="grid grid-cols-3 gap-2">
                {ds.htFtStats.map((hf) => (
                  <div
                    key={hf.code}
                    className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-center"
                  >
                    <div className="text-xs font-extrabold text-amber-300">{hf.code}</div>
                    <div className="font-fut text-lg font-bold text-white mt-0.5">{hf.pct}%</div>
                    <div className="text-[10px] text-slate-500">{hf.count} 场</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Most Frequent Exact Scores (比分统计) */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="text-xs font-extrabold text-white">本季高频完场比分 Top 8</h4>
              <div className="grid grid-cols-2 gap-2">
                {ds.topScores.map((sc) => (
                  <div
                    key={sc.score}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <span className="font-fut text-base font-bold text-white">{sc.score}</span>
                    <span className="text-slate-400 font-mono">
                      {sc.count}场 (<strong className="text-sky-300">{sc.pct}%</strong>)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Side-by-Side Asian Handicap Leaderboard & Over/Under Leaderboard */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Asian Handicap Road Table (让球盘路榜) */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="text-sm font-extrabold text-rose-300">
                让球盘路榜（按赛季赢盘率排序）
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-center">
                  <thead>
                    <tr className="text-[10px] text-slate-400 border-b border-slate-800 bg-slate-950/70">
                      <th className="py-2 px-1.5">排名</th>
                      <th className="py-2 px-2 text-left">球队</th>
                      <th className="py-2 px-1.5">赛</th>
                      <th className="py-2 px-1.5">上/平/下盘</th>
                      <th className="py-2 px-1.5">赢</th>
                      <th className="py-2 px-1.5">走</th>
                      <th className="py-2 px-1.5">输</th>
                      <th className="py-2 px-1.5">净胜盘</th>
                      <th className="py-2 px-1.5">赢盘率</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {ds.handicapTable.map((row) => (
                      <tr key={row.clubId} className="hover:bg-slate-800/45">
                        <td className="py-2 px-1.5 font-fut font-bold text-slate-400">
                          {row.rank}
                        </td>
                        <td className="py-2 px-2 text-left font-bold text-white">{row.nameZh}</td>
                        <td className="py-2 px-1.5 font-mono">{row.played}</td>
                        <td className="py-2 px-1.5 font-mono text-[10px] text-slate-400">
                          {row.upper}/{row.level}/{row.lower}
                        </td>
                        <td className="py-2 px-1.5 font-mono text-rose-300 font-bold">{row.win}</td>
                        <td className="py-2 px-1.5 font-mono text-slate-400">{row.push}</td>
                        <td className="py-2 px-1.5 font-mono text-emerald-300">{row.loss}</td>
                        <td className="py-2 px-1.5 font-mono font-bold text-slate-200">
                          {row.net > 0 ? `+${row.net}` : row.net}
                        </td>
                        <td className="py-2 px-1.5 font-fut text-sm font-bold text-amber-300">
                          {row.winPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Over / Under Road Table (大小球盘路榜) */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="text-sm font-extrabold text-sky-300">
                大小球盘路榜（按大球打出率排序）
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-center">
                  <thead>
                    <tr className="text-[10px] text-slate-400 border-b border-slate-800 bg-slate-950/70">
                      <th className="py-2 px-1.5">排名</th>
                      <th className="py-2 px-2 text-left">球队</th>
                      <th className="py-2 px-1.5">已赛</th>
                      <th className="py-2 px-1.5">大球</th>
                      <th className="py-2 px-1.5">走水</th>
                      <th className="py-2 px-1.5">小球</th>
                      <th className="py-2 px-1.5">场均总球</th>
                      <th className="py-2 px-1.5">大球率</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {ds.overUnderTable.map((row) => (
                      <tr key={row.clubId} className="hover:bg-slate-800/45">
                        <td className="py-2 px-1.5 font-fut font-bold text-slate-400">
                          {row.rank}
                        </td>
                        <td className="py-2 px-2 text-left font-bold text-white">{row.nameZh}</td>
                        <td className="py-2 px-1.5 font-mono">{row.played}</td>
                        <td className="py-2 px-1.5 font-mono text-rose-300 font-bold">
                          {row.over}
                        </td>
                        <td className="py-2 px-1.5 font-mono text-slate-400">{row.push}</td>
                        <td className="py-2 px-1.5 font-mono text-sky-300">{row.under}</td>
                        <td className="py-2 px-1.5 font-mono text-slate-200">
                          {row.avgTotalGoals}
                        </td>
                        <td className="py-2 px-1.5 font-fut text-sm font-bold text-amber-300">
                          {row.overPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB: 10,000-Iteration Season Monte Carlo Simulation */}
      {subTab === 'monteCarlo' && mcReport && (
        <div className="space-y-4">
          {/* Header & Cutoff KPI Cards */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 sm:p-5 space-y-4 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                  <Dices className="w-4 h-4 text-amber-400" />
                  {mcReport.leagueName} 全赛季 {mcReport.totalSeasonRounds} 轮结局蒙特卡洛仿真（
                  {mcReport.iterations.toLocaleString()} 次采样）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  基于当前真实积分净胜球 + 剩余 {mcReport.remainingFixturesSimulated} 场双循环赛程的五维校准胜率与泊松进球模型推演（耗时{' '}
                  {mcReport.durationMs}ms）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMcSeed((s) => s + 9973)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer transition-colors shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                重新随机采样 10,000 次
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Title Race */}
              <div className="rounded-xl bg-slate-950/85 border border-amber-400/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-amber-300">🏆 争冠概率 Top 3</span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    预期夺冠线 {mcReport.projectedTitleCutoffPts} 分
                  </span>
                </div>
                {mcReport.clubs.slice(0, 3).map((c) => (
                  <div key={c.clubId} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      {c.logo && <img src={c.logo} alt="" className="w-4 h-4 object-contain" />}
                      <span className="font-bold text-slate-100 truncate">{c.nameZh}</span>
                    </div>
                    <span className="font-fut text-sm font-bold text-amber-300">
                      {c.titleProbPct}%
                    </span>
                  </div>
                ))}
              </div>

              {/* UCL Race */}
              <div className="rounded-xl bg-slate-950/85 border border-emerald-400/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-emerald-300">⚡ 争四欧冠席位焦点</span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    预期前四线 {mcReport.projectedUclCutoffPts} 分
                  </span>
                </div>
                {mcReport.clubs.slice(2, 5).map((c) => (
                  <div key={c.clubId} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      {c.logo && <img src={c.logo} alt="" className="w-4 h-4 object-contain" />}
                      <span className="font-bold text-slate-100 truncate">{c.nameZh}</span>
                    </div>
                    <span className="font-fut text-sm font-bold text-emerald-300">
                      {c.uclProbPct}%
                    </span>
                  </div>
                ))}
              </div>

              {/* Relegation Danger */}
              <div className="rounded-xl bg-slate-950/85 border border-rose-400/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-rose-300">🚨 降级高危雷达 Top 3</span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    预期保级安全线 {mcReport.projectedSurvivalCutoffPts} 分
                  </span>
                </div>
                {[...mcReport.clubs]
                  .sort((a, b) => b.relegationProbPct - a.relegationProbPct)
                  .slice(0, 3)
                  .map((c) => (
                    <div key={c.clubId} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {c.logo && <img src={c.logo} alt="" className="w-4 h-4 object-contain" />}
                        <span className="font-bold text-slate-100 truncate">{c.nameZh}</span>
                      </div>
                      <span className="font-fut text-sm font-bold text-rose-300">
                        {c.relegationProbPct}%
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          </div>

          {/* Full Monte Carlo Projection Table */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-center">
                <thead>
                  <tr className="text-[11px] text-slate-400 border-b border-slate-800 bg-slate-950/80">
                    <th className="py-3 px-2">预期终排</th>
                    <th className="py-3 px-3 text-left">俱乐部</th>
                    <th className="py-3 px-2">现排 / 现分</th>
                    <th className="py-3 px-2">预期最终积分</th>
                    <th className="py-3 px-2">80%置信区间</th>
                    <th className="py-3 px-3">夺冠概率</th>
                    <th className="py-3 px-3">前四欧冠率</th>
                    <th className="py-3 px-2">前六欧战率</th>
                    <th className="py-3 px-3">降级风险率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {mcReport.clubs.map((row, idx) => {
                    const rankPos = idx + 1;
                    const rankShift = row.currentRank - rankPos;
                    return (
                      <tr
                        key={row.clubId}
                        onClick={() => onJumpToClub(row.clubId)}
                        className="hover:bg-slate-800/45 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-2 font-fut text-sm font-bold">
                          <span
                            className={
                              rankPos === 1
                                ? 'text-amber-300'
                                : rankPos <= 4
                                ? 'text-emerald-300'
                                : rankPos > mcReport.clubs.length - 3
                                ? 'text-rose-300'
                                : 'text-slate-300'
                            }
                          >
                            #{rankPos}
                          </span>
                          {rankShift !== 0 && (
                            <span
                              className={`ml-1 text-[10px] font-mono ${
                                rankShift > 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {rankShift > 0 ? `↑${rankShift}` : `↓${Math.abs(rankShift)}`}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-left">
                          <div className="flex items-center gap-2">
                            {row.logo && (
                              <img src={row.logo} alt="" className="w-5 h-5 object-contain shrink-0" />
                            )}
                            <span className="font-extrabold text-white">{row.nameZh}</span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              OVR {row.avgSquadOvr}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 font-mono text-slate-400">
                          第{row.currentRank} ({row.currentPoints}分)
                        </td>
                        <td className="py-2.5 px-2">
                          <span className="font-fut text-sm font-bold text-amber-300">
                            {row.expectedPoints}
                          </span>
                          <span className="text-[10px] text-slate-500 font-mono ml-1">
                            (+{row.expectedPointsGain})
                          </span>
                        </td>
                        <td className="py-2.5 px-2 font-mono text-[11px] text-slate-300">
                          [{row.p10Points} ~ {row.p90Points} 分]
                        </td>
                        <td className="py-2.5 px-3 min-w-[105px]">
                          <div className="flex items-center justify-end gap-1.5">
                            <span className="font-mono font-bold text-amber-300">
                              {row.titleProbPct}%
                            </span>
                            <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                style={{ width: `${Math.min(100, row.titleProbPct)}%` }}
                                className="h-full bg-amber-400"
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 min-w-[105px]">
                          <div className="flex items-center justify-end gap-1.5">
                            <span className="font-mono font-bold text-emerald-300">
                              {row.uclProbPct}%
                            </span>
                            <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                style={{ width: `${Math.min(100, row.uclProbPct)}%` }}
                                className="h-full bg-emerald-400"
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 font-mono text-sky-300">{row.euroProbPct}%</td>
                        <td className="py-2.5 px-3 min-w-[105px]">
                          <div className="flex items-center justify-end gap-1.5">
                            <span
                              className={`font-mono font-bold ${
                                row.relegationProbPct >= 25 ? 'text-rose-300' : 'text-slate-400'
                              }`}
                            >
                              {row.relegationProbPct}%
                            </span>
                            <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                style={{ width: `${Math.min(100, row.relegationProbPct)}%` }}
                                className="h-full bg-rose-400"
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
