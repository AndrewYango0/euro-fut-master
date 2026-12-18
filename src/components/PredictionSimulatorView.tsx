import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Calculator,
  Calendar as CalendarIcon,
  CheckCircle2,
  Flame,
  Layers,
  PlusCircle,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  AiReviewLedgerDataset,
  LeagueId,
  MatchHubDataset,
  MatchItem,
  SavedSimSlip,
  SimMatchSelection,
  SimOutcomeCode,
  SmartParlay,
} from '../types/football';
import {
  buildSelectionFromPickCode,
  calculateParlaySlip,
  evaluateSavedSlip,
  getMatchEuroOddsMap,
} from '../utils/parlayCalculator';
import {
  computePickOddsAndProb,
  evaluateKellyAndEv,
} from '../utils/quantBacktestEngine';
import { SimSettingsPrefs, SimSubTab } from '../utils/userPreferences';
import { QuantBacktestPanel } from './QuantBacktestPanel';

interface PredictionSimulatorViewProps {
  hub: MatchHubDataset;
  reviewLedger?: AiReviewLedgerDataset | null;
  simSettings: SimSettingsPrefs;
  onUpdateSimSettings: (patch: Partial<SimSettingsPrefs>) => void;
  simSelections: Record<string, SimMatchSelection>;
  savedSlips: SavedSimSlip[];
  onToggleSimOutcome: (matchId: string, code: SimOutcomeCode) => void;
  onToggleSimBanker: (matchId: string) => void;
  onImportSelections: (items: SimMatchSelection[]) => void;
  onClearSimSelections: () => void;
  onSaveSlip: (slip: SavedSimSlip) => void;
  onDeleteSlip: (slipId: string) => void;
  onSelectMatch: (match: MatchItem) => void;
}

export const PredictionSimulatorView: React.FC<PredictionSimulatorViewProps> = ({
  hub,
  reviewLedger = null,
  simSettings,
  onUpdateSimSettings,
  simSelections,
  savedSlips,
  onToggleSimOutcome,
  onToggleSimBanker,
  onImportSelections,
  onClearSimSelections,
  onSaveSlip,
  onDeleteSlip,
  onSelectMatch,
}) => {
  const subTab = simSettings.subTab;
  const slipPoolScope = simSettings.slipPoolScope;
  const leagueFilter = simSettings.leagueFilter;
  const passTypes = simSettings.passTypes;
  const multiplier = simSettings.multiplier;

  const setSubTab = (next: SimSubTab) => onUpdateSimSettings({ subTab: next });
  const setSlipPoolScope = (next: 'pre' | 'recent_post') =>
    onUpdateSimSettings({ slipPoolScope: next });
  const setLeagueFilter = (next: 'all' | LeagueId) =>
    onUpdateSimSettings({ leagueFilter: next });
  const setMultiplier = (next: number) => onUpdateSimSettings({ multiplier: next });

  const [saveToast, setSaveToast] = useState<string | null>(null);

  // Calendar month & selected day
  const [calMonth, setCalMonth] = useState<string>('2026-12');
  const [selectedCalDate, setSelectedCalDate] = useState<string>('2026-12-12');

  const matchMap = useMemo(() => new Map(hub.matches.map((m) => [m.id, m])), [hub.matches]);

  const activeSelectionList = useMemo(() => {
    return Object.values(simSelections)
      .filter((s) => s.outcomes.length > 0 && matchMap.has(s.matchId))
      .map((s) => {
        const m = matchMap.get(s.matchId)!;
        return {
          ...s,
          match: m,
          oddsMap: getMatchEuroOddsMap(m),
        };
      })
      .sort((a, b) => a.match.kickoffUtc.localeCompare(b.match.kickoffUtc));
  }, [simSelections, matchMap]);

  // Compute valid effective passTypes purely from activeSelectionList & persisted passTypes
  const effectivePassTypes = useMemo(() => {
    const n = activeSelectionList.length;
    if (n === 0) return passTypes;
    const maxK = Math.min(8, n);
    const minK = Math.max(
      1,
      activeSelectionList.filter((x) => x.isBanker && n > 1).length
    );
    const valid = passTypes.filter((k) => k >= minK && k <= maxK);
    if (valid.length > 0) return valid;
    return [Math.min(2, maxK) >= minK ? Math.min(2, maxK) : maxK];
  }, [activeSelectionList, passTypes]);

  const calcSummary = useMemo(
    () =>
      calculateParlaySlip(
        activeSelectionList.map((item) => ({
          matchId: item.matchId,
          outcomes: item.outcomes,
          oddsMap: item.oddsMap,
          isBanker: item.isBanker,
        })),
        effectivePassTypes,
        multiplier
      ),
    [activeSelectionList, effectivePassTypes, multiplier]
  );

  const togglePassType = (k: number) => {
    const next = effectivePassTypes.includes(k)
      ? effectivePassTypes.filter((x) => x !== k)
      : [...effectivePassTypes, k].sort((a, b) => a - b);
    onUpdateSimSettings({ passTypes: next.length > 0 ? next : [k] });
  };

  const handleSaveCurrentSlip = () => {
    if (activeSelectionList.length === 0 || calcSummary.totalNotes === 0) return;
    const slip: SavedSimSlip = {
      id: `slip_${Date.now()}`,
      createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      passTypes: effectivePassTypes.filter((k) => calcSummary.availablePassTypes.includes(k)),
      multiplier,
      totalNotes: calcSummary.totalNotes,
      totalPoints: calcSummary.totalPoints,
      minReturn: calcSummary.minReturn,
      maxReturn: calcSummary.maxReturn,
      selections: activeSelectionList.map((item) => ({
        matchId: item.matchId,
        issueCode: item.match.issueCode,
        leagueName: item.match.leagueName,
        homeNameZh: item.match.homeNameZh,
        awayNameZh: item.match.awayNameZh,
        dateBj: item.match.dateBj,
        outcomes: item.outcomes,
        oddsMap: item.oddsMap,
        isBanker: item.isBanker,
      })),
    };
    onSaveSlip(slip);
    setSaveToast('已保存至「我的模拟方案记录」，完场后将自动核对命中结果！');
    window.setTimeout(() => setSaveToast(null), 3500);
  };

  const handleImportSmartParlay = (sp: SmartParlay) => {
    const items = sp.legs.map((leg) => buildSelectionFromPickCode(leg.matchId, leg.pickCode));
    onImportSelections(items);
    onUpdateSimSettings({ passTypes: [2], subTab: 'slip' });
  };

  // Curated AI matches
  const bankerMatches = useMemo(
    () =>
      hub.aiHighlights.bankerMatchIds
        .map((id) => matchMap.get(id))
        .filter((x): x is MatchItem => Boolean(x)),
    [hub.aiHighlights.bankerMatchIds, matchMap]
  );

  const valueMatches = useMemo(
    () =>
      hub.aiHighlights.valueMatchIds
        .map((id) => matchMap.get(id))
        .filter((x): x is MatchItem => Boolean(x)),
    [hub.aiHighlights.valueMatchIds, matchMap]
  );

  const slipCandidateMatches = useMemo(() => {
    const base =
      slipPoolScope === 'pre'
        ? hub.matches.filter((m) => m.status === 'pre' || m.status === 'in')
        : hub.matches
            .filter((m) => m.status === 'post')
            .sort((a, b) => b.kickoffUtc.localeCompare(a.kickoffUtc))
            .slice(0, 60);
    return base.filter((m) => (leagueFilter === 'all' ? true : m.leagueId === leagueFilter));
  }, [hub.matches, slipPoolScope, leagueFilter]);

  // Calendar grid builder
  const calendarData = useMemo(() => {
    const byDate = new Map<string, MatchItem[]>();
    for (const m of hub.matches) {
      if (m.dateBj.startsWith(calMonth)) {
        const arr = byDate.get(m.dateBj) || [];
        arr.push(m);
        byDate.set(m.dateBj, arr);
      }
    }
    const [yrStr, moStr] = calMonth.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr); // 1..12
    const firstDay = new Date(yr, mo - 1, 1);
    const daysInMonth = new Date(yr, mo, 0).getDate();
    // Monday-first offset (0=Mon .. 6=Sun)
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: ({ dateStr: string; day: number; matches: MatchItem[] } | null)[] = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${calMonth}-${String(d).padStart(2, '0')}`;
      cells.push({
        dateStr,
        day: d,
        matches: byDate.get(dateStr) || [],
      });
    }
    return { cells, byDate };
  }, [hub.matches, calMonth]);

  const selectedDayMatches = useMemo(
    () => hub.matches.filter((m) => m.dateBj === selectedCalDate),
    [hub.matches, selectedCalDate]
  );

  return (
    <div className="space-y-5">
      {/* Top Sub-Navigation Bar */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'ai', label: 'AI 智能大数据锦囊', icon: Sparkles },
            {
              id: 'slip',
              label: `3/1/0 模拟选号 & 过关计算器 (${activeSelectionList.length})`,
              icon: Calculator,
            },
            { id: 'backtest', label: '量化回测实验室 & 凯利风控', icon: TrendingUp },
            { id: 'calendar', label: '足彩赛事日历', icon: CalendarIcon },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as any)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
                  subTab === t.id
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'bg-slate-950 text-slate-300 border border-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <span className="text-[11px] text-slate-400">
          免费战术与概率模拟推演工具 · 按每注 2 模拟积分测算组合拆注与理论回报
        </span>
      </div>

      {/* SUB-TAB A: AI Smart Big Data Picks & 2-Leg Parlays (对标 500.com 智能大数据) */}
      {subTab === 'ai' && (
        <div className="space-y-6">
          {/* Smart 2-Leg Parlays */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-amber-300">
                <Layers className="w-4 h-4 text-amber-400" />
                精选 2串1 智能模型组合（结合 FIFA 首发战力差与泊松概率）
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {hub.aiHighlights.smartParlays.map((sp) => (
                <div
                  key={sp.id}
                  className="rounded-2xl bg-gradient-to-b from-amber-500/12 via-slate-900/90 to-slate-950 border border-amber-400/35 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white">{sp.title}</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                      串联回报 {sp.combinedOdds}x
                    </span>
                  </div>

                  <div className="space-y-2">
                    {sp.legs.map((leg) => {
                      const mObj = matchMap.get(leg.matchId);
                      return (
                        <div
                          key={leg.matchId}
                          onClick={() => mObj && onSelectMatch(mObj)}
                          className="p-2.5 rounded-xl bg-slate-950/85 border border-slate-800 hover:border-amber-400/50 cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span>
                              {leg.issueCode} · {leg.leagueName}
                            </span>
                            <span className="text-amber-300 font-bold">
                              荐: {leg.pickLabel} ({leg.odds.toFixed(2)})
                            </span>
                          </div>
                          <div className="text-xs font-bold text-white mt-0.5">{leg.matchTitle}</div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-400">
                      模型联合命中率 <strong className="text-white">{sp.hitProbPct}%</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleImportSmartParlay(sp)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      一键导入选号单
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* High Confidence Bankers & Value Edge Cold-Spots */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Bankers */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="flex items-center gap-1.5 text-sm font-extrabold text-emerald-300">
                <Flame className="w-4 h-4 text-emerald-400" />
                胜平负稳胆锦囊榜（高战力优势场次）
              </h4>
              <div className="space-y-2.5">
                {bankerMatches.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-slate-950/85 border border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        onClick={() => onSelectMatch(m)}
                        className="font-extrabold text-white hover:text-amber-300 cursor-pointer"
                      >
                        {m.issueCode} [{m.leagueName}] {m.homeNameZh} vs {m.awayNameZh}
                      </button>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                        首选 {m.prediction.pickLabel} · 置信 {m.prediction.confidence}%
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {m.prediction.insight}
                    </p>
                    <div className="flex items-center justify-between text-[11px] pt-1">
                      <span className="font-mono text-slate-400">
                        欧指: {m.odds.euro.close.map((v) => v.toFixed(2)).join(' / ')} · 亚盘:{' '}
                        {m.odds.asian.closeLineZh}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onImportSelections([
                            ...Object.values(simSelections),
                            buildSelectionFromPickCode(m.id, m.prediction.pickCode),
                          ]);
                          setSubTab('slip');
                        }}
                        className="text-amber-300 font-bold hover:underline cursor-pointer"
                      >
                        + 加入模拟单
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Value Spots */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="flex items-center gap-1.5 text-sm font-extrabold text-sky-300">
                <TrendingUp className="w-4 h-4 text-sky-400" />
                指数价值偏差榜（AI 胜率显著高于市场隐含概率）
              </h4>
              <div className="space-y-2.5">
                {valueMatches.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-slate-950/85 border border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        onClick={() => onSelectMatch(m)}
                        className="font-extrabold text-white hover:text-amber-300 cursor-pointer"
                      >
                        {m.issueCode} [{m.leagueName}] {m.homeNameZh} vs {m.awayNameZh}
                      </button>
                      <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-extrabold">
                        价值方向: {m.prediction.valueLabel} (+{m.prediction.valueEdgePct}%)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {m.prediction.insight}
                    </p>
                    <div className="flex items-center justify-between text-[11px] pt-1">
                      <span className="font-mono text-slate-400">
                        预期比分: {m.prediction.topScores[0]?.score} ({m.prediction.topScores[0]?.prob}%)
                      </span>
                      {m.prediction.valuePick && (
                        <button
                          type="button"
                          onClick={() => {
                            onToggleSimOutcome(m.id, m.prediction.valuePick!);
                            setSubTab('slip');
                          }}
                          className="text-amber-300 font-bold hover:underline cursor-pointer"
                        >
                          + 搏价值方向
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB B: 3/1/0 Interactive Bet-Slip Simulator & M串1 Parlay Calculator */}
      {subTab === 'slip' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left 8 Cols: Candidate Match Pool */}
          <div className="xl:col-span-8 rounded-2xl bg-slate-900/85 border border-slate-800/90 p-4 space-y-3.5 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800">
                <button
                  type="button"
                  onClick={() => setSlipPoolScope('pre')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    slipPoolScope === 'pre' ? 'bg-amber-400 text-slate-950' : 'text-slate-400'
                  }`}
                >
                  待赛模拟池 ({hub.upcomingCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSlipPoolScope('recent_post')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    slipPoolScope === 'recent_post'
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400'
                  }`}
                >
                  近期完场回测复盘
                </button>
              </div>

              <select
                value={leagueFilter}
                onChange={(e) => setLeagueFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 cursor-pointer"
              >
                <option value="all">全部五大联赛</option>
                <option value="eng.1">英超</option>
                <option value="esp.1">西甲</option>
                <option value="ita.1">意甲</option>
                <option value="ger.1">德甲</option>
                <option value="fra.1">法甲</option>
              </select>
            </div>

            <div className="overflow-x-auto max-h-[620px] overflow-y-auto">
              <table className="w-full text-xs text-center min-w-[660px]">
                <thead className="sticky top-0 bg-slate-950 z-10">
                  <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                    <th className="py-2 px-2">场次/联赛</th>
                    <th className="py-2 px-2">时间</th>
                    <th className="py-2 px-2">对阵 (亚盘)</th>
                    <th className="py-2 px-2">AI 首选</th>
                    <th className="py-2 px-2 w-60">点击选号（支持单选 / 复式双选全包）</th>
                    <th className="py-2 px-2">分析</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {slipCandidateMatches.map((m) => {
                    const sel = simSelections[m.id]?.outcomes || [];
                    const resCode = m.settlement?.resultCode;
                    return (
                      <tr key={m.id} className="hover:bg-slate-800/45">
                        <td className="py-2.5 px-2 whitespace-nowrap text-left">
                          <span className="font-mono text-slate-400 mr-1">{m.issueCode}</span>
                          <span className="font-bold text-amber-300">{m.leagueName}</span>
                        </td>
                        <td className="py-2.5 px-2 font-mono text-[11px] text-slate-400">
                          {m.dateBj.slice(5)} {m.timeBj}
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="font-bold text-white">
                            {m.homeNameZh}{' '}
                            {m.status === 'post' ? (
                              <span className="text-amber-300 font-fut mx-1">
                                {m.homeScore}:{m.awayScore}
                              </span>
                            ) : (
                              <span className="text-slate-500 mx-1">vs</span>
                            )}{' '}
                            {m.awayNameZh}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            让球: {m.odds.asian.closeLineZh}
                          </div>
                        </td>
                        <td className="py-2.5 px-2">
                          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] font-bold text-emerald-300">
                            {m.prediction.pickLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { code: '3' as SimOutcomeCode, label: '主胜', odd: m.odds.euro.close[0] },
                                { code: '1' as SimOutcomeCode, label: '平局', odd: m.odds.euro.close[1] },
                                { code: '0' as SimOutcomeCode, label: '客胜', odd: m.odds.euro.close[2] },
                              ]
                            ).map((btn) => {
                              const active = sel.includes(btn.code);
                              const isHit = resCode === btn.code;
                              return (
                                <button
                                  key={btn.code}
                                  type="button"
                                  onClick={() => onToggleSimOutcome(m.id, btn.code)}
                                  className={`py-1.5 px-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-all ${
                                    active
                                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow'
                                      : isHit
                                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                                  }`}
                                >
                                  <div>
                                    {btn.label}({btn.code})
                                  </div>
                                  <div className="font-mono text-[10px] opacity-85">
                                    {btn.odd.toFixed(2)}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="py-2.5 px-2">
                          <button
                            type="button"
                            onClick={() => onSelectMatch(m)}
                            className="px-2 py-1 rounded bg-sky-500/15 text-sky-300 border border-sky-400/30 text-[11px] font-bold cursor-pointer"
                          >
                            析
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right 4 Cols: Parlay Calculator & Saved Slips History */}
          <div className="xl:col-span-4 space-y-4">
            {/* Active Bet Slip & M串1 Combinatorics Engine */}
            <div className="rounded-2xl bg-slate-900/90 border border-amber-400/40 p-4 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                  <Calculator className="w-4 h-4 text-amber-400" />
                  复式过关模拟计算单 ({activeSelectionList.length} 场)
                </h3>
                {activeSelectionList.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearSimSelections}
                    className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    清空
                  </button>
                )}
              </div>

              {activeSelectionList.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400 space-y-1">
                  <p>暂未选择比赛场次</p>
                  <p className="text-[11px] text-slate-500">
                    请在左侧列表或赛事比分大厅点击 3 / 1 / 0 添加选号（支持复式多选与设胆）
                  </p>
                </div>
              ) : (
                <>
                  {/* Selected Legs List */}
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {activeSelectionList.map((item) => (
                      <div
                        key={item.matchId}
                        className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white truncate">
                            <span className="font-mono text-slate-400 mr-1">
                              {item.match.issueCode}
                            </span>
                            {item.match.homeNameZh} vs {item.match.awayNameZh}
                          </span>
                          <div className="flex items-center gap-1">
                            {activeSelectionList.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onToggleSimBanker(item.matchId)}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold cursor-pointer ${
                                  item.isBanker
                                    ? 'bg-rose-500 text-white'
                                    : 'bg-slate-800 text-slate-400 hover:text-white'
                                }`}
                                title="设胆：所有过关组合均必含本场"
                              >
                                胆
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                item.outcomes.forEach((c) => onToggleSimOutcome(item.matchId, c));
                              }}
                              className="p-0.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {(['3', '1', '0'] as SimOutcomeCode[]).map((c) => {
                            const on = item.outcomes.includes(c);
                            return (
                              <button
                                key={c}
                                type="button"
                                onClick={() => onToggleSimOutcome(item.matchId, c)}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                                  on
                                    ? 'bg-amber-400 text-slate-950'
                                    : 'bg-slate-900 text-slate-500 border border-slate-800'
                                }`}
                              >
                                {c === '3' ? '胜' : c === '1' ? '平' : '负'}({item.oddsMap[c].toFixed(2)})
                              </button>
                            );
                          })}
                        </div>

                        {/* Single-leg EV% & 1/4 Kelly Sizing Badge */}
                        {(() => {
                          const p = item.match.prediction;
                          const probs: [number, number, number] = [
                            p.homeWinProb,
                            p.drawProb,
                            p.awayWinProb,
                          ];
                          let effOdds = 1;
                          let aiProb = 100;
                          if (item.outcomes.length === 3) {
                            const inv =
                              1 / Math.max(1.04, item.oddsMap['3']) +
                              1 / Math.max(1.04, item.oddsMap['1']) +
                              1 / Math.max(1.04, item.oddsMap['0']);
                            effOdds = Number((1 / inv).toFixed(2));
                            aiProb = 99.9;
                          } else {
                            const code =
                              item.outcomes.length === 2
                                ? item.outcomes.includes('3') && item.outcomes.includes('1')
                                  ? '3/1'
                                  : item.outcomes.includes('1') && item.outcomes.includes('0')
                                  ? '1/0'
                                  : '3/0'
                                : item.outcomes[0] || '3';
                            if (code === '3/0') {
                              const oH = Math.max(1.04, item.oddsMap['3']);
                              const oA = Math.max(1.04, item.oddsMap['0']);
                              effOdds = Number(((oH * oA) / (oH + oA)).toFixed(2));
                              aiProb = Number(Math.min(97, p.homeWinProb + p.awayWinProb).toFixed(1));
                            } else {
                              const res = computePickOddsAndProb(
                                code,
                                item.match.odds.euro.close,
                                probs
                              );
                              effOdds = res.effectiveOdds;
                              aiProb = res.aiProbPct;
                            }
                          }
                          const kelly = evaluateKellyAndEv(aiProb, effOdds);
                          const toneCls =
                            kelly.tone === 'emerald'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                              : kelly.tone === 'amber'
                              ? 'bg-amber-400/15 text-amber-300 border-amber-400/30'
                              : kelly.tone === 'rose'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                              : 'bg-slate-900 text-slate-400 border-slate-800';
                          return (
                            <div className="flex items-center justify-between text-[10px] pt-0.5">
                              <span className={`px-1.5 py-0.5 rounded border font-bold ${toneCls}`}>
                                {kelly.ratingLabel} · EV {kelly.evPct >= 0 ? '+' : ''}
                                {kelly.evPct}%
                              </span>
                              <span className="font-mono text-slate-400">
                                1/4凯利建议: <strong className="text-sky-300">{kelly.quarterKellyBankrollPct}%</strong>
                              </span>
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>

                  {/* Pass Type Checkboxes (单关 / 2串1 .. 8串1) */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-800">
                    <div className="text-[11px] font-bold text-slate-300">过关方式选择:</div>
                    <div className="flex flex-wrap gap-1.5">
                      {calcSummary.availablePassTypes.map((k) => {
                        const checked = effectivePassTypes.includes(k);
                        return (
                          <button
                            key={k}
                            type="button"
                            onClick={() => togglePassType(k)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                              checked
                                ? 'bg-amber-400/20 border-amber-400 text-amber-300'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            {k === 1 ? '单关' : `${k}串1`}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Multiplier & Summary Numbers */}
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-400">模拟倍数:</span>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMultiplier(Math.max(1, multiplier - 1))}
                        className="w-6 h-6 rounded bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={multiplier}
                        onChange={(e) =>
                          setMultiplier(Math.max(1, Math.min(999, Number(e.target.value) || 1)))
                        }
                        className="w-14 text-center py-0.5 rounded bg-slate-950 border border-slate-700 text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setMultiplier(Math.min(999, multiplier + 1))}
                        className="w-6 h-6 rounded bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">拆解组合注数:</span>
                      <strong className="text-white font-mono">{calcSummary.totalNotes} 注</strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">模拟投入积分:</span>
                      <strong className="text-amber-300 font-mono">
                        {calcSummary.totalPoints} 积分
                      </strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">理论预计回报:</span>
                      <strong className="text-emerald-400 font-mono">
                        {calcSummary.minReturn} ~ {calcSummary.maxReturn} 积分
                      </strong>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveCurrentSlip}
                    disabled={calcSummary.totalNotes === 0}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-40 shadow-lg"
                  >
                    <BookmarkCheck className="w-4 h-4" />
                    保存模拟方案（自动追踪赛果命中）
                  </button>

                  {saveToast && (
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-300 bg-emerald-950/50 border border-emerald-500/40 rounded-lg p-2">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {saveToast}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Saved Simulation Slips History & Auto Settlement */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
              <h4 className="text-xs font-extrabold text-white">
                我的模拟方案记录 ({savedSlips.length})
              </h4>
              {savedSlips.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  保存的模拟方案将保存在本机浏览器中，已完场比赛会自动对比赛果批改红黑单。
                </p>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                  {savedSlips.map((sl) => {
                    const evalRes = evaluateSavedSlip(sl, matchMap);
                    return (
                      <div
                        key={sl.id}
                        className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-slate-500 font-mono">
                            {sl.createdAt}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                evalRes.status === 'won'
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : evalRes.status === 'lost'
                                  ? 'bg-slate-800 text-slate-400'
                                  : 'bg-amber-500/20 text-amber-300'
                              }`}
                            >
                              {evalRes.status === 'won'
                                ? `红单命中 +${evalRes.actualReturn}`
                                : evalRes.status === 'lost'
                                ? `未命中 (${evalRes.hitLegs}/${evalRes.totalLegs})`
                                : `待开奖 (${evalRes.settledLegs}/${evalRes.totalLegs})`}
                            </span>
                            <button
                              type="button"
                              onClick={() => onDeleteSlip(sl.id)}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="text-[11px] text-slate-300">
                          {sl.passTypes.map((k) => (k === 1 ? '单关' : `${k}串1`)).join(', ')} ·{' '}
                          {sl.totalNotes}注 · {sl.multiplier}倍 (投入 {sl.totalPoints})
                        </div>
                        <div className="space-y-0.5 text-[11px] text-slate-400">
                          {sl.selections.map((leg) => (
                            <div key={leg.matchId} className="truncate">
                              {leg.issueCode} {leg.homeNameZh} vs {leg.awayNameZh}:{' '}
                              <strong className="text-amber-300">{leg.outcomes.join('/')}</strong>
                              {leg.isBanker ? ' [胆]' : ''}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB D: Quantitative Strategy Backtest Lab & Kelly Risk */}
      {subTab === 'backtest' && (
        <QuantBacktestPanel
          hub={hub}
          reviewLedger={reviewLedger}
          simSelections={simSelections}
          onImportSelections={onImportSelections}
          onSwitchToSlip={() => setSubTab('slip')}
          onSelectMatch={onSelectMatch}
        />
      )}

      {/* SUB-TAB C: Football Fixture Calendar (对标 500.com 足彩日历) */}
      {subTab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">五大联赛赛事日历</h3>
              <div className="flex items-center gap-1.5">
                {['2026-09', '2026-10', '2026-11', '2026-12'].map((ym) => (
                  <button
                    key={ym}
                    type="button"
                    onClick={() => {
                      setCalMonth(ym);
                      setSelectedCalDate(`${ym}-12`);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                      calMonth === ym
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-950 text-slate-400 border border-slate-800'
                    }`}
                  >
                    {ym}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-400">
              {['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calendarData.cells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`empty_${idx}`} className="h-20 rounded-xl bg-slate-950/30" />;
                }
                const isSelected = cell.dateStr === selectedCalDate;
                const cnt = cell.matches.length;
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setSelectedCalDate(cell.dateStr)}
                    className={`h-20 rounded-xl p-1.5 text-left border flex flex-col justify-between transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-amber-400/20 border-amber-400'
                        : cnt > 0
                        ? 'bg-slate-950/90 border-slate-800 hover:border-slate-600'
                        : 'bg-slate-950/40 border-slate-900 text-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-white">{cell.day}</span>
                      {cnt > 0 && (
                        <span className="px-1.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                          {cnt}场
                        </span>
                      )}
                    </div>
                    {cnt > 0 && (
                      <div className="text-[10px] text-slate-400 truncate">
                        {cell.matches[0].homeNameZh}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right 5 Cols: Selected Day Match List */}
          <div className="lg:col-span-5 rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
            <h4 className="text-sm font-extrabold text-amber-300">
              {selectedCalDate} 赛程明细 ({selectedDayMatches.length} 场)
            </h4>
            {selectedDayMatches.length === 0 ? (
              <p className="text-xs text-slate-400 py-10 text-center">
                该日期无五大联赛排期，请点击日历中标有场次数的比赛日。
              </p>
            ) : (
              <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
                {selectedDayMatches.map((m) => (
                  <div
                    key={m.id}
                    onClick={() => onSelectMatch(m)}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 hover:border-amber-400/50 text-xs cursor-pointer"
                  >
                    <div>
                      <div className="text-[10px] text-slate-400">
                        {m.issueCode} · {m.leagueName} · {m.timeBj}
                      </div>
                      <div className="font-bold text-white mt-0.5">
                        {m.homeNameZh}{' '}
                        {m.status === 'pre' ? (
                          <span className="text-slate-500">vs</span>
                        ) : (
                          <span className="font-fut text-amber-300 mx-1">
                            {m.homeScore}-{m.awayScore}
                          </span>
                        )}{' '}
                        {m.awayNameZh}
                      </div>
                    </div>
                    <span className="px-2 py-1 rounded bg-sky-500/15 text-sky-300 text-[11px] font-bold shrink-0">
                      析 →
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
