import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  CheckCircle2,
  Filter,
  Flame,
  Layers,
  Lock,
  PlusCircle,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  AiReviewLedgerDataset,
  LeagueId,
  MatchHubDataset,
  MatchItem,
  SimMatchSelection,
} from '../types/football';
import {
  BacktestPickMode,
  BacktestStakingMode,
  buildSimSelectionsFromPicks,
  DEFAULT_BACKTEST_FILTER,
  runHistoricalStrategyBacktest,
  StrategyBacktestFilter,
} from '../utils/quantBacktestEngine';

interface QuantBacktestPanelProps {
  hub: MatchHubDataset;
  reviewLedger: AiReviewLedgerDataset | null;
  simSelections: Record<string, SimMatchSelection>;
  onImportSelections: (items: SimMatchSelection[]) => void;
  onSwitchToSlip: () => void;
  onSelectMatch: (match: MatchItem) => void;
}

const LEAGUE_OPTIONS: { id: 'all' | LeagueId; label: string }[] = [
  { id: 'all', label: '全五大联赛' },
  { id: 'eng.1', label: '英超' },
  { id: 'esp.1', label: '西甲' },
  { id: 'ita.1', label: '意甲' },
  { id: 'ger.1', label: '德甲' },
  { id: 'fra.1', label: '法甲' },
];

const PICK_MODE_OPTIONS: { id: BacktestPickMode; label: string }[] = [
  { id: 'single_only', label: '仅单选主推 (3/1/0)' },
  { id: 'banker_only', label: '仅高置信稳胆' },
  { id: 'all', label: '全部主推 (含双选)' },
  { id: 'double_only', label: '仅双选荷兰注 (3/1,1/0)' },
  { id: 'value_only', label: '仅 AI 正EV博冷' },
];

export const QuantBacktestPanel: React.FC<QuantBacktestPanelProps> = ({
  hub,
  reviewLedger,
  simSelections,
  onImportSelections,
  onSwitchToSlip,
  onSelectMatch,
}) => {
  const [filter, setFilter] = useState<StrategyBacktestFilter>(DEFAULT_BACKTEST_FILTER);
  const [importBanner, setImportBanner] = useState<string | null>(null);

  const patchFilter = (patch: Partial<StrategyBacktestFilter>) => {
    setFilter((prev) => ({ ...prev, ...patch }));
  };

  const report = useMemo(
    () => runHistoricalStrategyBacktest(hub, reviewLedger, filter),
    [hub, reviewLedger, filter]
  );

  // Build SVG path for equity curve
  const chartGeometry = useMemo(() => {
    const pts = report.equityCurve;
    const W = 640;
    const H = 200;
    const padX = 38;
    const padY = 22;
    if (pts.length <= 1) {
      return {
        W,
        H,
        zeroY: H / 2,
        linePath: `M ${padX} ${H / 2} L ${W - padX} ${H / 2}`,
        areaPath: '',
        minEq: 0,
        maxEq: 0,
        endX: W - padX,
        endY: H / 2,
      };
    }

    let minEq = 0;
    let maxEq = 0;
    for (const p of pts) {
      if (p.equity < minEq) minEq = p.equity;
      if (p.equity > maxEq) maxEq = p.equity;
    }
    const span = Math.max(4, maxEq - minEq);
    const lo = minEq - span * 0.1;
    const hi = maxEq + span * 0.1;
    const range = Math.max(1, hi - lo);

    const toX = (i: number) =>
      padX + (i / Math.max(1, pts.length - 1)) * (W - padX * 2);
    const toY = (eq: number) =>
      padY + ((hi - eq) / range) * (H - padY * 2);

    const zeroY = toY(0);
    const coords = pts.map((p, idx) => ({
      x: Number(toX(idx).toFixed(1)),
      y: Number(toY(p.equity).toFixed(1)),
    }));

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
      .join(' ');
    const first = coords[0]!;
    const last = coords[coords.length - 1]!;
    const areaPath = `${linePath} L ${last.x} ${Number(zeroY.toFixed(1))} L ${first.x} ${Number(
      zeroY.toFixed(1)
    )} Z`;

    return {
      W,
      H,
      zeroY: Number(zeroY.toFixed(1)),
      linePath,
      areaPath,
      minEq,
      maxEq,
      endX: last.x,
      endY: last.y,
    };
  }, [report.equityCurve]);

  const applyPreset = (presetId: string) => {
    if (presetId === 'core_single') {
      setFilter({
        ...DEFAULT_BACKTEST_FILTER,
        pickMode: 'single_only',
        minConfidence: 64,
        minOdds: 1.3,
        maxOdds: 3.4,
        excludeMarketFade: true,
        excludeEuroFatigue: false,
        onlyExperienceCorrected: false,
      });
    } else if (presetId === 'banker_kelly') {
      setFilter({
        ...DEFAULT_BACKTEST_FILTER,
        pickMode: 'banker_only',
        minConfidence: 68,
        minOdds: 1.22,
        maxOdds: 2.35,
        excludeMarketFade: true,
        excludeEuroFatigue: true,
        stakingMode: 'quarter_kelly',
      });
    } else if (presetId === 'double_dutch') {
      setFilter({
        ...DEFAULT_BACKTEST_FILTER,
        pickMode: 'double_only',
        minConfidence: 56,
        minOdds: 1.18,
        maxOdds: 2.2,
        excludeMarketFade: false,
        stakingMode: 'flat',
      });
    } else if (presetId === 'value_edge') {
      setFilter({
        ...DEFAULT_BACKTEST_FILTER,
        pickMode: 'value_only',
        minConfidence: 52,
        minOdds: 2.05,
        maxOdds: 5.5,
        excludeMarketFade: false,
        stakingMode: 'quarter_kelly',
      });
    } else if (presetId === 'exp_corrected') {
      setFilter({
        ...DEFAULT_BACKTEST_FILTER,
        pickMode: 'all',
        minConfidence: 55,
        minOdds: 1.15,
        maxOdds: 4.5,
        onlyExperienceCorrected: true,
        excludeMarketFade: false,
      });
    }
  };

  const handleBatchImportQualified = () => {
    if (report.qualifiedUpcoming.length === 0) return;
    const batch = report.qualifiedUpcoming.slice(0, 6);
    const sels = buildSimSelectionsFromPicks(
      batch.map((q, idx) => ({
        matchId: q.match.id,
        pickCode: q.pickCode,
        isBanker: idx === 0 && q.match.prediction.isBanker,
      }))
    );
    onImportSelections(sels);
    setImportBanner(`已将 ${batch.length} 场符合当前量化策略的待赛导入 3/1/0 选号单！`);
    window.setTimeout(() => setImportBanner(null), 4000);
  };

  const handleSingleImport = (matchId: string, pickCode: string, isBanker: boolean) => {
    onImportSelections(buildSimSelectionsFromPicks([{ matchId, pickCode, isBanker }]));
    setImportBanner('已加入 3/1/0 模拟选号单，可随时切往过关计算器组合方案。');
    window.setTimeout(() => setImportBanner(null), 3200);
  };

  const isPositive = report.netProfitUnits >= 0;

  return (
    <div className="space-y-5">
      {/* Header & Strategy Presets */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-[#10192e] to-slate-900 border border-amber-400/30 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-[11px] font-extrabold mb-1.5">
              <Lock className="w-3 h-3" />
              严格基于赛前锁定预测账本 · 零事后偷看偏差 (Zero Look-Ahead Bias)
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-amber-400" />
              量化策略回测实验室 & 1/4 凯利动态仓位风控
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              在 {reviewLedger?.reviews.length ?? 0} 场已完场复盘样本上执行多因子条件回测（双选采用精确荷兰注对冲赔率），并自动筛出本轮符合同源正收益策略的待赛场次。
            </p>
          </div>

          <button
            type="button"
            onClick={() => setFilter(DEFAULT_BACKTEST_FILTER)}
            className="self-start lg:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复默认基准策略
          </button>
        </div>

        {/* 5 Curated Strategy Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-[11px] font-bold text-slate-400 mr-1">一键策略模板:</span>
          {[
            { id: 'core_single', label: '🎯 稳健单选核心 (≥64% + 避诱盘)' },
            { id: 'banker_kelly', label: '🔥 高置信稳胆 + 1/4凯利' },
            { id: 'double_dutch', label: '🛡️ 双选荷兰注防守流' },
            { id: 'value_edge', label: '💎 AI 超额正EV博冷流' },
            { id: 'exp_corrected', label: '🧠 复盘经验纠偏专项' },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className="px-3 py-1.5 rounded-xl bg-slate-950 hover:border-amber-400/50 border border-slate-800 text-xs font-bold text-slate-200 cursor-pointer transition-all"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Multi-Dimension Filter Matrix */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
          <Filter className="w-3.5 h-3.5 text-amber-400" />
          回测因子与风控参数矩阵
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 text-xs">
          {/* League */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400">目标联赛范围</label>
            <select
              value={filter.leagueId}
              onChange={(e) => patchFilter({ leagueId: e.target.value as 'all' | LeagueId })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold"
            >
              {LEAGUE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {/* Pick Mode */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400">选号策略模式</label>
            <select
              value={filter.pickMode}
              onChange={(e) => patchFilter({ pickMode: e.target.value as BacktestPickMode })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold"
            >
              {PICK_MODE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {/* Staking Mode */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400">资金管理 / 仓位模型</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'flat', label: '平注 1.0u' },
                  { id: 'quarter_kelly', label: '1/4 凯利仓位' },
                ] as { id: BacktestStakingMode; label: string }[]
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => patchFilter({ stakingMode: st.id })}
                  className={`py-2 px-2.5 rounded-xl font-extrabold border cursor-pointer ${
                    filter.stakingMode === st.id
                      ? 'bg-amber-400 text-slate-950 border-amber-400'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Snapshot Scope */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400">历史快照账本口径</label>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { id: 'all', label: '全赛季样本' },
                { id: 'frozen_only', label: '仅冻结快照' },
              ].map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() =>
                    patchFilter({ snapshotScope: sc.id as 'all' | 'frozen_only' })
                  }
                  className={`py-2 px-2.5 rounded-xl font-extrabold border cursor-pointer ${
                    filter.snapshotScope === sc.id
                      ? 'bg-sky-500/20 text-sky-300 border-sky-400/50'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 2: Sliders & Risk Toggles */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-slate-800/80 items-center text-xs">
          <div className="lg:col-span-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-400">最低 AI 置信度门槛</span>
              <span className="font-mono font-extrabold text-amber-300">
                ≥ {filter.minConfidence}%
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={82}
              step={1}
              value={filter.minConfidence}
              onChange={(e) => patchFilter({ minConfidence: Number(e.target.value) })}
              className="w-full accent-amber-400 cursor-pointer"
            />
          </div>

          <div className="lg:col-span-3 flex items-center gap-2">
            <div className="flex-1 space-y-1">
              <label className="text-[11px] font-bold text-slate-400">最低赔率</label>
              <input
                type="number"
                step="0.05"
                min={1.05}
                max={4.5}
                value={filter.minOdds}
                onChange={(e) =>
                  patchFilter({ minOdds: Math.max(1.05, Number(e.target.value) || 1.1) })
                }
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
            </div>
            <div className="flex-1 space-y-1">
              <label className="text-[11px] font-bold text-slate-400">最高赔率</label>
              <input
                type="number"
                step="0.1"
                min={1.3}
                max={9.0}
                value={filter.maxOdds}
                onChange={(e) =>
                  patchFilter({ maxOdds: Math.max(1.3, Number(e.target.value) || 3.6) })
                }
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => patchFilter({ excludeMarketFade: !filter.excludeMarketFade })}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border cursor-pointer ${
                filter.excludeMarketFade
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              {filter.excludeMarketFade ? '✓ ' : ''}剔除欧亚诱盘背离场次
            </button>
            <button
              type="button"
              onClick={() => patchFilter({ excludeEuroFatigue: !filter.excludeEuroFatigue })}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border cursor-pointer ${
                filter.excludeEuroFatigue
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              {filter.excludeEuroFatigue ? '✓ ' : ''}剔除欧战跨线疲劳场次
            </button>
            <button
              type="button"
              onClick={() =>
                patchFilter({ onlyExperienceCorrected: !filter.onlyExperienceCorrected })
              }
              className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border cursor-pointer ${
                filter.onlyExperienceCorrected
                  ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              {filter.onlyExperienceCorrected ? '✓ ' : ''}仅看 AI 经验纠偏场
            </button>
          </div>
        </div>
      </div>

      {/* 4 Quantitative KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-1">
          <div className="text-[11px] font-bold text-slate-400 flex items-center justify-between">
            <span>触发场次 & 实盘命中率</span>
            <ShieldCheck className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-fut font-extrabold text-white">
            {report.winRatePct}%
          </div>
          <div className="text-[11px] text-slate-400">
            共 <strong className="text-white">{report.totalTrades}</strong> 场 ·{' '}
            <span className="text-emerald-400 font-bold">{report.hits} 红</span> /{' '}
            <span className="text-rose-400 font-bold">{report.misses} 黑</span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-1">
          <div className="text-[11px] font-bold text-slate-400 flex items-center justify-between">
            <span>累计净盈亏 & 投资回报率 (ROI)</span>
            <TrendingUp
              className={`w-4 h-4 ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}
            />
          </div>
          <div
            className={`text-2xl font-fut font-extrabold ${
              isPositive ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {report.netProfitUnits >= 0 ? '+' : ''}
            {report.netProfitUnits.toFixed(2)}u{' '}
            <span className="text-base">
              ({report.roiPct >= 0 ? '+' : ''}
              {report.roiPct}%)
            </span>
          </div>
          <div className="text-[11px] text-slate-400">
            累计投入仓位: <strong className="text-white font-mono">{report.totalStakedUnits}u</strong>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-1">
          <div className="text-[11px] font-bold text-slate-400 flex items-center justify-between">
            <span>最大回撤 & 连红连黑极值</span>
            <Activity className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-fut font-extrabold text-amber-300">
            -{report.maxDrawdownUnits.toFixed(2)}u
          </div>
          <div className="text-[11px] text-slate-400">
            最长 <span className="text-emerald-400 font-bold">{report.maxWinStreak} 连红</span> ·{' '}
            最长 <span className="text-rose-400 font-bold">{report.maxLossStreak} 连黑</span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-1">
          <div className="text-[11px] font-bold text-slate-400 flex items-center justify-between">
            <span>成交均赔 & 待赛信号匹配</span>
            <Award className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-2xl font-fut font-extrabold text-white">
            {report.avgOdds.toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-400">
            当前待赛命中策略:{' '}
            <strong className="text-amber-300">{report.qualifiedUpcoming.length} 场</strong>
          </div>
        </div>
      </div>

      {/* Equity Curve + 5-League Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              策略资金累计净值曲线 (Cumulative Equity Curve)
            </h4>
            <span className="text-[11px] font-mono text-slate-400">
              峰值 +{chartGeometry.maxEq.toFixed(1)}u / 谷值 {chartGeometry.minEq.toFixed(1)}u
            </span>
          </div>

          {report.totalTrades === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-slate-400">
              当前筛选条件过于严苛，暂无命中历史回测样本，请适当放宽置信度或赔率区间。
            </div>
          ) : (
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-2">
              <svg
                viewBox={`0 0 ${chartGeometry.W} ${chartGeometry.H}`}
                className="w-full h-48 overflow-visible"
              >
                <defs>
                  <linearGradient id="quantEqGradPos" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity="0.32" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="quantEqGradNeg" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.03" />
                  </linearGradient>
                </defs>

                {/* Zero Baseline */}
                <line
                  x1={32}
                  y1={chartGeometry.zeroY}
                  x2={chartGeometry.W - 24}
                  y2={chartGeometry.zeroY}
                  stroke="#64748b"
                  strokeDasharray="4 4"
                  strokeWidth={1}
                />
                <text
                  x={6}
                  y={chartGeometry.zeroY + 4}
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  0u
                </text>

                {chartGeometry.areaPath && (
                  <path
                    d={chartGeometry.areaPath}
                    fill={isPositive ? 'url(#quantEqGradPos)' : 'url(#quantEqGradNeg)'}
                  />
                )}
                <path
                  d={chartGeometry.linePath}
                  fill="none"
                  stroke={isPositive ? '#10b981' : '#f43f5e'}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={chartGeometry.endX}
                  cy={chartGeometry.endY}
                  r={4.2}
                  fill={isPositive ? '#10b981' : '#f43f5e'}
                />
              </svg>
            </div>
          )}
        </div>

        {/* Per-League Attribution */}
        <div className="lg:col-span-5 rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
          <h4 className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-amber-400" />
            分联赛阿尔法收益拆解
          </h4>
          {report.leagueBreakdown.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">暂无分联赛交易统计</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                    <th className="text-left py-2">联赛</th>
                    <th className="text-right py-2">场次</th>
                    <th className="text-right py-2">命中率</th>
                    <th className="text-right py-2">净盈亏</th>
                    <th className="text-right py-2">ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {report.leagueBreakdown.map((lg) => (
                    <tr key={lg.leagueId}>
                      <td className="py-2 font-bold text-white">{lg.leagueName}</td>
                      <td className="py-2 text-right font-mono text-slate-300">
                        {lg.hits}/{lg.trades}
                      </td>
                      <td className="py-2 text-right font-mono text-slate-200">
                        {lg.winRatePct}%
                      </td>
                      <td
                        className={`py-2 text-right font-mono font-bold ${
                          lg.netPnlUnits >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {lg.netPnlUnits >= 0 ? '+' : ''}
                        {lg.netPnlUnits.toFixed(2)}u
                      </td>
                      <td
                        className={`py-2 text-right font-mono font-bold ${
                          lg.roiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {lg.roiPct >= 0 ? '+' : ''}
                        {lg.roiPct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Upcoming Qualified Picks & 1-Click Import to 3/1/0 Slip */}
      <div className="rounded-2xl bg-slate-900/90 border border-amber-400/35 p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h4 className="text-sm font-extrabold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              本轮符合当前策略的待赛精选池 ({report.qualifiedUpcoming.length} 场)
            </h4>
            <p className="text-[11px] text-slate-400">
              以下未开赛场次的赛前锁定预测完全满足上方筛选条件，附带正期望值 (EV%) 与 1/4 凯利建议仓位占比。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {report.qualifiedUpcoming.length > 0 && (
              <button
                type="button"
                onClick={handleBatchImportQualified}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer shadow"
              >
                <Flame className="w-3.5 h-3.5" />
                一键导入前 {Math.min(6, report.qualifiedUpcoming.length)} 场至 3/1/0 选号单
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchToSlip}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 hover:text-white cursor-pointer"
            >
              前往过关计算器 →
            </button>
          </div>
        </div>

        {importBanner && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs font-bold text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {importBanner}
          </div>
        )}

        {report.qualifiedUpcoming.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 flex items-center justify-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            当前待赛池暂无同时满足该置信度与赔率门槛的场次，可适度微调上方参数。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {report.qualifiedUpcoming.map((q) => {
              const m = q.match;
              const inSlip = Boolean(
                simSelections[m.id] && simSelections[m.id]!.outcomes.length > 0
              );
              return (
                <div
                  key={m.id}
                  className="rounded-xl bg-slate-950 border border-slate-800 hover:border-amber-400/40 p-3 space-y-2 text-xs transition-all"
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {m.issueCode} · {m.leagueName} · {m.dateBj.slice(5)} {m.timeBj}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 font-mono font-bold">
                      置信 {m.prediction.confidence}%
                    </span>
                  </div>

                  <div
                    onClick={() => onSelectMatch(m)}
                    className="font-extrabold text-white text-sm hover:text-amber-300 cursor-pointer flex items-center justify-between"
                  >
                    <span className="truncate">
                      {m.homeNameZh} <span className="text-slate-500 mx-1">vs</span> {m.awayNameZh}
                    </span>
                    <span className="text-[11px] text-sky-400 shrink-0 ml-2">详情 →</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-amber-300 font-extrabold">
                      方向: {q.pickLabel} ({q.pickCode})
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-200 font-mono">
                      赔率 {q.effectiveOdds.toFixed(2)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-mono font-bold ${
                        q.evPct >= 0
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-900 text-slate-400'
                      }`}
                    >
                      EV {q.evPct >= 0 ? '+' : ''}
                      {q.evPct}%
                    </span>
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono font-bold">
                      1/4凯利 {q.quarterKellyPct}%
                    </span>
                  </div>

                  <div className="pt-1 flex items-center justify-between border-t border-slate-800/80">
                    <span className="text-[11px] text-slate-400">
                      建议投入: <strong className="text-white font-mono">{q.recommendedUnits}u</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleSingleImport(m.id, q.pickCode, m.prediction.isBanker)
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                        inSlip
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                      }`}
                    >
                      <PlusCircle className="w-3 h-3" />
                      {inSlip ? '已在选号单' : '加入选号单'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent 24 Historical Backtest Trades Table */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs sm:text-sm font-extrabold text-white">
            最近 {report.recentTrades.length} 笔历史回测交割流水（点击对阵可调阅单场复盘报告）
          </h4>
          <span className="text-[11px] text-slate-400">按完场时间倒序展示</span>
        </div>

        {report.recentTrades.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">暂无符合条件的历史交割记录</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                  <th className="text-left py-2 px-2">日期 / 期号</th>
                  <th className="text-left py-2 px-2">联赛</th>
                  <th className="text-left py-2 px-2">对阵</th>
                  <th className="text-left py-2 px-2">策略选号</th>
                  <th className="text-center py-2 px-2">赛果</th>
                  <th className="text-right py-2 px-2">赔率</th>
                  <th className="text-right py-2 px-2">仓位</th>
                  <th className="text-right py-2 px-2">单场盈亏</th>
                  <th className="text-right py-2 px-2">累计净值</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {report.recentTrades.map((t) => {
                  const matchObj = hub.matches.find((x) => x.id === t.matchId);
                  return (
                    <tr
                      key={t.matchId}
                      onClick={() => matchObj && onSelectMatch(matchObj)}
                      className="hover:bg-slate-800/40 cursor-pointer"
                    >
                      <td className="py-2 px-2 font-mono text-slate-400">
                        {t.dateBj.slice(5)} · {t.issueCode}
                      </td>
                      <td className="py-2 px-2 text-slate-300">{t.leagueName}</td>
                      <td className="py-2 px-2 font-bold text-white">{t.matchTitle}</td>
                      <td className="py-2 px-2 text-amber-300 font-bold">
                        {t.pickLabel} ({t.pickCode})
                      </td>
                      <td className="py-2 px-2 text-center font-mono">
                        <span className="text-white font-bold">{t.actualScore}</span>{' '}
                        <span
                          className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                            t.hit
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {t.hit ? '红' : '黑'}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-200">
                        {t.effectiveOdds.toFixed(2)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-300">
                        {t.stakeUnits.toFixed(2)}u
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono font-bold ${
                          t.pnlUnits >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {t.pnlUnits >= 0 ? '+' : ''}
                        {t.pnlUnits.toFixed(2)}u
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono font-bold ${
                          t.cumEquityUnits >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {t.cumEquityUnits >= 0 ? '+' : ''}
                        {t.cumEquityUnits.toFixed(2)}u
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
