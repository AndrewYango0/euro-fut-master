import React, { useMemo, useState } from 'react';
import { GitCompare, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { FutCard } from '../types/football';
import { getAttributeLabels } from '../utils/cardTheme';
import { formatFullBilingualName, formatShortBilingualName } from '../utils/nameFormat';
import { FutCardView } from './FutCardView';
import { RadarChart } from './RadarChart';

interface ComparePkViewProps {
  allCards: FutCard[];
  comparedCards: FutCard[];
  onAddCard: (card: FutCard) => void;
  onRemoveCard: (cardId: string) => void;
  onClearAll: () => void;
  onSetCards: (cards: FutCard[]) => void;
  onSelectCard: (card: FutCard) => void;
}

const SERIES_COLORS = ['#f59e0b', '#0284c7', '#db2777'];

export const ComparePkView: React.FC<ComparePkViewProps> = ({
  allCards,
  comparedCards,
  onAddCard,
  onRemoveCard,
  onClearAll,
  onSetCards,
  onSelectCard,
}) => {
  const [searchTerm, setSearchTerm] = useState('');

  // Quick rivalry presets
  const presets = useMemo(() => {
    const findByNames = (names: string[]) => {
      const out: FutCard[] = [];
      for (const target of names) {
        const match = allCards.find(
          (c) =>
            c.name.toLowerCase().includes(target.toLowerCase()) ||
            (c.nameZh && c.nameZh.includes(target))
        );
        if (match && !out.some((x) => x.id === match.id)) out.push(match);
      }
      return out;
    };
    return [
      { label: '金球边锋对决：萨拉赫 vs 维尼修斯 vs 亚马尔', cards: findByNames(['萨拉赫', '维尼修斯', '亚马尔']) },
      { label: '超级中锋PK：哈兰德 vs 姆巴佩 vs 凯恩', cards: findByNames(['哈兰德', '姆巴佩', '凯恩']) },
      { label: '战术大师PK：瓜迪奥拉 vs 阿尔特塔 vs 弗里克', cards: findByNames(['瓜迪奥拉', '阿尔特塔', '弗里克']) },
    ].filter((p) => p.cards.length >= 2);
  }, [allCards]);

  const searchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(comparedCards.map((c) => c.id));
    return allCards
      .filter((c) => !existing.has(c.id))
      .filter((c) =>
        [c.name, c.nameZh || '', c.shortName, c.clubName, c.clubNameZh, c.position]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 10);
  }, [allCards, comparedCards, searchTerm]);

  const primaryCard = comparedCards[0] || allCards[0];
  const attrLabels = getAttributeLabels(primaryCard || { role: 'player', isGK: false });

  return (
    <div className="space-y-6">
      {/* Top Picker & Presets Panel */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
              <GitCompare className="w-5 h-5 text-amber-400" />
              角色横向 PK 对比台（最多同时对比 3 张球员卡或主帅卡）
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              叠加六维能力雷达图、分项优势高亮及当月实战产出横向对比
            </p>
          </div>

          {comparedCards.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 hover:text-rose-300 text-xs font-bold text-slate-300 transition-colors self-start cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空对比槽 ({comparedCards.length}/3)
            </button>
          )}
        </div>

        {/* Search & Quick Add */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
          <div className="relative flex-1 max-w-lg">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              disabled={comparedCards.length >= 3}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                comparedCards.length >= 3
                  ? '已满 3 张角色卡，请先移除一张再添加...'
                  : '搜索并添加任意球员或主帅进入 PK 台（如：贝林厄姆 / 佩德里 / 斯洛特）...'
              }
              className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 disabled:opacity-50"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {searchResults.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden max-h-72 overflow-y-auto">
                {searchResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onAddCard(item);
                      setSearchTerm('');
                    }}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 hover:bg-slate-800 text-left border-b border-slate-800/70 last:border-0 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      {item.clubLogo && (
                        <img src={item.clubLogo} alt="" className="w-5 h-5 object-contain" />
                      )}
                      <div>
                        <div className="text-xs font-bold text-white">
                          {formatFullBilingualName(item)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {item.leagueName} · {item.clubNameZh} · {item.position}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-fut text-lg font-bold text-amber-300">{item.ovr}</span>
                      <Plus className="w-4 h-4 text-emerald-400" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Preset Rivalry Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" /> 一键热门对决:
            </span>
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => onSetCards(p.cards)}
                className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-amber-400/50 text-xs font-semibold text-slate-200 transition-all cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {comparedCards.length === 0 ? (
        <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-12 text-center space-y-4">
          <GitCompare className="w-10 h-10 text-amber-400 mx-auto opacity-80" />
          <div className="text-base font-bold text-white">尚未选择 PK 对比角色</div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            你可以在上方输入框搜索添加，也可以点击上方“一键热门对决”，或在速查库/战术板任意卡片右上角点击「+ PK」加入对比。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Selected FIFA Cards Lineup */}
          <div className="xl:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-5 justify-items-center rounded-2xl bg-slate-900/75 border border-slate-800 p-6">
            {comparedCards.map((c, idx) => (
              <div key={c.id} className="flex flex-col items-center gap-3">
                <div className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 rounded-full inline-block"
                    style={{ backgroundColor: SERIES_COLORS[idx] }}
                  />
                  <span className="text-xs font-bold text-white">
                    {formatShortBilingualName(c)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveCard(c.id)}
                    className="p-1 rounded-full bg-slate-800 hover:bg-rose-500/30 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                    title="移除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>

                <FutCardView card={c} size="md" onClick={onSelectCard} />

                <div className="text-center space-y-0.5">
                  <div className="text-[11px] text-slate-400">
                    状态指数 <strong className="text-amber-300">{c.formScore}</strong> · 底盘{' '}
                    {c.baseOvr}
                  </div>
                  {c.role === 'player' && c.playerStats ? (
                    <div className="text-xs font-bold text-emerald-300">
                      本月 {c.playerStats.appearances}场 {c.playerStats.goals}球{' '}
                      {c.playerStats.assists}助
                    </div>
                  ) : c.coachRecord ? (
                    <div className="text-xs font-bold text-sky-300">
                      本月 {c.coachRecord.wins}胜{c.coachRecord.draws}平{c.coachRecord.losses}负
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {/* Right: Overlaid Radar + 6-Dimension Bar Breakdown */}
          <div className="xl:col-span-5 rounded-2xl bg-slate-900/85 border border-slate-800 p-5 space-y-5">
            <div className="flex flex-col items-center">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400 mb-2">
                六维属性叠加雷达图
              </h3>
              <RadarChart
                size={260}
                labels={attrLabels}
                series={comparedCards.map((c, idx) => ({
                  id: c.id,
                  label: formatShortBilingualName(c),
                  color: SERIES_COLORS[idx],
                  attributes: c.attributes,
                }))}
              />
              <div className="flex flex-wrap justify-center gap-4 mt-2">
                {comparedCards.map((c, idx) => (
                  <div key={c.id} className="flex items-center gap-1.5 text-xs font-bold">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: SERIES_COLORS[idx] }}
                    />
                    <span className="text-slate-200">{formatShortBilingualName(c)}</span>
                    <span className="font-fut text-amber-300">({c.ovr})</span>
                  </div>
                ))}
              </div>
            </div>

            {/* 6-Dimension Bar Comparison */}
            <div className="space-y-3 border-t border-slate-800 pt-4">
              {attrLabels.map((meta) => {
                const maxVal = Math.max(...comparedCards.map((c) => c.attributes[meta.key]));
                return (
                  <div key={meta.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-300">
                        {meta.code} · {meta.zh}
                      </span>
                      <div className="flex items-center gap-3">
                        {comparedCards.map((c, idx) => {
                          const v = c.attributes[meta.key];
                          const isWinner = v === maxVal && comparedCards.length > 1;
                          return (
                            <span
                              key={c.id}
                              style={{ color: SERIES_COLORS[idx] }}
                              className={`font-fut text-sm ${
                                isWinner ? 'font-extrabold underline' : 'opacity-80'
                              }`}
                            >
                              {v}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    <div className="space-y-1">
                      {comparedCards.map((c, idx) => {
                        const v = c.attributes[meta.key];
                        return (
                          <div
                            key={c.id}
                            className="w-full h-1.5 rounded-full bg-slate-950 overflow-hidden"
                          >
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.min(100, v)}%`,
                                backgroundColor: SERIES_COLORS[idx],
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
