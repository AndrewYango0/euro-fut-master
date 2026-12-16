import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Compass,
  Flame,
  Lock,
  Radio,
  RotateCcw,
  ShieldAlert,
  Sliders,
  UserMinus,
  Zap,
} from 'lucide-react';
import { ClubSummary, FutCard, MatchItem } from '../types/football';
import {
  computeInPlayAnalysis,
  computeLineupWhatIfSimulation,
  InPlayScenarioOverride,
  parseLiveElapsedMinute,
} from '../utils/inPlayEngine';

interface InPlaySandboxPanelProps {
  match: MatchItem;
  homeClub?: ClubSummary | null;
  awayClub?: ClubSummary | null;
  homeSquad: FutCard[];
  awaySquad: FutCard[];
  onAskAgent?: (prompt: string) => void;
}

const FORMATION_CHOICES = [
  '4-2-3-1',
  '4-3-3',
  '3-4-2-1',
  '3-5-2',
  '4-4-2',
  '4-1-4-1',
  '5-3-2',
  '5-4-1',
];

export const InPlaySandboxPanel: React.FC<InPlaySandboxPanelProps> = ({
  match,
  homeClub,
  awayClub,
  homeSquad,
  awaySquad,
  onAskAgent,
}) => {
  const isLiveMatch = match.status === 'in';
  const [subMode, setSubMode] = useState<'inplay' | 'whatif'>(
    isLiveMatch ? 'inplay' : 'inplay'
  );
  const [useSandboxOverride, setUseSandboxOverride] = useState<boolean>(!isLiveMatch);

  const [simState, setSimState] = useState<InPlayScenarioOverride>(() => ({
    minute: isLiveMatch ? parseLiveElapsedMinute(match) : 65,
    homeScore: match.homeScore ?? 0,
    awayScore: match.awayScore ?? 0,
    homeRedCards: match.homeRedCards ?? 0,
    awayRedCards: match.awayRedCards ?? 0,
    momentumBias: 0,
  }));

  const defaultHomeFm =
    match.prediction.deepFactors?.homeFormation ||
    match.officialLineups?.home?.formation ||
    homeClub?.formation ||
    '4-2-3-1';
  const defaultAwayFm =
    match.prediction.deepFactors?.awayFormation ||
    match.officialLineups?.away?.formation ||
    awayClub?.formation ||
    '4-2-3-1';

  const [homeFm, setHomeFm] = useState<string>(defaultHomeFm);
  const [awayFm, setAwayFm] = useState<string>(defaultAwayFm);
  const [excludedHomeIds, setExcludedHomeIds] = useState<string[]>([]);
  const [excludedAwayIds, setExcludedAwayIds] = useState<string[]>([]);

  useEffect(() => {
    const liveNow = match.status === 'in';
    setUseSandboxOverride(!liveNow);
    setSimState({
      minute: liveNow ? parseLiveElapsedMinute(match) : 65,
      homeScore: match.homeScore ?? 0,
      awayScore: match.awayScore ?? 0,
      homeRedCards: match.homeRedCards ?? 0,
      awayRedCards: match.awayRedCards ?? 0,
      momentumBias: 0,
    });
    setHomeFm(defaultHomeFm);
    setAwayFm(defaultAwayFm);
    setExcludedHomeIds([]);
    setExcludedAwayIds([]);
  }, [match.id, match.status]);

  const inPlayResult = useMemo(
    () => computeInPlayAnalysis(match, useSandboxOverride ? simState : null),
    [match, useSandboxOverride, simState]
  );

  const whatIfResult = useMemo(
    () =>
      computeLineupWhatIfSimulation({
        match,
        homeClub,
        awayClub,
        homeSquad,
        awaySquad,
        config: {
          homeFormation: homeFm,
          awayFormation: awayFm,
          excludedHomeCardIds: excludedHomeIds,
          excludedAwayCardIds: excludedAwayIds,
        },
      }),
    [match, homeClub, awayClub, homeSquad, awaySquad, homeFm, awayFm, excludedHomeIds, excludedAwayIds]
  );

  const homeCorePlayers = useMemo(
    () => [...homeSquad].filter((p) => p.role === 'player').sort((a, b) => b.ovr - a.ovr).slice(0, 12),
    [homeSquad]
  );
  const awayCorePlayers = useMemo(
    () => [...awaySquad].filter((p) => p.role === 'player').sort((a, b) => b.ovr - a.ovr).slice(0, 12),
    [awaySquad]
  );

  const toggleExclude = (side: 'home' | 'away', cardId: string) => {
    if (side === 'home') {
      setExcludedHomeIds((prev) =>
        prev.includes(cardId) ? prev.filter((x) => x !== cardId) : [...prev, cardId]
      );
    } else {
      setExcludedAwayIds((prev) =>
        prev.includes(cardId) ? prev.filter((x) => x !== cardId) : [...prev, cardId]
      );
    }
  };

  const formatDelta = (d: number) => `${d > 0 ? '+' : ''}${d.toFixed(1)}%`;

  return (
    <div className="space-y-4">
      {/* Strict Pre-Kickoff Immutability Firewall Notice */}
      <div className="rounded-xl bg-emerald-950/35 border border-emerald-400/35 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-emerald-200">
          <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            <strong className="text-emerald-300">赛前预测快照硬锁定保护中：</strong>
            赛前正式预测【{match.prediction.pickLabel}】（主 {match.prediction.homeWinProb}% / 平{' '}
            {match.prediction.drawProb}% / 客 {match.prediction.awayWinProb}%）已独立封存，
            <strong>本面板滚球推演与沙盒试算绝不改写赛前预测数据</strong>。
          </span>
        </div>
        {onAskAgent && (
          <button
            type="button"
            onClick={() => {
              if (subMode === 'inplay') {
                onAskAgent(
                  `请深度解读 ${match.homeNameZh} vs ${match.awayNameZh} 在 ${inPlayResult.minute}' 比分 ${inPlayResult.currentScore[0]}-${inPlayResult.currentScore[1]}（红牌 ${inPlayResult.redCards[0]}:${inPlayResult.redCards[1]}）下的滚球胜率与下一球走势`
                );
              } else {
                onAskAgent(
                  `请帮我推演 ${match.homeNameZh}(${homeFm}) vs ${match.awayNameZh}(${awayFm}) 的阵型战术克制与阵容变化影响`
                );
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-extrabold text-[11px] shrink-0 cursor-pointer hover:bg-amber-300 transition-colors"
          >
            <Bot className="w-3.5 h-3.5" />
            交给足球大师 Agent 解读
          </button>
        )}
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubMode('inplay')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
              subMode === 'inplay'
                ? 'bg-sky-400 text-slate-950 shadow'
                : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            {isLiveMatch ? '📡 实况滚球动态推演 & 下一球雷达' : '⚡ 滚球动态胜率 & 下一球推演台'}
          </button>
          <button
            type="button"
            onClick={() => setSubMode('whatif')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
              subMode === 'whatif'
                ? 'bg-amber-400 text-slate-950 shadow'
                : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            ♟️ 阵容缺阵 & 变阵 What-If 沙盘
          </button>
        </div>

        {subMode === 'inplay' && isLiveMatch && (
          <button
            type="button"
            onClick={() => setUseSandboxOverride((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
              useSandboxOverride
                ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            {useSandboxOverride ? '当前：手动沙盒试算（点击切回ESPN实况）' : '当前：ESPN实时滚球驱动（点击开启沙盒试算）'}
          </button>
        )}
      </div>

      {subMode === 'inplay' ? (
        <div className="space-y-4">
          {/* Interactive In-Play Scenario Controls when in Sandbox mode */}
          {useSandboxOverride && (
            <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-amber-300">
                  <Sliders className="w-3.5 h-3.5" />
                  🧪 滚球情景沙盒试算器（模拟任意分钟、比分、红牌与围攻态势）
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: "中场 45' (0-0)", min: 45, hs: 0, as: 0, hr: 0, ar: 0, mom: 0 },
                    { label: "65' 主落后反扑 (0-1)", min: 65, hs: 0, as: 1, hr: 0, ar: 0, mom: 3 },
                    { label: "70' 主少一人守平 (1-1)", min: 70, hs: 1, as: 1, hr: 1, ar: 0, mom: -3 },
                    { label: "82' 绝杀围攻期 (1-1)", min: 82, hs: 1, as: 1, hr: 0, ar: 0, mom: 4 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        setSimState({
                          minute: preset.min,
                          homeScore: preset.hs,
                          awayScore: preset.as,
                          homeRedCards: preset.hr,
                          awayRedCards: preset.ar,
                          momentumBias: preset.mom,
                        })
                      }
                      className="px-2 py-0.5 rounded bg-slate-950 hover:bg-slate-800 border border-slate-700 text-[10px] text-slate-300 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                {/* Minute slider */}
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5">
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>比赛时间</span>
                    <strong className="text-sky-300 font-mono">{simState.minute}&apos;</strong>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={90}
                    value={simState.minute}
                    onChange={(e) =>
                      setSimState((s) => ({ ...s, minute: Number(e.target.value) }))
                    }
                    className="w-full accent-sky-400 cursor-pointer"
                  />
                </div>

                {/* Score steppers */}
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5 flex items-center justify-between">
                  <div className="text-center">
                    <div className="text-[10px] text-slate-400 truncate max-w-[72px]">
                      {match.homeNameZh}
                    </div>
                    <div className="flex items-center gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setSimState((s) => ({ ...s, homeScore: Math.max(0, s.homeScore - 1) }))
                        }
                        className="w-5 h-5 rounded bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        -
                      </button>
                      <span className="font-mono font-extrabold text-sm text-amber-300 w-5 text-center">
                        {simState.homeScore}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSimState((s) => ({ ...s, homeScore: Math.min(7, s.homeScore + 1) }))
                        }
                        className="w-5 h-5 rounded bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <span className="text-slate-500 font-bold">:</span>
                  <div className="text-center">
                    <div className="text-[10px] text-slate-400 truncate max-w-[72px]">
                      {match.awayNameZh}
                    </div>
                    <div className="flex items-center gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setSimState((s) => ({ ...s, awayScore: Math.max(0, s.awayScore - 1) }))
                        }
                        className="w-5 h-5 rounded bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        -
                      </button>
                      <span className="font-mono font-extrabold text-sm text-sky-300 w-5 text-center">
                        {simState.awayScore}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSimState((s) => ({ ...s, awayScore: Math.min(7, s.awayScore + 1) }))
                        }
                        className="w-5 h-5 rounded bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {/* Red cards */}
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] text-slate-400">主队红牌</div>
                    <div className="flex items-center gap-1 mt-1">
                      {[0, 1, 2].map((rc) => (
                        <button
                          key={rc}
                          type="button"
                          onClick={() => setSimState((s) => ({ ...s, homeRedCards: rc }))}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                            simState.homeRedCards === rc
                              ? 'bg-rose-500 text-white'
                              : 'bg-slate-900 text-slate-400'
                          }`}
                        >
                          {rc}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">客队红牌</div>
                    <div className="flex items-center gap-1 mt-1">
                      {[0, 1, 2].map((rc) => (
                        <button
                          key={rc}
                          type="button"
                          onClick={() => setSimState((s) => ({ ...s, awayRedCards: rc }))}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                            simState.awayRedCards === rc
                              ? 'bg-rose-500 text-white'
                              : 'bg-slate-900 text-slate-400'
                          }`}
                        >
                          {rc}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Shot momentum slider */}
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5">
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>场上压制态势</span>
                    <strong className="text-amber-300">
                      {(simState.momentumBias ?? 0) > 0
                        ? `主围攻 +${simState.momentumBias}`
                        : (simState.momentumBias ?? 0) < 0
                        ? `客围攻 ${simState.momentumBias}`
                        : '均势'}
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={-5}
                    max={5}
                    value={simState.momentumBias ?? 0}
                    onChange={(e) =>
                      setSimState((s) => ({ ...s, momentumBias: Number(e.target.value) }))
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Side-by-Side Comparison: Locked Pre-Match vs Dynamic In-Play */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left: Locked Pre-Match Baseline */}
            <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-200">
                  <Lock className="w-3.5 h-3.5 text-emerald-400" />
                  🔒 开赛前锁定 AI 胜率预测（静态基准）
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold">
                  主推：{inPlayResult.lockedPreMatchPick}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { label: '主胜 (3)', val: inPlayResult.lockedPreMatchProbs[0], color: 'text-amber-300' },
                  { label: '平局 (1)', val: inPlayResult.lockedPreMatchProbs[1], color: 'text-slate-200' },
                  { label: '客胜 (0)', val: inPlayResult.lockedPreMatchProbs[2], color: 'text-sky-300' },
                ].map((it) => (
                  <div key={it.label} className="rounded-lg bg-slate-950/85 border border-slate-800/90 p-2.5">
                    <div className="text-[11px] text-slate-400">{it.label}</div>
                    <div className={`text-lg font-mono font-extrabold mt-0.5 ${it.color}`}>
                      {it.val.toFixed(1)}%
                    </div>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-800/70">
                <span>
                  赛前锁定预期进球：
                  <strong className="text-slate-200 font-mono ml-1">
                    {match.prediction.homeXg.toFixed(2)} : {match.prediction.awayXg.toFixed(2)}
                  </strong>
                </span>
                <span>赛后复盘唯一核对基准</span>
              </div>
            </div>

            {/* Right: Dynamic In-Play Engine Output */}
            <div className="rounded-xl bg-gradient-to-br from-sky-950/45 via-slate-900 to-slate-950 border border-sky-400/40 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-sky-300">
                  <Zap className="w-3.5 h-3.5 text-sky-400" />
                  {inPlayResult.mode === 'live_actual'
                    ? `📡 实况滚球动态推演 (${inPlayResult.minute}' · ${inPlayResult.currentScore[0]}:${inPlayResult.currentScore[1]})`
                    : `🧪 滚球沙盒动态推演 (${inPlayResult.minute}' · ${inPlayResult.currentScore[0]}:${inPlayResult.currentScore[1]})`}
                </span>
                {inPlayResult.highGoalAlert && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400/50 text-rose-300 text-[10px] font-extrabold animate-pulse">
                    <Flame className="w-3 h-3" />
                    破门高危 {inPlayResult.goalThreatIndex}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  {
                    label: '实时主胜',
                    val: inPlayResult.liveProbs[0],
                    delta: inPlayResult.probShiftVsLocked[0],
                    color: 'text-amber-300',
                  },
                  {
                    label: '实时平局',
                    val: inPlayResult.liveProbs[1],
                    delta: inPlayResult.probShiftVsLocked[1],
                    color: 'text-slate-100',
                  },
                  {
                    label: '实时客胜',
                    val: inPlayResult.liveProbs[2],
                    delta: inPlayResult.probShiftVsLocked[2],
                    color: 'text-sky-300',
                  },
                ].map((it) => (
                  <div key={it.label} className="rounded-lg bg-slate-950/90 border border-sky-500/25 p-2.5">
                    <div className="text-[11px] text-slate-400">{it.label}</div>
                    <div className={`text-lg font-mono font-extrabold mt-0.5 ${it.color}`}>
                      {it.val.toFixed(1)}%
                    </div>
                    <div
                      className={`text-[10px] font-mono font-bold ${
                        it.delta > 0.5
                          ? 'text-emerald-400'
                          : it.delta < -0.5
                          ? 'text-rose-400'
                          : 'text-slate-500'
                      }`}
                    >
                      较赛前 {formatDelta(it.delta)}
                    </div>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                <span>
                  剩余时间预期进球：
                  <strong className="text-sky-300 font-mono ml-1">
                    +{inPlayResult.remHomeXg.toFixed(2)} : +{inPlayResult.remAwayXg.toFixed(2)}
                  </strong>
                </span>
                <span>
                  全场预计总球 <strong className="text-amber-300 font-mono">{inPlayResult.projectedTotalGoals}</strong>{' '}
                  (大 {inPlayResult.ouLine} 球率 <strong className="text-emerald-300">{inPlayResult.liveOverProb}%</strong>)
                </span>
              </div>
            </div>
          </div>

          {/* Next Goal Attribution Bar + Goal Threat + Projected Final Score Matrix */}
          <div className="rounded-xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-amber-300">
                <Activity className="w-3.5 h-3.5" />
                下一粒进球归属概率雷达 & 终场比分矩阵
              </span>
              <span className="text-[11px] text-slate-400">
                破门活跃威胁度：<strong className="text-white font-mono">{inPlayResult.goalThreatIndex}/100</strong>
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-bold">
                <span className="text-amber-300">
                  {match.homeNameZh} 进下一球 {inPlayResult.nextGoal.homePct}%
                </span>
                <span className="text-slate-400">
                  维持 {inPlayResult.currentScore[0]}-{inPlayResult.currentScore[1]} 完场{' '}
                  {inPlayResult.nextGoal.nonePct}%
                </span>
                <span className="text-sky-300">
                  {match.awayNameZh} 进下一球 {inPlayResult.nextGoal.awayPct}%
                </span>
              </div>
              <div className="h-3 rounded-full overflow-hidden flex bg-slate-950 border border-slate-800">
                <div
                  style={{ width: `${inPlayResult.nextGoal.homePct}%` }}
                  className="bg-gradient-to-r from-amber-500 to-amber-300"
                />
                <div
                  style={{ width: `${inPlayResult.nextGoal.nonePct}%` }}
                  className="bg-slate-700"
                />
                <div
                  style={{ width: `${inPlayResult.nextGoal.awayPct}%` }}
                  className="bg-gradient-to-r from-sky-400 to-sky-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] text-slate-400">实时终场比分 Top5：</span>
              {inPlayResult.topFinalScores.map((sc, i) => (
                <span
                  key={sc.score}
                  className={`px-2.5 py-1 rounded-lg border font-mono text-xs font-bold ${
                    i === 0
                      ? 'bg-amber-400/15 border-amber-400/45 text-amber-300'
                      : 'bg-slate-950 border-slate-800 text-slate-300'
                  }`}
                >
                  {sc.score} <span className="text-[10px] opacity-80">({sc.prob}%)</span>
                </span>
              ))}
            </div>

            <ul className="space-y-1 text-xs text-slate-300 pt-2 border-t border-slate-800/80 list-disc pl-4">
              {inPlayResult.keySignalsZh.map((sig, idx) => (
                <li key={idx}>{sig}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        /* What-If Counterfactual Lineup & Formation Sandbox */
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
                <Compass className="w-4 h-4" />
                ♟️ 反事实战术沙盘（点击球员模拟伤缺/轮休，切换阵型模拟变阵克制）
              </span>
              <button
                type="button"
                onClick={() => {
                  setHomeFm(defaultHomeFm);
                  setAwayFm(defaultAwayFm);
                  setExcludedHomeIds([]);
                  setExcludedAwayIds([]);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                重置沙盘
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Home Team Formation & Key Starters Toggle */}
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-amber-300">
                    主队 {match.homeNameZh} (沙盒均评 {whatIfResult.homeSimOvr}{' '}
                    {whatIfResult.homeOvrDelta !== 0 && (
                      <span className="text-rose-400 font-mono">
                        {whatIfResult.homeOvrDelta > 0 ? '+' : ''}
                        {whatIfResult.homeOvrDelta}
                      </span>
                    )}
                    )
                  </span>
                  <select
                    value={homeFm}
                    onChange={(e) => setHomeFm(e.target.value)}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-amber-300 cursor-pointer"
                  >
                    {FORMATION_CHOICES.map((fm) => (
                      <option key={fm} value={fm}>
                        阵型 {fm}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {homeCorePlayers.map((p) => {
                    const excluded = excludedHomeIds.includes(p.id);
                    const avail = p.weeklyIntel?.availability;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleExclude('home', p.id)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-all ${
                          excluded
                            ? 'bg-rose-950/60 border-rose-500/50 text-rose-300 line-through'
                            : avail === 'injured' || avail === 'suspended'
                            ? 'bg-slate-900/70 border-amber-500/40 text-amber-200'
                            : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-amber-400/50'
                        }`}
                        title="点击模拟该核心球员缺席/出战"
                      >
                        {excluded && <UserMinus className="w-3 h-3 text-rose-400" />}
                        <span>{p.nameZh || p.shortName}</span>
                        <span className="font-mono text-[10px] text-amber-400">{p.ovr}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Away Team Formation & Key Starters Toggle */}
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-sky-300">
                    客队 {match.awayNameZh} (沙盒均评 {whatIfResult.awaySimOvr}{' '}
                    {whatIfResult.awayOvrDelta !== 0 && (
                      <span className="text-rose-400 font-mono">
                        {whatIfResult.awayOvrDelta > 0 ? '+' : ''}
                        {whatIfResult.awayOvrDelta}
                      </span>
                    )}
                    )
                  </span>
                  <select
                    value={awayFm}
                    onChange={(e) => setAwayFm(e.target.value)}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-sky-300 cursor-pointer"
                  >
                    {FORMATION_CHOICES.map((fm) => (
                      <option key={fm} value={fm}>
                        阵型 {fm}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {awayCorePlayers.map((p) => {
                    const excluded = excludedAwayIds.includes(p.id);
                    const avail = p.weeklyIntel?.availability;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleExclude('away', p.id)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-all ${
                          excluded
                            ? 'bg-rose-950/60 border-rose-500/50 text-rose-300 line-through'
                            : avail === 'injured' || avail === 'suspended'
                            ? 'bg-slate-900/70 border-amber-500/40 text-amber-200'
                            : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-sky-400/50'
                        }`}
                        title="点击模拟该核心球员缺席/出战"
                      >
                        {excluded && <UserMinus className="w-3 h-3 text-rose-400" />}
                        <span>{p.nameZh || p.shortName}</span>
                        <span className="font-mono text-[10px] text-sky-400">{p.ovr}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Counterfactual Output Summary */}
            <div className="rounded-xl bg-gradient-to-r from-amber-500/10 via-slate-950 to-sky-500/10 border border-amber-400/30 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold text-white">
                  🧪 沙盒反事实推演倾向：<span className="text-amber-300">{whatIfResult.simPickLabel}</span>{' '}
                  <span className="text-slate-400 font-normal">
                    （模拟 xG {whatIfResult.simHomeXg} : {whatIfResult.simAwayXg}）
                  </span>
                </span>
                <span className="text-[11px] text-emerald-300 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  不影响正式赛前预测【{match.prediction.pickLabel}】
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { label: '沙盒主胜', val: whatIfResult.simProbs[0], d: whatIfResult.probDeltas[0], c: 'text-amber-300' },
                  { label: '沙盒平局', val: whatIfResult.simProbs[1], d: whatIfResult.probDeltas[1], c: 'text-slate-200' },
                  { label: '沙盒客胜', val: whatIfResult.simProbs[2], d: whatIfResult.probDeltas[2], c: 'text-sky-300' },
                ].map((col) => (
                  <div key={col.label} className="rounded-lg bg-slate-900/90 border border-slate-800 p-2">
                    <div className="text-[10px] text-slate-400">{col.label}</div>
                    <div className={`text-base font-mono font-extrabold ${col.c}`}>{col.val}%</div>
                    <div
                      className={`text-[10px] font-mono ${
                        col.d > 0.3 ? 'text-emerald-400' : col.d < -0.3 ? 'text-rose-400' : 'text-slate-500'
                      }`}
                    >
                      较锁定值 {formatDelta(col.d)}
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-xs text-slate-300">{whatIfResult.tacticalNoteZh}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
