import React, { useMemo, useState } from 'react';
import {
  Award,
  Flame,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { FutCard, LeagueId, LeagueSummary } from '../types/football';
import { formatShortBilingualName } from '../utils/nameFormat';
import { FutCardView } from './FutCardView';

interface TrendsLeaderboardViewProps {
  month: string;
  cards: FutCard[];
  leagues: LeagueSummary[];
  onSelectCard: (card: FutCard) => void;
  onCompareToggle: (card: FutCard, e: React.MouseEvent) => void;
  comparedIds: Set<string>;
}

export const TrendsLeaderboardView: React.FC<TrendsLeaderboardViewProps> = ({
  month,
  cards,
  leagues,
  onSelectCard,
  onCompareToggle,
  comparedIds,
}) => {
  const [leagueFilter, setLeagueFilter] = useState<'all' | LeagueId>('all');

  const scopedCards = useMemo(
    () => (leagueFilter === 'all' ? cards : cards.filter((c) => c.leagueId === leagueFilter)),
    [cards, leagueFilter]
  );

  const potmCards = useMemo(
    () => scopedCards.filter((c) => c.rarity === 'potm').sort((a, b) => b.ovr - a.ovr),
    [scopedCards]
  );

  const totwCards = useMemo(
    () =>
      scopedCards
        .filter((c) => c.rarity === 'totw')
        .sort((a, b) => b.ovr - a.ovr || b.formScore - a.formScore)
        .slice(0, 12),
    [scopedCards]
  );

  const topRisers = useMemo(
    () =>
      scopedCards
        .filter((c) => c.role === 'player' && c.ovrDelta > 0)
        .sort((a, b) => b.ovrDelta - a.ovrDelta || b.formScore - a.formScore || b.ovr - a.ovr)
        .slice(0, 12),
    [scopedCards]
  );

  const topScorers = useMemo(
    () =>
      scopedCards
        .filter(
          (c) =>
            c.role === 'player' &&
            ((c.playerStats?.goals || 0) + (c.playerStats?.assists || 0)) > 0
        )
        .sort(
          (a, b) =>
            (b.playerStats?.goals || 0) * 2 +
            (b.playerStats?.assists || 0) -
            ((a.playerStats?.goals || 0) * 2 + (a.playerStats?.assists || 0)) ||
            b.formScore - a.formScore
        )
        .slice(0, 12),
    [scopedCards]
  );

  const topFallers = useMemo(
    () =>
      scopedCards
        .filter((c) => c.ovrDelta < 0)
        .sort((a, b) => a.ovrDelta - b.ovrDelta || a.formScore - b.formScore || b.ovr - a.ovr)
        .slice(0, 12),
    [scopedCards]
  );

  const topCoaches = useMemo(
    () =>
      scopedCards
        .filter((c) => c.role === 'coach')
        .sort((a, b) => b.formScore - a.formScore || b.ovrDelta - a.ovrDelta || b.ovr - a.ovr)
        .slice(0, 12),
    [scopedCards]
  );

  return (
    <div className="space-y-8">
      {/* League Scope Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
        <div className="flex items-center gap-2">
          <Trophy className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-base font-bold text-white">
              {month} 五大联赛月度最佳与动态涨跌风云榜
            </h2>
            <p className="text-xs text-slate-400">
              基于当月真实联赛进球、助攻、零封及球队胜率自动评定月度紫金 POTM 与黑金 TOTW 特卡
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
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
        </div>
      </div>

      {/* POTM Showcase */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-fuchsia-400" />
          <h3 className="text-lg font-extrabold text-white tracking-wide">
            POTM 月度最佳紫金殿堂（最佳球员 & 最佳主教练）
          </h3>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6 justify-items-center rounded-2xl bg-gradient-to-b from-fuchsia-950/25 via-slate-900/70 to-slate-950/80 border border-fuchsia-500/25 p-6">
          {potmCards.map((c) => (
            <div key={c.id} className="flex flex-col items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-fuchsia-500/20 border border-fuchsia-400/40 text-[11px] font-bold text-fuchsia-200">
                {c.leagueName} · {c.role === 'coach' ? '月度最佳主帅' : '月度最佳球员'}
              </span>
              <FutCardView
                card={c}
                size="md"
                onClick={onSelectCard}
                onCompareToggle={onCompareToggle}
                isCompared={comparedIds.has(c.id)}
              />
              <p className="text-[11px] text-slate-300 text-center max-w-[205px] line-clamp-2">
                {c.scoutReport}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* TOTW Black-Gold Showcase */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Award className="w-5 h-5 text-amber-400" />
          <h3 className="text-lg font-extrabold text-white tracking-wide">
            TOTW 月度状态黑金卡精选（In-Form 焦点阵容）
          </h3>
        </div>

        <div className="grid grid-cols-1 min-[460px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-y-6 gap-x-4 justify-items-center">
          {totwCards.map((c) => (
            <FutCardView
              key={c.id}
              card={c}
              size="md"
              onClick={onSelectCard}
              onCompareToggle={onCompareToggle}
              isCompared={comparedIds.has(c.id)}
            />
          ))}
        </div>
      </section>

      {/* 4 Analytics Leaderboards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Top Risers */}
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between mb-4">
            <h4 className="flex items-center gap-2 text-sm font-extrabold text-emerald-400 uppercase tracking-wider">
              <TrendingUp className="w-4 h-4" />
              本月能力值飙升红榜 (Top Risers)
            </h4>
            <span className="text-[11px] text-slate-400">环比上月 OVR 涨幅</span>
          </div>
          <div className="space-y-2">
            {topRisers.map((c, i) => (
              <div
                key={c.id}
                onClick={() => onSelectCard(c)}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/75 hover:bg-slate-800/80 border border-slate-800/80 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-5 text-xs font-fut font-bold text-slate-400">#{i + 1}</span>
                  {c.clubLogo && (
                    <img src={c.clubLogo} alt="" className="w-6 h-6 object-contain shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {formatShortBilingualName(c)}{' '}
                      <span className="text-xs font-normal text-slate-400">· {c.position}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {c.leagueName} · {c.clubNameZh} · 底盘 {c.baseOvr}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {/* Mini Multi-month Spark Pills */}
                  <div className="hidden sm:flex items-center gap-1">
                    {c.history.map((h) => (
                      <span
                        key={h.month}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-fut ${
                          h.month === month
                            ? 'bg-emerald-500/20 text-emerald-300 font-bold'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {h.ovr}
                      </span>
                    ))}
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-xs font-extrabold">
                    +{c.ovrDelta}
                  </span>
                  <span className="font-fut text-xl font-bold text-amber-300 w-7 text-right">
                    {c.ovr}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 2. Top Goal & Assist Contributors */}
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between mb-4">
            <h4 className="flex items-center gap-2 text-sm font-extrabold text-amber-400 uppercase tracking-wider">
              <Flame className="w-4 h-4" />
              当月直接参与进球榜 (进球 + 助攻)
            </h4>
            <span className="text-[11px] text-slate-400">单月联赛实战产出</span>
          </div>
          <div className="space-y-2">
            {topScorers.map((c, i) => (
              <div
                key={c.id}
                onClick={() => onSelectCard(c)}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/75 hover:bg-slate-800/80 border border-slate-800/80 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-5 text-xs font-fut font-bold text-slate-400">#{i + 1}</span>
                  {c.clubLogo && (
                    <img src={c.clubLogo} alt="" className="w-6 h-6 object-contain shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {formatShortBilingualName(c)}{' '}
                      <span className="text-xs font-normal text-slate-400">· {c.position}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {c.leagueName} · {c.clubNameZh} · 出战 {c.playerStats?.appearances || 0} 场
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="px-2.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-300 text-xs font-bold">
                    {c.playerStats?.goals || 0}球 {c.playerStats?.assists || 0}助
                  </span>
                  <span className="font-fut text-xl font-bold text-white w-7 text-right">
                    {c.ovr}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 3. Top Performing Head Coaches */}
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between mb-4">
            <h4 className="flex items-center gap-2 text-sm font-extrabold text-sky-400 uppercase tracking-wider">
              <Trophy className="w-4 h-4" />
              当月主教练执教表现红榜
            </h4>
            <span className="text-[11px] text-slate-400">单月战绩与阵型体系</span>
          </div>
          <div className="space-y-2">
            {topCoaches.map((c, i) => (
              <div
                key={c.id}
                onClick={() => onSelectCard(c)}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/75 hover:bg-slate-800/80 border border-slate-800/80 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-5 text-xs font-fut font-bold text-slate-400">#{i + 1}</span>
                  {c.clubLogo && (
                    <img src={c.clubLogo} alt="" className="w-6 h-6 object-contain shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {formatShortBilingualName(c)}{' '}
                      <span className="text-xs font-normal text-sky-300">· {c.formation}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {c.leagueName} · {c.clubNameZh} · {c.tacticalStyle}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {c.coachRecord && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 text-xs font-bold">
                      {c.coachRecord.wins}胜{c.coachRecord.draws}平{c.coachRecord.losses}负
                    </span>
                  )}
                  {c.ovrDelta !== 0 && (
                    <span
                      className={`text-xs font-extrabold ${
                        c.ovrDelta > 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {c.ovrDelta > 0 ? `+${c.ovrDelta}` : c.ovrDelta}
                    </span>
                  )}
                  <span className="font-fut text-xl font-bold text-amber-300 w-7 text-right">
                    {c.ovr}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Monthly Cold-Streak Fallers */}
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between mb-4">
            <h4 className="flex items-center gap-2 text-sm font-extrabold text-rose-400 uppercase tracking-wider">
              <TrendingDown className="w-4 h-4" />
              本月状态低迷下调榜 (Cold Streak)
            </h4>
            <span className="text-[11px] text-slate-400">受球队战绩或状态拖累</span>
          </div>
          <div className="space-y-2">
            {topFallers.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">该范围本月暂无能力值下调角色</p>
            ) : (
              topFallers.map((c, i) => (
                <div
                  key={c.id}
                  onClick={() => onSelectCard(c)}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/75 hover:bg-slate-800/80 border border-slate-800/80 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-5 text-xs font-fut font-bold text-slate-400">#{i + 1}</span>
                    {c.clubLogo && (
                      <img src={c.clubLogo} alt="" className="w-6 h-6 object-contain shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {formatShortBilingualName(c)}{' '}
                        <span className="text-xs font-normal text-slate-400">
                          · {c.role === 'coach' ? '主教练' : c.position}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {c.leagueName} · {c.clubNameZh} · 底盘 {c.baseOvr}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 text-xs font-extrabold">
                      {c.ovrDelta}
                    </span>
                    <span className="font-fut text-xl font-bold text-slate-200 w-7 text-right">
                      {c.ovr}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
