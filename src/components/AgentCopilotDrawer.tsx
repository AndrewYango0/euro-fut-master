import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bot,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  Flame,
  Globe2,
  Loader2,
  Lock,
  PlusCircle,
  Radio,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { SimMatchSelection } from '../types/football';
import {
  AgentActionLink,
  AgentChatMessage,
  AgentDataContext,
  AgentLlmConfig,
  AgentMemoryState,
  AgentVisualWidget,
  loadAgentLlmConfig,
  queryFootballMasterAgent,
  saveAgentLlmConfig,
} from '../utils/footballAgentEngine';
import { buildSimSelectionsFromPicks } from '../utils/quantBacktestEngine';
import { ActiveTab } from '../utils/userPreferences';

interface AgentCopilotDrawerProps {
  open: boolean;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
  onClose: () => void;
  dataContext: AgentDataContext;
  simSelections?: Record<string, SimMatchSelection>;
  onImportSimSelections?: (items: SimMatchSelection[]) => void;
  onOpenMatch: (matchId: string) => void;
  onOpenCard: (cardId: string) => void;
  onSwitchTab: (tab: ActiveTab) => void;
}

const PROVIDER_PRESETS: Record<
  AgentLlmConfig['provider'],
  { label: string; baseUrl: string; model: string }
> = {
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  ark: {
    label: '火山方舟 Ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'ep-填入推理接入点',
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  openai_custom: {
    label: 'OpenAI 兼容接口',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
};

function renderInlineRichText(line: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="text-slate-100 font-extrabold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-amber-300 font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedAgentMarkdown({ text }: { text: string }) {
  const lines = text
    .split('\n')
    .filter((l, idx, arr) => !(l.trim() === '' && arr[idx - 1]?.trim() === ''));
  return (
    <div className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
      {lines.map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="h-0.5" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={i} className="text-xs font-extrabold text-amber-300 pt-1">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <div
              key={i}
              className="rounded-xl bg-emerald-950/35 border border-emerald-400/30 px-3 py-2 text-[11px] text-emerald-200 leading-relaxed"
            >
              {renderInlineRichText(line.slice(2))}
            </div>
          );
        }
        if (/^\s*[-*]\s+/.test(line)) {
          return (
            <div key={i} className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 mt-1.5 shrink-0" />
              <span className="flex-1">
                {renderInlineRichText(line.replace(/^\s*[-*]\s+/, ''))}
              </span>
            </div>
          );
        }
        return <p key={i}>{renderInlineRichText(line)}</p>;
      })}
    </div>
  );
}

function AgentVisualRenderer({
  widget,
  simSelections,
  onQuickAddPick,
  onOpenMatch,
  onOpenCard,
  onSwitchTab,
}: {
  widget: AgentVisualWidget;
  simSelections?: Record<string, SimMatchSelection>;
  onQuickAddPick: (matchId: string, pickCode: string, isBanker: boolean) => void;
  onOpenMatch: (matchId: string) => void;
  onOpenCard: (cardId: string) => void;
  onSwitchTab: (tab: ActiveTab) => void;
}) {
  if (widget.kind === 'match_cards') {
    return (
      <div className="grid grid-cols-1 gap-2.5">
        {widget.items.map((m) => {
          const toneCls =
            m.badgeTone === 'emerald'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
              : m.badgeTone === 'rose'
              ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
              : m.badgeTone === 'sky'
              ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
              : 'bg-amber-500/15 border-amber-400/35 text-amber-300';
          const inSlip = Boolean(
            simSelections &&
              simSelections[m.matchId] &&
              simSelections[m.matchId]!.outcomes.length > 0
          );

          return (
            <div
              key={m.matchId}
              onClick={() =>
                m.isEuroCup ? onSwitchTab('euro') : onOpenMatch(m.matchId)
              }
              className="group rounded-xl bg-slate-950/90 hover:bg-slate-950 border border-slate-800 hover:border-amber-400/50 p-3 space-y-2.5 cursor-pointer transition-all"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="font-semibold truncate">
                  {m.issueCode} · {m.leagueName} ·{' '}
                  <span className="font-mono">{m.kickoffText}</span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {m.badgeText && (
                    <span className={`px-2 py-0.5 rounded-md border font-extrabold ${toneCls}`}>
                      {m.badgeText}
                    </span>
                  )}
                  {m.canImportSlip && m.pickCode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onQuickAddPick(m.matchId, m.pickCode!, m.isBanker);
                      }}
                      className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md font-extrabold cursor-pointer ${
                        inSlip
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                      }`}
                    >
                      <PlusCircle className="w-2.5 h-2.5" />
                      {inSlip ? '已入单' : '+选号单'}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {m.homeLogo && (
                    <img
                      src={m.homeLogo}
                      alt=""
                      className="w-6 h-6 object-contain shrink-0"
                    />
                  )}
                  <span className="text-xs font-extrabold text-slate-100 truncate">
                    {m.homeNameZh}
                  </span>
                </div>
                <div className="px-2.5 py-0.5 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[11px] font-extrabold shrink-0">
                  {m.pickLabel}
                </div>
                <div className="flex items-center justify-end gap-2 min-w-0 flex-1">
                  <span className="text-xs font-extrabold text-slate-100 truncate">
                    {m.awayNameZh}
                  </span>
                  {m.awayLogo && (
                    <img
                      src={m.awayLogo}
                      alt=""
                      className="w-6 h-6 object-contain shrink-0"
                    />
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono text-slate-400">
                  <span>主 {m.probs[0]}%</span>
                  <span>
                    平 {m.probs[1]}% · xG {m.xg[0]}:{m.xg[1]}
                  </span>
                  <span>客 {m.probs[2]}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden flex">
                  <div style={{ width: `${m.probs[0]}%` }} className="bg-amber-400" />
                  <div style={{ width: `${m.probs[1]}%` }} className="bg-slate-500" />
                  <div style={{ width: `${m.probs[2]}%` }} className="bg-sky-400" />
                </div>
              </div>

              {m.subNote && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80 text-[10px] text-slate-400">
                  <span className="truncate">{m.subNote}</span>
                  <span className="text-amber-400 font-bold shrink-0 group-hover:translate-x-0.5 transition-transform">
                    {m.isEuroCup ? '欧战专区 →' : '详情 →'}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (widget.kind === 'monte_carlo_table') {
    return (
      <div className="rounded-xl bg-slate-950/90 border border-amber-400/35 p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-extrabold text-amber-300">
            🎲 {widget.leagueName} · {widget.iterations.toLocaleString()} 次全双循环(
            {widget.totalRounds}轮)仿真
          </span>
          <span className="text-[10px] text-slate-400 font-mono">期望终分 [P10~P90]</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-[10px] text-slate-400 border-b border-slate-800">
                <th className="text-left py-1.5">球队</th>
                <th className="text-right py-1.5">当前→期望分</th>
                <th className="text-right py-1.5">夺冠%</th>
                <th className="text-right py-1.5">前四%</th>
                <th className="text-right py-1.5">降级%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {widget.rows.map((r) => (
                <tr
                  key={r.clubNameZh}
                  className={r.highlight ? 'bg-amber-400/10' : ''}
                >
                  <td className="py-1.5 font-bold text-slate-100 flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-slate-400 w-4">
                      #{r.rank}
                    </span>
                    {r.clubLogo && (
                      <img
                        src={r.clubLogo}
                        alt=""
                        className="w-4 h-4 object-contain shrink-0"
                      />
                    )}
                    <span className="truncate max-w-[115px]">{r.clubNameZh}</span>
                  </td>
                  <td className="py-1.5 text-right font-mono text-slate-300">
                    {r.currentPts}→<strong className="text-amber-300">{r.avgPts}</strong>{' '}
                    <span className="text-[10px] text-slate-500">
                      [{r.p10Pts}~{r.p90Pts}]
                    </span>
                  </td>
                  <td className="py-1.5 text-right font-mono font-bold text-amber-300">
                    {r.titlePct}%
                  </td>
                  <td className="py-1.5 text-right font-mono font-bold text-emerald-300">
                    {r.uclPct}%
                  </td>
                  <td className="py-1.5 text-right font-mono font-bold text-rose-300">
                    {r.relegationPct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (widget.kind === 'backtest_summary') {
    const pos = widget.netProfitUnits >= 0;
    return (
      <div className="rounded-xl bg-slate-950/90 border border-emerald-400/30 p-3 space-y-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-extrabold text-amber-300 truncate">
            📈 {widget.strategyLabel}
          </span>
          <span className="text-[10px] text-slate-400 shrink-0">零偷看偏差回测</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">触发样本 & 命中率</div>
            <div className="font-fut text-base font-bold text-slate-100">
              {widget.winRatePct}%{' '}
              <span className="text-xs text-slate-400">({widget.totalTrades}场)</span>
            </div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">累计净盈亏 & ROI</div>
            <div
              className={`font-fut text-base font-bold ${
                pos ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {pos ? '+' : ''}
              {widget.netProfitUnits.toFixed(2)}u ({pos ? '+' : ''}
              {widget.roiPct}%)
            </div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">最大净值回撤</div>
            <div className="font-fut text-sm font-bold text-amber-300">
              -{widget.maxDrawdownUnits.toFixed(2)}u
            </div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">极值连红 / 连黑</div>
            <div className="text-xs font-mono font-bold text-slate-200 mt-0.5">
              <span className="text-emerald-300">{widget.maxWinStreak}连红</span> /{' '}
              <span className="text-rose-300">{widget.maxLossStreak}连黑</span>
            </div>
          </div>
        </div>

        {widget.upcomingPicks.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-slate-800">
            <div className="text-[10px] font-bold text-slate-400">
              当前符合该策略的待赛精选（支持单场加入选号单）：
            </div>
            {widget.upcomingPicks.map((up) => {
              const inSlip = Boolean(
                simSelections &&
                  simSelections[up.matchId] &&
                  simSelections[up.matchId]!.outcomes.length > 0
              );
              return (
                <div
                  key={up.matchId}
                  onClick={() => onOpenMatch(up.matchId)}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 border border-slate-800 hover:border-amber-400/40 px-2.5 py-1.5 text-[11px] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-100 truncate">
                      {up.issueCode} {up.matchTitle}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {up.pickLabel} ({up.odds.toFixed(2)}) · EV{' '}
                      {up.evPct >= 0 ? '+' : ''}
                      {up.evPct}% · 1/4凯利 {up.kellyPct}%
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickAddPick(up.matchId, up.pickCode, up.isBanker);
                    }}
                    className={`px-2 py-1 rounded-md text-[10px] font-extrabold shrink-0 cursor-pointer ${
                      inSlip
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                        : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                    }`}
                  >
                    {inSlip ? '已入单' : '+选号单'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (widget.kind === 'inplay_gauge') {
    const fmtD = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
    return (
      <div
        onClick={() => onOpenMatch(widget.matchId)}
        className="rounded-xl bg-slate-950/90 border border-sky-400/35 p-3.5 space-y-3 cursor-pointer hover:border-sky-400/60 transition-colors"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-extrabold text-sky-300">
            <Radio className="w-3.5 h-3.5 text-sky-400" />
            {widget.modeLabel} · {widget.minute}&apos;
          </span>
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold">
              <Lock className="w-2.5 h-2.5" />
              赛前已锁：{widget.lockedPick}
            </span>
            {widget.highGoalAlert && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/45 text-rose-300 text-[10px] font-extrabold">
                <Flame className="w-3 h-3" />
                威胁 {widget.goalThreatIndex}/100
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-2 py-2 rounded-xl bg-slate-900 border border-slate-800">
          <div className="flex items-center gap-2">
            {widget.homeLogo && (
              <img src={widget.homeLogo} alt="" className="w-7 h-7 object-contain" />
            )}
            <span className="text-xs font-extrabold text-slate-100">
              {widget.homeNameZh}
            </span>
            {widget.redCards[0] > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[10px] font-bold">
                红 {widget.redCards[0]}
              </span>
            )}
          </div>
          <div className="font-fut text-xl font-bold text-amber-300 tracking-wider">
            {widget.score[0]} : {widget.score[1]}
          </div>
          <div className="flex items-center gap-2">
            {widget.redCards[1] > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[10px] font-bold">
                红 {widget.redCards[1]}
              </span>
            )}
            <span className="text-xs font-extrabold text-slate-100">
              {widget.awayNameZh}
            </span>
            {widget.awayLogo && (
              <img src={widget.awayLogo} alt="" className="w-7 h-7 object-contain" />
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            {
              lbl: '实时主胜',
              v: widget.liveProbs[0],
              d: widget.probDeltas[0],
              c: 'text-amber-300',
            },
            {
              lbl: '实时平局',
              v: widget.liveProbs[1],
              d: widget.probDeltas[1],
              c: 'text-slate-100',
            },
            {
              lbl: '实时客胜',
              v: widget.liveProbs[2],
              d: widget.probDeltas[2],
              c: 'text-sky-300',
            },
          ].map((it) => (
            <div
              key={it.lbl}
              className="rounded-lg bg-slate-900 border border-slate-800 p-2"
            >
              <div className="text-[10px] text-slate-400">{it.lbl}</div>
              <div className={`text-sm font-mono font-extrabold ${it.c}`}>{it.v}%</div>
              <div className="text-[10px] font-mono text-slate-500">
                较赛前 {fmtD(it.d)}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-[10px] font-bold">
            <span className="text-amber-300">
              主进下一球 {widget.nextGoal.homePct}%
            </span>
            <span className="text-slate-400">
              无后续进球 {widget.nextGoal.nonePct}%
            </span>
            <span className="text-sky-300">客进下一球 {widget.nextGoal.awayPct}%</span>
          </div>
          <div className="h-2 rounded-full overflow-hidden flex bg-slate-900 border border-slate-800">
            <div
              style={{ width: `${widget.nextGoal.homePct}%` }}
              className="bg-amber-400"
            />
            <div
              style={{ width: `${widget.nextGoal.nonePct}%` }}
              className="bg-slate-600"
            />
            <div
              style={{ width: `${widget.nextGoal.awayPct}%` }}
              className="bg-sky-400"
            />
          </div>
        </div>
      </div>
    );
  }

  if (widget.kind === 'whatif_duel') {
    const fmtD = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
    return (
      <div
        onClick={() => onOpenMatch(widget.matchId)}
        className="rounded-xl bg-slate-950/90 border border-amber-400/35 p-3.5 space-y-3 cursor-pointer hover:border-amber-400/60 transition-colors"
      >
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-extrabold text-amber-300">
            ♟️ 沙盒变阵对位：{widget.homeNameZh} ({widget.homeFormation}) vs{' '}
            {widget.awayNameZh} ({widget.awayFormation})
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold">
            <Lock className="w-2.5 h-2.5" />
            正式预测不变：{widget.lockedPick}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            {
              lbl: '沙盒主胜',
              v: widget.simProbs[0],
              d: widget.probDeltas[0],
              c: 'text-amber-300',
            },
            {
              lbl: '沙盒平局',
              v: widget.simProbs[1],
              d: widget.probDeltas[1],
              c: 'text-slate-100',
            },
            {
              lbl: '沙盒客胜',
              v: widget.simProbs[2],
              d: widget.probDeltas[2],
              c: 'text-sky-300',
            },
          ].map((it) => (
            <div
              key={it.lbl}
              className="rounded-lg bg-slate-900 border border-slate-800 p-2"
            >
              <div className="text-[10px] text-slate-400">{it.lbl}</div>
              <div className={`text-sm font-mono font-extrabold ${it.c}`}>{it.v}%</div>
              <div className="text-[10px] font-mono text-slate-500">
                偏移 {fmtD(it.d)}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            模拟 xG：
            <strong className="text-slate-100 font-mono">
              {widget.simXg[0]} : {widget.simXg[1]}
            </strong>
          </span>
          <span>
            沙盒倾向：<strong className="text-amber-300">{widget.simPick}</strong>
          </span>
        </div>
      </div>
    );
  }

  if (widget.kind === 'player_cards') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {widget.items.map((p) => (
          <div
            key={p.cardId}
            onClick={() => onOpenCard(p.cardId)}
            className="rounded-xl bg-slate-950/90 hover:bg-slate-950 border border-slate-800 hover:border-amber-400/50 p-2.5 flex items-center gap-3 cursor-pointer transition-all"
          >
            <div className="w-11 h-12 rounded-xl bg-gradient-to-b from-amber-400/20 to-slate-900 border border-amber-400/40 flex flex-col items-center justify-center shrink-0">
              <span className="font-fut text-base font-bold text-amber-300 leading-none">
                {p.ovr}
              </span>
              <span className="text-[9px] font-extrabold text-slate-300 mt-0.5">
                {p.position}
              </span>
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  {p.clubLogo && (
                    <img
                      src={p.clubLogo}
                      alt=""
                      className="w-3.5 h-3.5 object-contain shrink-0"
                    />
                  )}
                  <span className="text-xs font-extrabold text-slate-100 truncate">
                    {p.nameZh}
                  </span>
                </div>
                {p.ovrDelta !== 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                      p.ovrDelta > 0
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {p.ovrDelta > 0 ? `+${p.ovrDelta}` : p.ovrDelta}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-4 gap-1">
                {p.stats.map((st) => (
                  <div
                    key={st.label}
                    className="rounded bg-slate-900 border border-slate-800/80 px-1 py-0.5 text-center"
                  >
                    <div className="text-[9px] text-slate-400">{st.label}</div>
                    <div className="text-[11px] font-mono font-bold text-slate-100">
                      {st.val}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (widget.kind === 'audit_kpis') {
    return (
      <div className="grid grid-cols-2 gap-2.5">
        {[
          {
            label: '全季核对完场',
            val: `${widget.totalReviewed} 场`,
            sub: `含实盘冻结 ${widget.frozenCount} 场`,
            tone: 'text-slate-100',
          },
          {
            label: '校准后总错误率',
            val: `${widget.calibratedErrPct}%`,
            sub: `较基线 ${widget.baselineErrPct}% 显著压降`,
            tone: 'text-emerald-300',
          },
          {
            label: '稳胆翻车错误率',
            val: `${widget.bankerErrPct}%`,
            sub: `单选命中 ${widget.singlePrecPct}%`,
            tone: 'text-amber-300',
          },
          {
            label: '累计挽救失误',
            val: `${widget.fixedCount} 场`,
            sub: `大小球准度 ${widget.ouAccPct}%`,
            tone: 'text-sky-300',
          },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-xl bg-slate-950/90 border border-slate-800 p-2.5"
          >
            <div className="text-[10px] text-slate-400">{k.label}</div>
            <div className={`font-fut text-lg font-bold mt-0.5 ${k.tone}`}>{k.val}</div>
            <div className="text-[10px] text-slate-500 mt-0.5">{k.sub}</div>
          </div>
        ))}
      </div>
    );
  }

  return null;
}

export const AgentCopilotDrawer: React.FC<AgentCopilotDrawerProps> = ({
  open,
  initialPrompt,
  onConsumeInitialPrompt,
  onClose,
  dataContext,
  simSelections,
  onImportSimSelections,
  onOpenMatch,
  onOpenCard,
  onSwitchTab,
}) => {
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [agentMemory, setAgentMemory] = useState<AgentMemoryState>({});
  const [input, setInput] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [slipToast, setSlipToast] = useState<string | null>(null);
  const [llmCfg, setLlmCfg] = useState<AgentLlmConfig>(() => loadAgentLlmConfig());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  const handleQuickAddPick = (
    matchId: string,
    pickCode: string,
    isBanker: boolean
  ) => {
    if (!onImportSimSelections) return;
    onImportSimSelections(
      buildSimSelectionsFromPicks([{ matchId, pickCode, isBanker }])
    );
    setSlipToast('已加入 3/1/0 模拟选号单！');
    window.setTimeout(() => setSlipToast(null), 2800);
  };

  const handleSend = async (rawText?: string) => {
    const q = (rawText ?? input).trim();
    if (!q || busy) return;
    if (!rawText) setInput('');
    setShowSettings(false);

    const userMsg: AgentChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: q,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    };
    const priorHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    setMessages((prev) => [...prev, userMsg]);
    setBusy(true);

    try {
      const reply = await queryFootballMasterAgent(
        q,
        dataContext,
        llmCfg,
        agentMemory,
        priorHistory
      );
      setAgentMemory(reply.nextMemory);
      const assistantMsg: AgentChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: reply.content,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        mode: reply.mode,
        toolTraces: reply.toolTraces,
        visualWidget: reply.visualWidget,
        actions: reply.actions,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open && initialPrompt && initialPrompt.trim()) {
      const p = initialPrompt.trim();
      onConsumeInitialPrompt?.();
      void handleSend(p);
    }
  }, [open, initialPrompt]);

  if (!open) return null;

  const fm = dataContext.focusedMatch;
  const hub = dataContext.hub;
  const ledger = dataContext.reviewLedger;
  const euroCount = dataContext.euroCups?.totalMatches ?? 0;

  const missionCards = [
    {
      icon: Trophy,
      accent: 'text-emerald-400 bg-emerald-500/15 border-emerald-400/30',
      title: '本轮稳胆 & 一键入单',
      desc: '五维校准精选胆码，支持一键导入 3/1/0 选号单',
      prompt: '本轮最稳的胆码和精选2串1有哪些？',
    },
    {
      icon: Globe2,
      accent: 'text-sky-400 bg-sky-500/15 border-sky-400/30',
      title: '欧冠/欧联跨联赛推演',
      desc: '36队瑞士轮晋级分区与跨联赛两回合晋级率',
      prompt: '帮我分析近期欧冠焦点强强对话与两回合晋级概率',
    },
    {
      icon: BarChart3,
      accent: 'text-amber-400 bg-amber-500/15 border-amber-400/30',
      title: '万次蒙特卡洛赛季结局',
      desc: '10,000次仿真推演英超/西甲夺冠、争四与降级概率',
      prompt: '用万次蒙特卡洛模拟英超本赛季夺冠与前四欧冠资格概率',
    },
    {
      icon: TrendingUp,
      accent: 'text-emerald-400 bg-emerald-500/15 border-emerald-400/30',
      title: '量化策略回测 & 凯利',
      desc: '回测置信度≥65%策略ROI净值并筛出本轮正EV待赛',
      prompt: '回测五大联赛置信度65%以上单选+1/4凯利策略的历史ROI与本轮待赛',
    },
    {
      icon: Compass,
      accent: 'text-amber-400 bg-amber-500/15 border-amber-400/30',
      title: fm ? `${fm.homeNameZh} vs ${fm.awayNameZh} 五维透视` : '焦点战五维战术透视',
      desc: '拆解阵型相克、底层射正(xSOT)与战意剪刀差',
      prompt: fm
        ? `深度剖析 ${fm.homeNameZh} vs ${fm.awayNameZh} 的五维因子与经验纠偏`
        : '深度剖析阿森纳下一场比赛的五维战术与盘口信号',
    },
    {
      icon: Radio,
      accent: 'text-sky-400 bg-sky-500/15 border-sky-400/30',
      title: '滚球动态胜率 & 下一球',
      desc: '独立沙盒推演 68′ 1-1 红牌减员实时走势',
      prompt: fm
        ? `模拟 ${fm.homeNameZh} vs ${fm.awayNameZh} 68分钟 1-1 且客队少一人时的滚球胜率与下一球概率`
        : '模拟皇马 68分钟 1-1 且客队少一人时的滚球胜率与下一球归属',
    },
    {
      icon: Zap,
      accent: 'text-purple-400 bg-purple-500/15 border-purple-400/30',
      title: 'What-If 变阵/伤缺沙盘',
      desc: '试算改打 5-4-1 铁桶阵对胜率与进球的冲击',
      prompt: fm
        ? `假如 ${fm.awayNameZh} 改打 5-4-1 铁桶阵，${fm.homeNameZh} vs ${fm.awayNameZh} 胜率怎么变？`
        : '假如阿森纳下一场的对手改打 5-4-1 铁桶阵，模拟胜率怎么变？',
    },
    {
      icon: Star,
      accent: 'text-rose-400 bg-rose-500/15 border-rose-400/30',
      title: '我的主队周末情报官',
      desc: '汇总关注豪门待赛预测、伤停预警与一键入单',
      prompt: '生成我的关注主队本轮周末专属战报与伤停预警',
    },
  ];

  const compactFollowUps = [
    { label: '🏆 欧冠推演', prompt: '帮我分析近期欧冠焦点对阵与两回合晋级概率' },
    { label: '🎲 万次争冠仿真', prompt: '用万次蒙特卡洛模拟英超夺冠与前四概率' },
    {
      label: '📈 策略回测+入单',
      prompt: '回测置信度65%以上单选+1/4凯利策略的历史ROI与本轮待赛',
    },
    {
      label: '♟️ 追问改打5-4-1',
      prompt: '那如果这场客队改打 5-4-1 铁桶阵，胜率会怎么变化？',
    },
  ];

  const handleActionClick = (act: AgentActionLink) => {
    if (act.type === 'import_slip') {
      if (onImportSimSelections) {
        onImportSimSelections(buildSimSelectionsFromPicks(act.selections));
        setSlipToast(`已将 ${act.selections.length} 场推荐导入 3/1/0 模拟选号单！`);
        window.setTimeout(() => setSlipToast(null), 3200);
      }
      return;
    }
    if (act.type === 'open_match') {
      onOpenMatch(act.targetId);
    } else if (act.type === 'open_card') {
      onOpenCard(act.targetId);
    } else if (act.type === 'switch_tab') {
      onSwitchTab(act.targetId as ActiveTab);
      onClose();
    }
  };

  const updateConfig = (patch: Partial<AgentLlmConfig>) => {
    setLlmCfg((prev) => {
      const next = { ...prev, ...patch };
      saveAgentLlmConfig(next);
      return next;
    });
  };

  const isLlmActive = Boolean(llmCfg.enabled && llmCfg.apiKey.trim());

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        className="relative w-full max-w-[540px] sm:max-w-[560px] h-full flex flex-col bg-[#0a101d] border-l border-slate-700/85 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Command Header (Preserves Approved Right-Drawer Layout & Dual-Theme Palette) */}
        <div className="bg-gradient-to-r from-slate-950 via-[#10192e] to-slate-950 border-b border-slate-800 px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-300 via-amber-400 to-amber-600 flex items-center justify-center shadow-[0_4px_16px_rgba(245,158,11,0.3)] shrink-0">
              <Bot className="w-5 h-5 text-slate-950 stroke-[2.3]" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-fut text-base sm:text-lg font-bold tracking-wider text-white">
                  FUT MASTER <span className="text-amber-400">AGENT</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-extrabold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  {isLlmActive
                    ? `${PROVIDER_PRESETS[llmCfg.provider].label} 增强`
                    : '十一维引擎 · 多轮记忆'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                欧冠/五大联赛 · 万次蒙特卡洛 · 量化回测 · 滚球沙盘（赛前快照只读保护）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                showSettings
                  ? 'bg-amber-400 text-slate-950 border-amber-400'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
              }`}
              title="切换本地实盘引擎或接入外部大模型 API"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">引擎</span>
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setAgentMemory({});
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                title="清空对话与上下文记忆"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">重置</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Clean Collapsible Engine Selector */}
        {showSettings && (
          <div className="px-4 sm:px-5 py-3.5 bg-slate-950 border-b border-slate-800 space-y-3 text-xs shrink-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => updateConfig({ enabled: false })}
                className={`text-left rounded-xl p-3 border cursor-pointer transition-all ${
                  !llmCfg.enabled
                    ? 'bg-amber-400/15 border-amber-400 text-slate-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between font-extrabold text-xs">
                  <span className="text-amber-300">⚡ 本地十一维实盘引擎（推荐）</span>
                  {!llmCfg.enabled && <CheckCircle2 className="w-4 h-4 text-amber-400" />}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  免配置 API Key，毫秒级调用蒙特卡洛、量化回测、欧战库与滚球沙盘。
                </p>
              </button>

              <button
                type="button"
                onClick={() => updateConfig({ enabled: true })}
                className={`text-left rounded-xl p-3 border cursor-pointer transition-all ${
                  llmCfg.enabled
                    ? 'bg-sky-500/15 border-sky-400 text-slate-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between font-extrabold text-xs">
                  <span className="text-sky-300">✨ 外部大模型多轮润色 (BYOK)</span>
                  {llmCfg.enabled && <CheckCircle2 className="w-4 h-4 text-sky-400" />}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  先由本地工具提取精确数据防幻觉，再带多轮上下文调用 DeepSeek / Ark / Gemini。
                </p>
              </button>
            </div>

            {llmCfg.enabled && (
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold text-slate-400">模型服务商</label>
                  <select
                    value={llmCfg.provider}
                    onChange={(e) => {
                      const p = e.target.value as AgentLlmConfig['provider'];
                      const preset = PROVIDER_PRESETS[p];
                      updateConfig({
                        provider: p,
                        baseUrl: preset.baseUrl,
                        model: preset.model,
                      });
                    }}
                    className="w-full mt-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 text-xs"
                  >
                    {Object.entries(PROVIDER_PRESETS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-slate-400">
                    模型 / 接入点 ID
                  </label>
                  <input
                    type="text"
                    value={llmCfg.model}
                    onChange={(e) => updateConfig({ model: e.target.value })}
                    className="w-full mt-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 font-mono text-[11px]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[10px] font-bold text-slate-400">
                    API Key（仅存本地浏览器）
                  </label>
                  <div className="relative mt-1">
                    <input
                      type={showApiKey ? 'text' : 'password'}
                      value={llmCfg.apiKey}
                      onChange={(e) => updateConfig({ apiKey: e.target.value })}
                      placeholder="填入密钥即可生效..."
                      className="w-full pl-2.5 pr-8 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {showApiKey ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Slip Import Confirmation Toast */}
        {slipToast && (
          <div className="px-4 sm:px-5 py-2 bg-emerald-950/70 border-b border-emerald-500/40 flex items-center justify-between gap-2 text-xs font-bold text-emerald-300 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {slipToast}
            </span>
            <button
              type="button"
              onClick={() => {
                onSwitchTab('simulator');
                onClose();
              }}
              className="text-[11px] underline cursor-pointer"
            >
              前往选号单 →
            </button>
          </div>
        )}

        {/* Active Match Context Strip */}
        {fm && (
          <div className="px-4 sm:px-5 py-2 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {fm.homeLogo && (
                <img
                  src={fm.homeLogo}
                  alt=""
                  className="w-4 h-4 object-contain shrink-0"
                />
              )}
              <span className="font-bold text-slate-200 truncate">
                当前挂载焦点战：{fm.issueCode} {fm.homeNameZh} vs {fm.awayNameZh}
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[10px] font-extrabold shrink-0">
                赛前锁定：{fm.prediction.pickLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenMatch(fm.id)}
              className="text-[11px] font-bold text-amber-400 hover:underline shrink-0 cursor-pointer"
            >
              打开11v11弹窗 →
            </button>
          </div>
        )}

        {/* Main Workspace Body */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {messages.length === 0 ? (
            <div className="space-y-4">
              {/* Live Data Telemetry Ribbon */}
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  {
                    icon: Activity,
                    label: '五大联赛+欧战收录',
                    value: `${(hub?.totalMatches ?? 0) + euroCount} 场`,
                    tone: 'text-amber-300',
                  },
                  {
                    icon: BarChart3,
                    label: '复盘校准错率',
                    value: `${
                      ledger?.walkForwardValidation?.calibratedErrorRatePct ?? 30.6
                    }%`,
                    tone: 'text-emerald-300',
                  },
                  {
                    icon: Globe2,
                    label: '欧冠/欧联瑞士轮',
                    value: `${euroCount > 0 ? '3大杯赛在线' : '加载中'}`,
                    tone: 'text-sky-300',
                  },
                  {
                    icon: ShieldCheck,
                    label: '赛前预测保护',
                    value: '开赛硬锁定',
                    tone: 'text-emerald-300',
                  },
                ].map((st) => {
                  const Icon = st.icon;
                  return (
                    <div
                      key={st.label}
                      className="rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2.5 flex items-center gap-2.5"
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${st.tone}`} />
                      <div className="min-w-0">
                        <div className="text-[10px] text-slate-400 truncate">
                          {st.label}
                        </div>
                        <div className={`font-fut text-sm font-bold ${st.tone}`}>
                          {st.value}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 2x4 Visual Mission Cards Grid */}
              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-extrabold text-slate-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    十一维量化推演指挥舱（支持多轮连续追问与一键导入选号单）
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {missionCards.map((mc) => {
                    const Icon = mc.icon;
                    return (
                      <button
                        key={mc.title}
                        type="button"
                        onClick={() => void handleSend(mc.prompt)}
                        className="group text-left rounded-xl bg-slate-900/90 hover:bg-slate-900 border border-slate-800 hover:border-amber-400/55 p-3 flex items-start gap-3 cursor-pointer transition-all"
                      >
                        <div
                          className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${mc.accent}`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-extrabold text-slate-100 group-hover:text-amber-300 transition-colors truncate">
                              {mc.title}
                            </span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-amber-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                            {mc.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            /* Active Conversation Stream */
            <div className="space-y-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-amber-400/15 border border-amber-400/40 px-4 py-2.5 text-xs font-bold text-slate-100 shadow-sm">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full rounded-2xl bg-slate-900/95 border border-slate-800 p-4 space-y-3 shadow-md">
                      {/* Compact Tool Trace Pills */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-amber-300">
                            <Bot className="w-3.5 h-3.5" />
                            大师 Agent
                          </span>
                          {(msg.toolTraces || []).map((tr, idx) => (
                            <span
                              key={idx}
                              title={tr.summaryZh}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[10px] font-semibold text-sky-300"
                            >
                              ⚡ {tr.labelZh}
                            </span>
                          ))}
                        </div>
                        <span className="text-[10px] font-mono text-slate-500">
                          {msg.timestamp}
                        </span>
                      </div>

                      {/* Rich Structured Visual Widget */}
                      {msg.visualWidget && (
                        <AgentVisualRenderer
                          widget={msg.visualWidget}
                          simSelections={simSelections}
                          onQuickAddPick={handleQuickAddPick}
                          onOpenMatch={onOpenMatch}
                          onOpenCard={onOpenCard}
                          onSwitchTab={(t) => {
                            onSwitchTab(t);
                            onClose();
                          }}
                        />
                      )}

                      {/* Concise Analytical Readout */}
                      {msg.content && <FormattedAgentMarkdown text={msg.content} />}

                      {/* Action Links (including 1-click import_slip) */}
                      {msg.actions && msg.actions.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {msg.actions.map((act, idx) => {
                            const isImport = act.type === 'import_slip';
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => handleActionClick(act)}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition-colors ${
                                  isImport
                                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 shadow'
                                    : 'bg-slate-950 hover:bg-slate-800 border border-amber-400/40 text-amber-300'
                                }`}
                              >
                                <span>{act.label}</span>
                                {!isImport && <ArrowUpRight className="w-3.5 h-3.5" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {busy && (
                <div className="inline-flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-slate-900 border border-slate-800 text-xs font-semibold text-sky-300">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在调取实盘数据库执行量化推演…
                </div>
              )}
            </div>
          )}
        </div>

        {/* Clean Unified Bottom Input Bar */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-950/95 border-t border-slate-800 space-y-2.5 shrink-0">
          {messages.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {compactFollowUps.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => void handleSend(item.prompt)}
                  disabled={busy}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-amber-400/45 text-[11px] font-semibold text-slate-300 hover:text-amber-300 cursor-pointer transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-center gap-2 rounded-xl bg-slate-900 border border-slate-700 focus-within:border-amber-400 px-2.5 py-1.5 transition-colors"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="问欧冠晋级、蒙特卡洛夺冠率、策略回测，或直接追问「那客队改打5-4-1呢」..."
              className="flex-1 bg-transparent px-1.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>推演</span>
            </button>
          </form>
        </div>
      </aside>
    </div>
  );
};
