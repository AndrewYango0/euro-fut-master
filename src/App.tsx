import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Compass,
  Database,
  GitCompare,
  Info,
  Loader2,
  Sparkles,
  Terminal,
  Trophy,
  X,
} from 'lucide-react';
import { CardDetailModal } from './components/CardDetailModal';
import { ComparePkView } from './components/ComparePkView';
import { DatabaseExplorerView } from './components/DatabaseExplorerView';
import { TacticalBoardView } from './components/TacticalBoardView';
import { TrendsLeaderboardView } from './components/TrendsLeaderboardView';
import { DatasetIndex, FutCard, MonthlyDataset } from './types/football';

type ActiveTab = 'explorer' | 'trends' | 'tactics' | 'pk';

export const App: React.FC = () => {
  const [indexData, setIndexData] = useState<DatasetIndex | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [datasetCache, setDatasetCache] = useState<Record<string, MonthlyDataset>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('explorer');
  const [activeCard, setActiveCard] = useState<FutCard | null>(null);
  const [comparedIds, setComparedIds] = useState<string[]>([]);
  const [targetClubId, setTargetClubId] = useState<string | null>(null);
  const [showPipelineModal, setShowPipelineModal] = useState<boolean>(false);

  // Load dataset index on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const res = await fetch('./data/index.json');
        if (!res.ok) throw new Error(`无法加载月度索引 (HTTP ${res.status})`);
        const idx: DatasetIndex = await res.json();
        if (cancelled) return;
        setIndexData(idx);
        // Default to latest full match month or latestMonth
        const initial = idx.latestMonth || idx.availableMonths[0]?.month || '';
        setSelectedMonth(initial);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '数据索引加载失败');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load monthly dataset whenever selectedMonth changes
  useEffect(() => {
    if (!selectedMonth) return;
    if (datasetCache[selectedMonth]) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const res = await fetch(`./data/months/${selectedMonth}.json`);
        if (!res.ok) throw new Error(`无法加载 ${selectedMonth} 月刊数据`);
        const ds: MonthlyDataset = await res.json();
        if (cancelled) return;
        setDatasetCache((prev) => ({ ...prev, [selectedMonth]: ds }));
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '月刊数据读取失败');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedMonth, datasetCache]);

  const currentDataset = selectedMonth ? datasetCache[selectedMonth] : null;

  const comparedIdSet = useMemo(() => new Set(comparedIds), [comparedIds]);

  const comparedCards = useMemo(() => {
    if (!currentDataset) return [];
    const map = new Map(currentDataset.cards.map((c) => [c.id, c]));
    return comparedIds.map((id) => map.get(id)).filter((x): x is FutCard => Boolean(x));
  }, [currentDataset, comparedIds]);

  const handleCompareToggle = (card: FutCard, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setComparedIds((prev) => {
      if (prev.includes(card.id)) {
        return prev.filter((id) => id !== card.id);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), card.id];
      }
      return [...prev, card.id];
    });
  };

  const handleJumpToClub = (clubId: string) => {
    setTargetClubId(clubId);
    setActiveTab('tactics');
  };

  const statsSummary = useMemo(() => {
    if (!currentDataset) return { potm: 0, totw: 0, risers: 0 };
    let potm = 0;
    let totw = 0;
    let risers = 0;
    for (const c of currentDataset.cards) {
      if (c.rarity === 'potm') potm++;
      else if (c.rarity === 'totw') totw++;
      if (c.ovrDelta > 0) risers++;
    }
    return { potm, totw, risers };
  }, [currentDataset]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-40 bg-[#070b14]/90 backdrop-blur-xl border-b border-slate-800/90">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Brand Logo */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-300 via-amber-500 to-yellow-700 flex items-center justify-center shadow-[0_0_20px_rgba(250,204,21,0.35)]">
                <Trophy className="w-5 h-5 text-slate-950 stroke-[2.5]" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-fut text-xl font-bold tracking-wider text-white">
                    EURO FUT <span className="text-amber-400">MASTER</span>
                  </span>
                  <span className="hidden sm:inline-block px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-amber-300">
                    五大联赛全量版
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  欧洲五大联赛 96 队全员与主帅 FIFA 月度动态角色卡速查分析平台
                </p>
              </div>
            </div>

            {/* Mobile Month Switcher */}
            {indexData && (
              <div className="flex lg:hidden items-center gap-1.5">
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-amber-400/50 text-xs font-bold text-amber-300"
                >
                  {indexData.availableMonths.map((m) => (
                    <option key={m.month} value={m.month}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Center Navigation Tabs */}
          <nav className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            {[
              { id: 'explorer', label: '角色卡速查库', icon: Database },
              { id: 'trends', label: '月度最佳与涨跌榜', icon: Sparkles },
              { id: 'tactics', label: '96队阵容战术板', icon: Compass },
              {
                id: 'pk',
                label: `PK 对比台${comparedIds.length ? ` (${comparedIds.length})` : ''}`,
                icon: GitCompare,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isAct = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as ActiveTab)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    isAct
                      ? 'bg-amber-400 text-slate-950 shadow-[0_4px_16px_rgba(250,204,21,0.3)]'
                      : 'bg-slate-900/90 text-slate-300 border border-slate-800 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right Month Switcher & Automation Guide */}
          <div className="hidden lg:flex items-center gap-2.5">
            {indexData && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-amber-400/40">
                <Calendar className="w-3.5 h-3.5 text-amber-400" />
                <span className="text-[11px] text-slate-400">月刊期数:</span>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="bg-transparent text-xs font-extrabold text-amber-300 focus:outline-none cursor-pointer"
                >
                  {indexData.availableMonths.map((m) => (
                    <option key={m.month} value={m.month} className="bg-slate-900 text-white">
                      {m.label} ({m.totalCards}张)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowPipelineModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
              title="查看每月自动生成与部署说明"
            >
              <Terminal className="w-3.5 h-3.5 text-sky-400" />
              月度更新管线
            </button>
          </div>
        </div>
      </header>

      {/* Sub-Header Dataset KPI Strip */}
      {currentDataset && (
        <div className="border-b border-slate-800/70 bg-slate-950/50">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span>
                当前期数: <strong className="text-amber-300">{currentDataset.month}</strong> (
                {currentDataset.season} 赛季)
              </span>
              <span>
                覆盖球队: <strong className="text-white">{currentDataset.totalClubs}</strong> 支五大联赛俱乐部
              </span>
              <span>
                球员卡: <strong className="text-white">{currentDataset.totalPlayers}</strong> 张
              </span>
              <span>
                主教练卡: <strong className="text-white">{currentDataset.totalCoaches}</strong> 张
              </span>
              <span>
                月度最佳 POTM: <strong className="text-fuchsia-300">{statsSummary.potm}</strong> 张 ·
                黑卡 TOTW: <strong className="text-amber-300">{statsSummary.totw}</strong> 张 ·
                本月涨分: <strong className="text-emerald-400">{statsSummary.risers}</strong> 人
              </span>
            </div>
            <span className="text-[11px] text-slate-500">
              点击任意角色卡片可查看历史月份能力曲线并导出高清 PNG
            </span>
          </div>
        </div>
      )}

      {/* Main Workspace Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {loading && !currentDataset ? (
          <div className="flex flex-col items-center justify-center py-28 gap-3">
            <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
            <p className="text-sm font-semibold text-slate-300">
              正在加载欧洲五大联赛月度角色卡数据库...
            </p>
          </div>
        ) : error ? (
          <div className="rounded-2xl bg-rose-950/30 border border-rose-500/40 p-8 text-center space-y-2">
            <p className="text-rose-300 font-bold">{error}</p>
            <p className="text-xs text-slate-400">
              请先在项目根目录运行 <code>pnpm run generate:month</code> 生成月度角色卡数据。
            </p>
          </div>
        ) : currentDataset ? (
          <>
            {activeTab === 'explorer' && (
              <DatabaseExplorerView
                cards={currentDataset.cards}
                leagues={currentDataset.leagues}
                clubs={currentDataset.clubs}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
              />
            )}

            {activeTab === 'trends' && (
              <TrendsLeaderboardView
                month={currentDataset.month}
                cards={currentDataset.cards}
                leagues={currentDataset.leagues}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
              />
            )}

            {activeTab === 'tactics' && (
              <TacticalBoardView
                cards={currentDataset.cards}
                clubs={currentDataset.clubs}
                leagues={currentDataset.leagues}
                initialClubId={targetClubId}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
              />
            )}

            {activeTab === 'pk' && (
              <ComparePkView
                allCards={currentDataset.cards}
                comparedCards={comparedCards}
                onAddCard={(c) => handleCompareToggle(c)}
                onRemoveCard={(id) =>
                  setComparedIds((prev) => prev.filter((item) => item !== id))
                }
                onClearAll={() => setComparedIds([])}
                onSetCards={(list) => setComparedIds(list.slice(0, 3).map((c) => c.id))}
                onSelectCard={setActiveCard}
              />
            )}
          </>
        ) : null}
      </main>

      {/* Floating PK Comparison Dock (when not on PK tab) */}
      {comparedCards.length > 0 && activeTab !== 'pk' && (
        <div className="fixed bottom-5 right-5 z-40 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-amber-400/50 shadow-[0_12px_36px_rgba(0,0,0,0.65)]">
          <div className="flex items-center gap-2">
            {comparedCards.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold text-white border border-slate-700"
              >
                {c.nameZh || c.shortName}
                <strong className="text-amber-300 font-fut">{c.ovr}</strong>
                <button
                  type="button"
                  onClick={() =>
                    setComparedIds((prev) => prev.filter((id) => id !== c.id))
                  }
                  className="text-slate-400 hover:text-rose-400 ml-0.5 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('pk')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            <GitCompare className="w-3.5 h-3.5" />
            进入 PK 对比 ({comparedCards.length}/3)
          </button>
        </div>
      )}

      {/* Card Detail & HD PNG Export Modal */}
      <CardDetailModal
        card={activeCard}
        onClose={() => setActiveCard(null)}
        onCompareToggle={(c) => handleCompareToggle(c)}
        isCompared={activeCard ? comparedIdSet.has(activeCard.id) : false}
        onSelectClub={handleJumpToClub}
      />

      {/* Monthly Pipeline Info Modal */}
      {showPipelineModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowPipelineModal(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-[#0c1322] border border-slate-700 p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Info className="w-5 h-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">每月自动采集与角色卡更新指南</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPipelineModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <p>
                本项目内置 Python 月度自动化采集与 FIFA 评分引擎，直连{' '}
                <strong className="text-amber-300">EA Sports FC 官方评分底盘</strong> 与{' '}
                <strong className="text-sky-300">ESPN 五大联赛实时赛事接口</strong>：
              </p>

              <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 font-mono text-[11px] space-y-1.5 text-emerald-300">
                <div className="text-slate-400"># 1. 一键生成/刷新当月最新角色卡（支持 Windows 双击 update-monthly.bat）</div>
                <div>pnpm run generate:month -- --refresh</div>
                <div className="text-slate-400 pt-1"># 2. 指定生成某个月份（自动继承历史月份涨跌曲线）</div>
                <div>python pipeline/generate_monthly_cards.py --month 2027-01 --refresh</div>
                <div className="text-slate-400 pt-1"># 3. 构建静态网页（可直接部署至 Vercel 或 GitHub Pages）</div>
                <div>pnpm run build</div>
              </div>

              <p className="text-slate-400">
                此外，工程已内置 <code>.github/workflows/monthly-cards.yml</code> 定时工作流：推送到 GitHub 后，每月 1 日会自动抓取上月五大联赛完整赛果、生成新月刊 JSON 并自动发布最新网页。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default App;
