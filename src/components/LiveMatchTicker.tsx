import React, { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, Flame, Radio, Star } from 'lucide-react';
import { LeagueId, MatchItem } from '../types/football';
import { TickerScope } from '../utils/userPreferences';

interface LiveMatchTickerProps {
  matches: MatchItem[];
  pinnedIds: Set<string>;
  scoreChangedIds: Set<string>;
  referenceDateBj: string;
  scope: TickerScope;
  onChangeScope: (scope: TickerScope) => void;
  onSelectMatch: (match: MatchItem) => void;
}

const LEAGUE_BADGE_COLORS: Record<LeagueId, string> = {
  'eng.1': 'bg-purple-500/20 text-purple-300 border-purple-400/30',
  'esp.1': 'bg-orange-500/20 text-orange-300 border-orange-400/30',
  'ita.1': 'bg-sky-500/20 text-sky-300 border-sky-400/30',
  'ger.1': 'bg-rose-500/20 text-rose-300 border-rose-400/30',
  'fra.1': 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
};

export const LiveMatchTicker: React.FC<LiveMatchTickerProps> = ({
  matches,
  pinnedIds,
  scoreChangedIds,
  referenceDateBj,
  scope,
  onChangeScope,
  onSelectMatch,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  const tickerMatches = useMemo(() => {
    if (!matches.length) return [];

    let pool = matches;
    if (scope === 'pinned') {
      pool = matches.filter((m) => pinnedIds.has(m.id));
    } else if (scope !== 'featured') {
      pool = matches.filter((m) => m.leagueId === scope);
    }

    // Prioritize: 1. Live ('in'), 2. Pinned, 3. Matches closest to referenceDateBj (upcoming & just finished)
    const refTs = new Date(`${referenceDateBj}T12:00:00+08:00`).getTime();

    const scored = pool.map((m) => {
      const mTs = new Date(m.kickoffUtc).getTime();
      const diffHours = Math.abs(mTs - refTs) / 3600000;
      const isLive = m.status === 'in' ? 1 : 0;
      const isPinned = pinnedIds.has(m.id) ? 1 : 0;
      const isUpcomingNear = m.status === 'pre' && diffHours <= 120 ? 1 : 0;
      const rankQuality = Math.max(0, 22 - (m.homeRank + m.awayRank) / 2);
      const priority =
        isLive * 10000 +
        isPinned * 3000 +
        isUpcomingNear * 800 -
        diffHours * 4 +
        rankQuality * 5;
      return { m, priority };
    });

    scored.sort((a, b) => b.priority - a.priority);
    return scored.slice(0, 24).map((x) => x.m).sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc));
  }, [matches, scope, pinnedIds, referenceDateBj]);

  const scrollByOffset = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  if (!matches.length) return null;

  return (
    <div className="border-b border-slate-800/80 bg-[#060a12]/95">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2 flex items-center gap-2.5">
        {/* Scope Filter Selector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-extrabold text-amber-400 uppercase tracking-wider">
            <Radio className="w-3.5 h-3.5 animate-pulse" />
            焦点赛事
          </span>
          <select
            value={scope}
            onChange={(e) => onChangeScope(e.target.value as TickerScope)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700/90 text-xs font-bold text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            <option value="featured">五大联赛焦点</option>
            <option value="eng.1">英超赛程</option>
            <option value="esp.1">西甲赛程</option>
            <option value="ita.1">意甲赛程</option>
            <option value="ger.1">德甲赛程</option>
            <option value="fra.1">法甲赛程</option>
            <option value="pinned">我的置顶 ({pinnedIds.size})</option>
          </select>
        </div>

        {/* Left Arrow */}
        <button
          type="button"
          onClick={() => scrollByOffset(-420)}
          className="hidden sm:flex items-center justify-center w-7 h-12 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white shrink-0 cursor-pointer transition-colors"
          aria-label="向左滚动赛程"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {/* Scrollable Match Cards Strip */}
        <div
          ref={scrollRef}
          className="flex-1 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5"
        >
          {tickerMatches.length === 0 ? (
            <div className="text-xs text-slate-500 py-2 px-3">
              当前筛选暂无置顶比赛，可在下方比分列表中点击 ★ 星标置顶重点关注场次。
            </div>
          ) : (
            tickerMatches.map((m) => {
              const isFlashing = scoreChangedIds.has(m.id);
              const isPinned = pinnedIds.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMatch(m)}
                  className={`group shrink-0 w-[205px] rounded-xl px-2.5 py-1.5 text-left border transition-all cursor-pointer ${
                    isFlashing
                      ? 'bg-emerald-950/60 border-emerald-400 shadow-[0_0_16px_rgba(16,185,129,0.35)]'
                      : m.status === 'in'
                      ? 'bg-slate-900/95 border-emerald-500/50 hover:border-emerald-400'
                      : 'bg-slate-900/80 border-slate-800/90 hover:border-amber-400/60 hover:bg-slate-900'
                  }`}
                >
                  {/* Card Top Meta Row */}
                  <div className="flex items-center justify-between text-[10px] mb-1">
                    <div className="flex items-center gap-1">
                      <span
                        className={`px-1.5 py-0.2 rounded border font-bold ${
                          LEAGUE_BADGE_COLORS[m.leagueId]
                        }`}
                      >
                        {m.leagueName}
                      </span>
                      <span className="text-slate-500">{m.issueCode}</span>
                    </div>

                    <div className="flex items-center gap-1">
                      {isPinned && <Star className="w-2.5 h-2.5 text-amber-400 fill-amber-400" />}
                      {m.status === 'in' ? (
                        <span className="px-1.5 rounded bg-emerald-500/20 text-emerald-300 font-extrabold animate-pulse">
                          {m.statusLabel}
                        </span>
                      ) : m.status === 'post' ? (
                        <span className="text-slate-400 font-bold">完场</span>
                      ) : (
                        <span className="text-slate-400 font-mono">
                          {m.dateBj.slice(5)} {m.timeBj}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Teams & Score / Odds Row */}
                  <div className="space-y-0.5 text-xs">
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {m.homeLogo && (
                          <img src={m.homeLogo} alt="" className="w-3.5 h-3.5 object-contain shrink-0" />
                        )}
                        <span className="font-bold text-slate-100 truncate group-hover:text-white">
                          {m.homeNameZh}
                        </span>
                      </div>
                      {m.status !== 'pre' ? (
                        <span className="font-fut text-sm font-bold text-amber-300">
                          {m.homeScore ?? 0}
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400 font-mono">
                          {m.odds.euro.close[0].toFixed(2)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {m.awayLogo && (
                          <img src={m.awayLogo} alt="" className="w-3.5 h-3.5 object-contain shrink-0" />
                        )}
                        <span className="font-bold text-slate-200 truncate group-hover:text-white">
                          {m.awayNameZh}
                        </span>
                      </div>
                      {m.status !== 'pre' ? (
                        <span className="font-fut text-sm font-bold text-amber-300">
                          {m.awayScore ?? 0}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300/90 font-bold">
                          <Flame className="w-2.5 h-2.5 text-amber-400" />
                          AI:{m.prediction.pickLabel}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Arrow */}
        <button
          type="button"
          onClick={() => scrollByOffset(420)}
          className="hidden sm:flex items-center justify-center w-7 h-12 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white shrink-0 cursor-pointer transition-colors"
          aria-label="向右滚动赛程"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
