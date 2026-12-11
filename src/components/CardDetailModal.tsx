import React, { useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import {
  AlertTriangle,
  Award,
  Ban,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  Flame,
  GitCompare,
  Heart,
  HeartPulse,
  MessageSquareWarning,
  Radio,
  Shield,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { FutCard, MatchItem } from '../types/football';
import { getAttributeLabels, RARITY_THEMES } from '../utils/cardTheme';
import { formatFullBilingualName } from '../utils/nameFormat';
import { FutCardView } from './FutCardView';
import { RadarChart } from './RadarChart';

interface CardDetailModalProps {
  card: FutCard | null;
  onClose: () => void;
  onCompareToggle: (card: FutCard) => void;
  isCompared: boolean;
  isFavorite?: boolean;
  onToggleFavorite?: (cardId: string) => void;
  nextClubMatch?: MatchItem | null;
  onSelectMatch?: (match: MatchItem) => void;
  onSelectClub?: (clubId: string) => void;
}

export const CardDetailModal: React.FC<CardDetailModalProps> = ({
  card,
  onClose,
  onCompareToggle,
  isCompared,
  isFavorite = false,
  onToggleFavorite,
  nextClubMatch,
  onSelectMatch,
  onSelectClub,
}) => {
  const exportRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);

  if (!card) return null;

  const theme = RARITY_THEMES[card.rarity] || RARITY_THEMES.gold_common;
  const attrLabels = getAttributeLabels(card);

  const handleDownloadPng = async () => {
    if (!exportRef.current || exporting) return;
    setExporting(true);
    try {
      let dataUrl: string;
      try {
        dataUrl = await toPng(exportRef.current, {
          pixelRatio: 2.5,
          cacheBust: true,
        });
      } catch {
        // Fallback when external CDN portrait/crest lacks CORS headers: render card shell & stats cleanly
        dataUrl = await toPng(exportRef.current, {
          pixelRatio: 2.5,
          filter: (node) => {
            if (node instanceof HTMLImageElement && node.src.startsWith('http')) {
              return false;
            }
            return true;
          },
        });
      }
      const link = document.createElement('a');
      link.download = `FUT_${card.month}_${card.clubNameZh}_${card.nameZh || card.shortName}_${card.ovr}.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      setExporting(false);
    }
  };

  // Multi-month history chart dimensions
  const hist = card.history?.length
    ? card.history
    : [{ month: card.month, ovr: card.ovr, delta: card.ovrDelta, rarity: card.rarity, formScore: card.formScore }];
  const minOvr = Math.min(card.baseOvr, ...hist.map((h) => h.ovr)) - 2;
  const maxOvr = Math.max(card.baseOvr, ...hist.map((h) => h.ovr)) + 2;
  const ovrRange = Math.max(4, maxOvr - minOvr);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl rounded-2xl bg-[#0c1322] border border-slate-700/70 shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Accent Banner */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-900/90 border-b border-slate-800">
          <div className="flex items-center gap-3">
            {card.clubLogo && (
              <img src={card.clubLogo} alt={card.clubNameZh} className="w-8 h-8 object-contain" />
            )}
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">
                  {formatFullBilingualName(card)}
                </h2>
                <span className={`theme-preserve-dark px-2 py-0.5 rounded-full text-xs font-bold ${theme.badgeBg}`}>
                  {theme.label}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {card.leagueName} · {card.clubNameZh} · {card.nationality} · {card.age}岁
                {card.jersey ? ` · #${card.jersey}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 p-6">
          {/* Left Column: Large FIFA Card + Export Actions */}
          <div className="md:col-span-5 flex flex-col items-center justify-start gap-4">
            <FutCardView card={card} size="lg" cardRef={exportRef} />

            <div className="flex flex-wrap items-center justify-center gap-2.5 w-full">
              <button
                type="button"
                onClick={handleDownloadPng}
                disabled={exporting}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-lg transition-all disabled:opacity-60 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {exporting ? '正在渲染高清卡面...' : '导出高清 PNG 卡片'}
              </button>

              <button
                type="button"
                onClick={() => onCompareToggle(card)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl border font-bold text-xs transition-all cursor-pointer ${
                  isCompared
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-amber-400'
                }`}
              >
                <GitCompare className="w-4 h-4" />
                {isCompared ? '已加入 PK 对比' : '加入 PK 对比'}
              </button>

              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => onToggleFavorite(card.id)}
                  className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl border font-bold text-xs transition-all cursor-pointer ${
                    isFavorite
                      ? 'bg-rose-500/20 border-rose-400 text-rose-300'
                      : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-rose-400'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${isFavorite ? 'fill-rose-400 text-rose-400' : ''}`} />
                  {isFavorite ? '已收藏卡片' : '收藏球星卡'}
                </button>
              )}

              {onSelectClub && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectClub(card.clubId);
                    onClose();
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800/90 border border-slate-700 hover:border-emerald-400 text-slate-200 font-bold text-xs transition-all cursor-pointer"
                >
                  <Shield className="w-4 h-4 text-emerald-400" />
                  查看{card.clubNameZh}战术板
                </button>
              )}

              {nextClubMatch && onSelectMatch && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectMatch(nextClubMatch);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400/15 border border-amber-400/40 hover:border-amber-300 text-amber-300 font-bold text-xs transition-all cursor-pointer"
                >
                  <Radio className="w-4 h-4" />
                  下轮对阵: {nextClubMatch.homeNameZh} vs {nextClubMatch.awayNameZh}
                </button>
              )}
            </div>
          </div>

          {/* Right Column: Scout Report, Monthly Match Metrics, Radar & Trend Curve */}
          <div className="md:col-span-7 flex flex-col gap-4">
            {/* Monthly Scout Evaluation */}
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-400">
                  <Sparkles className="w-3.5 h-3.5" />
                  {card.month} 月度球探与战术评估报告
                </span>
                <span className="flex items-center gap-1 text-xs font-bold text-slate-300">
                  <Flame className="w-3.5 h-3.5 text-orange-400" />
                  当月状态指数 <strong className="text-amber-300">{card.formScore}</strong>/99
                </span>
              </div>
              <p className="text-sm text-slate-200 leading-relaxed">{card.scoutReport}</p>

              {/* PlayStyles & Metadata Pills */}
              <div className="flex flex-wrap gap-2 mt-3">
                <span className="px-2.5 py-1 rounded-md bg-slate-800 text-xs text-slate-300 border border-slate-700">
                  EA 底盘总评: <strong className="text-white">{card.baseOvr}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-md bg-slate-800 text-xs text-slate-300 border border-slate-700">
                  当月动态总评: <strong className="text-amber-300">{card.ovr}</strong> (
                  {card.baseDelta >= 0 ? `+${card.baseDelta}` : card.baseDelta})
                </span>
                {card.role === 'coach' && card.formation && (
                  <span className="px-2.5 py-1 rounded-md bg-sky-950/70 text-xs text-sky-300 border border-sky-700/50">
                    主打阵型: <strong>{card.formation}</strong>
                  </span>
                )}
                {card.playStyles?.map((ps) => (
                  <span
                    key={ps}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/15 text-xs text-amber-300 border border-amber-500/30 font-medium"
                  >
                    <Award className="w-3 h-3" />
                    {ps}
                  </span>
                ))}
              </div>
            </div>

            {/* Weekly Injury, Suspension/Cards & Locker-Room Conflict Intelligence Panel */}
            {card.weeklyIntel && (
              <div className="rounded-xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-400">
                    <HeartPulse className="w-3.5 h-3.5 text-rose-400" />
                    每周伤停 · 红黄牌累计 · 更衣室情报
                  </span>
                  <span className="text-[11px] text-slate-400">
                    同步时间: {card.weeklyIntel.updatedAt.slice(0, 10)}
                  </span>
                </div>

                {card.role === 'player' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Left: Injury & Match Availability */}
                    <div className="rounded-lg bg-slate-950/80 border border-slate-800/90 p-3 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">当前身体与出战状态</div>
                      {card.weeklyIntel.availability === 'injured' ? (
                        <div className="space-y-1">
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/40 text-xs font-extrabold text-rose-300">
                            <HeartPulse className="w-3.5 h-3.5" />
                            伤病缺阵 · {card.weeklyIntel.injuryType || '伤缺'}
                          </div>
                          <div className="text-[11px] text-slate-400 space-x-2">
                            {card.weeklyIntel.injurySince && (
                              <span>伤停起始: {card.weeklyIntel.injurySince}</span>
                            )}
                            <span>
                              预计复出:{' '}
                              <strong className="text-slate-200">
                                {card.weeklyIntel.expectedReturn || '待医疗评估'}
                              </strong>
                            </span>
                          </div>
                        </div>
                      ) : card.weeklyIntel.availability === 'doubtful' ? (
                        <div className="space-y-1">
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-xs font-extrabold text-amber-300">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            出战存疑 · {card.weeklyIntel.injuryType || '赛前评估'}
                            {card.weeklyIntel.playChance != null
                              ? ` (${card.weeklyIntel.playChance}%)`
                              : ''}
                          </div>
                          {card.weeklyIntel.expectedReturn && (
                            <div className="text-[11px] text-slate-400">
                              预计恢复: {card.weeklyIntel.expectedReturn}
                            </div>
                          )}
                        </div>
                      ) : card.weeklyIntel.isSuspended ? (
                        <div className="space-y-1">
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-red-600/25 border border-red-500/50 text-xs font-extrabold text-red-300">
                            <Ban className="w-3.5 h-3.5" />
                            本轮禁赛停赛
                          </div>
                          <div className="text-[11px] text-rose-200/90">
                            {card.weeklyIntel.suspensionReason || '红黄牌纪律停赛'}
                          </div>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-xs font-bold text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          健康可出战 · 无伤停限制
                        </div>
                      )}
                    </div>

                    {/* Right: Season Cumulative Yellow / Red Cards & Suspension Countdown */}
                    <div className="rounded-lg bg-slate-950/80 border border-slate-800/90 p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                        <span>本赛季联赛红黄牌累计</span>
                        {card.weeklyIntel.lastCardDate && (
                          <span>最近吃牌: {card.weeklyIntel.lastCardDate.slice(5)}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-yellow-400/15 border border-yellow-400/35 text-xs font-bold text-yellow-300">
                          <span className="inline-block w-2.5 h-3.5 rounded-[2px] bg-yellow-400" />
                          {card.weeklyIntel.seasonYellows} 黄牌
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-xs font-bold text-rose-300">
                          <span className="inline-block w-2.5 h-3.5 rounded-[2px] bg-red-600" />
                          {card.weeklyIntel.seasonReds} 红牌
                        </span>
                      </div>
                      <div className="text-[11px]">
                        {card.weeklyIntel.isSuspended ? (
                          <span className="text-rose-300 font-bold">
                            {card.weeklyIntel.suspensionReason}
                          </span>
                        ) : card.weeklyIntel.yellowWarning ? (
                          <span className="text-amber-300 font-bold">
                            ⚠ 距 {card.weeklyIntel.nextBanThreshold} 黄自动停赛仅差 1 张黄牌！
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            距下次累积停赛 ({card.weeklyIntel.nextBanThreshold}黄) 还差{' '}
                            <strong className="text-slate-200">{card.weeklyIntel.cardsToBan}</strong>{' '}
                            张
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Coach Squad Availability & Dressing Room Overview */
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold ${
                        card.weeklyIntel.conflictSeverity === 'conflict'
                          ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                          : card.weeklyIntel.conflictSeverity === 'tension'
                          ? 'bg-orange-500/20 border-orange-400/45 text-orange-300'
                          : card.weeklyIntel.conflictSeverity === 'rumor'
                          ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                          : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      }`}
                    >
                      <MessageSquareWarning className="w-3.5 h-3.5" />
                      更衣室状态: {card.weeklyIntel.conflictTag || '更衣室稳固'}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                      队内伤缺/存疑:{' '}
                      <strong className="text-rose-300">
                        {card.weeklyIntel.squadInjuredCount || 0}
                      </strong>{' '}
                      人
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                      本轮禁赛:{' '}
                      <strong className="text-red-400">
                        {card.weeklyIntel.squadSuspendedCount || 0}
                      </strong>{' '}
                      人
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                      黄牌预警:{' '}
                      <strong className="text-yellow-300">
                        {card.weeklyIntel.squadYellowRiskCount || 0}
                      </strong>{' '}
                      人
                    </span>
                  </div>
                )}

                {/* Internal Team / Player Conflict News Items */}
                {card.weeklyIntel.conflictNews && card.weeklyIntel.conflictNews.length > 0 && (
                  <div className="rounded-lg bg-orange-950/25 border border-orange-500/30 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-orange-300">
                      <MessageSquareWarning className="w-3.5 h-3.5" />
                      近期队内矛盾 / 更衣室与帅位动态 ({card.weeklyIntel.conflictNews.length}条)
                    </div>
                    <div className="space-y-1.5">
                      {card.weeklyIntel.conflictNews.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-start justify-between gap-2 text-xs text-slate-200"
                        >
                          <div className="space-y-0.5 min-w-0">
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
                              <span className="font-medium leading-snug">{item.title}</span>
                            </div>
                            <div className="text-[10.5px] text-slate-400">
                              来源: {item.source} · {item.date}
                            </div>
                          </div>
                          {item.url && (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noreferrer"
                              className="shrink-0 p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-amber-300"
                              title="查看原文报道"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Monthly Real Match Stats Strip */}
            {card.role === 'player' && card.playerStats ? (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {[
                  { label: '本月出场', val: `${card.playerStats.appearances}场` },
                  { label: '出场时间', val: `${card.playerStats.minutes}'` },
                  { label: '本月进球', val: card.playerStats.goals, hi: card.playerStats.goals > 0 },
                  { label: '本月助攻', val: card.playerStats.assists, hi: card.playerStats.assists > 0 },
                  {
                    label: card.isGK ? '零封/扑救' : '零封场次',
                    val: card.isGK
                      ? `${card.playerStats.cleanSheets}/${card.playerStats.saves}`
                      : card.playerStats.cleanSheets,
                  },
                  {
                    label: '场均评分',
                    val: card.playerStats.matchRating ? card.playerStats.matchRating.toFixed(1) : '-',
                    hi: card.playerStats.matchRating >= 7.5,
                  },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="rounded-xl bg-slate-900/70 border border-slate-800/90 p-2.5 text-center"
                  >
                    <div className="text-[11px] text-slate-400">{m.label}</div>
                    <div
                      className={`font-fut text-xl font-bold mt-0.5 ${
                        m.hi ? 'text-amber-300' : 'text-white'
                      }`}
                    >
                      {m.val}
                    </div>
                  </div>
                ))}
              </div>
            ) : card.coachRecord ? (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {[
                  { label: '本月执教', val: `${card.coachRecord.played}场` },
                  {
                    label: '胜 / 平 / 负',
                    val: `${card.coachRecord.wins}/${card.coachRecord.draws}/${card.coachRecord.losses}`,
                    hi: card.coachRecord.wins >= 3,
                  },
                  { label: '单月积分', val: `${card.coachRecord.points}分`, hi: true },
                  {
                    label: '进 / 失球',
                    val: `${card.coachRecord.goalsFor}/${card.coachRecord.goalsAgainst}`,
                  },
                  { label: '联赛排名', val: `#${card.coachRecord.leagueRank}` },
                  {
                    label: '单月胜率',
                    val: card.coachRecord.played
                      ? `${Math.round((card.coachRecord.wins / card.coachRecord.played) * 100)}%`
                      : '-',
                  },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="rounded-xl bg-slate-900/70 border border-slate-800/90 p-2.5 text-center"
                  >
                    <div className="text-[11px] text-slate-400">{m.label}</div>
                    <div
                      className={`font-fut text-xl font-bold mt-0.5 ${
                        m.hi ? 'text-amber-300' : 'text-white'
                      }`}
                    >
                      {m.val}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Radar + Multi-Month Trend Split */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-3 flex flex-col items-center">
                <div className="text-xs font-bold text-slate-400 mb-1">六维能力结构雷达</div>
                <RadarChart
                  size={215}
                  labels={attrLabels}
                  series={[
                    {
                      id: card.id,
                      label: card.nameZh || card.shortName,
                      color: '#f59e0b',
                      attributes: card.attributes,
                    },
                  ]}
                />
              </div>

              {/* Multi-Month Dynamic OVR Trajectory */}
              <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4 h-full flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                    <Calendar className="w-3.5 h-3.5 text-sky-400" />
                    月度能力值动态曲线
                  </span>
                  <span className="text-[11px] text-slate-400">底盘 {card.baseOvr}</span>
                </div>

                <svg viewBox="0 0 240 120" className="w-full h-28 overflow-visible">
                  {/* Base OVR reference dashed line */}
                  {(() => {
                    const baseY = 95 - ((card.baseOvr - minOvr) / ovrRange) * 70;
                    return (
                      <line
                        x1="16"
                        y1={baseY}
                        x2="224"
                        y2={baseY}
                        stroke="rgba(148,163,184,0.28)"
                        strokeDasharray="4 3"
                        strokeWidth="1"
                      />
                    );
                  })()}

                  {hist.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="2.5"
                      points={hist
                        .map((pt, i) => {
                          const x = 28 + (i * 184) / Math.max(1, hist.length - 1);
                          const y = 95 - ((pt.ovr - minOvr) / ovrRange) * 70;
                          return `${x},${y}`;
                        })
                        .join(' ')}
                    />
                  )}

                  {hist.map((pt, i) => {
                    const x =
                      hist.length === 1
                        ? 120
                        : 28 + (i * 184) / Math.max(1, hist.length - 1);
                    const y = 95 - ((pt.ovr - minOvr) / ovrRange) * 70;
                    const isActive = pt.month === card.month;
                    return (
                      <g key={pt.month}>
                        <circle
                          cx={x}
                          cy={y}
                          r={isActive ? 5.5 : 4}
                          fill={
                            pt.rarity === 'potm'
                              ? '#d946ef'
                              : pt.rarity === 'totw'
                              ? '#f59e0b'
                              : '#0284c7'
                          }
                          stroke="var(--radar-dot-stroke, #0c1322)"
                          strokeWidth="1.5"
                        />
                        <text
                          x={x}
                          y={y - 10}
                          textAnchor="middle"
                          className="fill-slate-100 font-fut text-[12px] font-bold"
                        >
                          {pt.ovr}
                        </text>
                        <text
                          x={x}
                          y={114}
                          textAnchor="middle"
                          className={`text-[10px] ${
                            isActive ? 'fill-amber-300 font-bold' : 'fill-slate-400'
                          }`}
                        >
                          {pt.month.slice(5)}月
                        </text>
                      </g>
                    );
                  })}
                </svg>

                <div className="flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-800 pt-2 mt-1">
                  <span>环比上月变动</span>
                  <span
                    className={`flex items-center gap-1 font-bold ${
                      card.ovrDelta > 0
                        ? 'text-emerald-400'
                        : card.ovrDelta < 0
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {card.ovrDelta > 0 ? (
                      <>
                        <TrendingUp className="w-3.5 h-3.5" /> +{card.ovrDelta} OVR
                      </>
                    ) : card.ovrDelta < 0 ? (
                      <>
                        <TrendingDown className="w-3.5 h-3.5" /> {card.ovrDelta} OVR
                      </>
                    ) : (
                      '持平 (0)'
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
