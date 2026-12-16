import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Loader2,
  Lock,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ActiveTab } from '../utils/userPreferences';
import {
  AgentActionLink,
  AgentChatMessage,
  AgentDataContext,
  AgentLlmConfig,
  loadAgentLlmConfig,
  queryFootballMasterAgent,
  saveAgentLlmConfig,
} from '../utils/footballAgentEngine';

interface AgentCopilotDrawerProps {
  open: boolean;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
  onClose: () => void;
  dataContext: AgentDataContext;
  onOpenMatch: (matchId: string) => void;
  onOpenCard: (cardId: string) => void;
  onSwitchTab: (tab: ActiveTab) => void;
}

const PROVIDER_PRESETS: Record<
  AgentLlmConfig['provider'],
  { label: string; baseUrl: string; model: string }
> = {
  deepseek: {
    label: 'DeepSeek (OpenAI兼容)',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  ark: {
    label: '火山方舟 Ark (Doubao)',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'ep-填入你的推理接入点',
  },
  gemini: {
    label: 'Google Gemini API',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  openai_custom: {
    label: '自定义 OpenAI 兼容',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
};

function renderInlineRichText(line: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="text-white font-extrabold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-amber-300 font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedAgentMarkdown({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-xs text-slate-200 leading-relaxed">
      {lines.map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={i} className="text-sm font-extrabold text-amber-300 pt-1">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <blockquote
              key={i}
              className="rounded-lg bg-emerald-950/35 border-l-2 border-emerald-400 px-2.5 py-1.5 text-[11px] text-emerald-200"
            >
              {renderInlineRichText(line.slice(2))}
            </blockquote>
          );
        }
        if (/^\s*[-*]\s+/.test(line)) {
          const indent = line.startsWith('  ') ? 'pl-4' : '';
          return (
            <div key={i} className={`flex items-start gap-1.5 ${indent}`}>
              <span className="text-amber-400 mt-0.5">•</span>
              <span className="flex-1">{renderInlineRichText(line.replace(/^\s*[-*]\s+/, ''))}</span>
            </div>
          );
        }
        if (/^\d+\.\s+/.test(line)) {
          const num = line.match(/^(\d+\.)\s+/)?.[1] || '1.';
          return (
            <div key={i} className="flex items-start gap-1.5">
              <span className="font-mono font-bold text-sky-400 shrink-0">{num}</span>
              <span className="flex-1">{renderInlineRichText(line.replace(/^\d+\.\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineRichText(line)}</p>;
      })}
    </div>
  );
}

export const AgentCopilotDrawer: React.FC<AgentCopilotDrawerProps> = ({
  open,
  initialPrompt,
  onConsumeInitialPrompt,
  onClose,
  dataContext,
  onOpenMatch,
  onOpenCard,
  onSwitchTab,
}) => {
  const [messages, setMessages] = useState<AgentChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      mode: 'local_tools',
      content: [
        '### 🤖 你好，我是足球大师 Agent 战术与量化副驾',
        '> 🔒 **核心准则**：所有待赛正式 AI 胜率预测在开赛前硬锁定快照；你在这里发起的任何 **滚球推演** 或 **阵容变阵 What-If 试算** 均在独立沙盒运行，绝不污染赛前预测账本。',
        '',
        '- 支持查询 **本轮高置信稳胆 / 精选2串1 / 爆冷暗雷排查**',
        '- 支持任意单场的 **阵型相克、主客分项、底层射正(xSOT)、战意与盘口深度拆解**',
        '- 支持自然语言 **滚球态势推演**（如：`阿森纳 65分钟 0-1 落后滚球胜率与下一球概率`）与 **What-If 变阵/伤缺试算**',
      ].join('\n'),
    },
  ]);
  const [input, setInput] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [llmCfg, setLlmCfg] = useState<AgentLlmConfig>(() => loadAgentLlmConfig());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  const handleSend = async (rawText?: string) => {
    const q = (rawText ?? input).trim();
    if (!q || busy) return;
    if (!rawText) setInput('');

    const userMsg: AgentChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: q,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    };
    setMessages((prev) => [...prev, userMsg]);
    setBusy(true);

    try {
      const reply = await queryFootballMasterAgent(q, dataContext, llmCfg);
      const assistantMsg: AgentChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: reply.content,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        mode: reply.mode,
        toolTraces: reply.toolTraces,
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
  const quickPrompts = fm
    ? [
        `深度剖析 ${fm.homeNameZh} vs ${fm.awayNameZh} 的五维因子与经验纠偏`,
        `假如 ${fm.awayNameZh} 改打 5-4-1 铁桶阵，${fm.homeNameZh} vs ${fm.awayNameZh} 胜率怎么变？`,
        `模拟 ${fm.homeNameZh} vs ${fm.awayNameZh} 65分钟 0-1 落后时的滚球胜率与下一球概率`,
        '本轮最稳的胆码和精选2串1有哪些？',
        '帮我扫描本轮有哪些强队冷门暗雷场次？',
      ]
    : [
        '本轮最稳的胆码和精选2串1有哪些？',
        '帮我扫描本轮有哪些强队冷门暗雷与经验纠偏场次？',
        '深度剖析阿森纳下一场比赛的五维战术与盘口信号',
        '模拟皇马 68分钟 1-1 且客队少一人时的滚球胜率与下一球归属',
        '帮我找英超速度 > 87 且本月总评上涨的边锋球员',
        '审计本赛季 AI 复盘总账本准确率与四大核心错因',
      ];

  const handleActionClick = (act: AgentActionLink) => {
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

  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="relative w-full max-w-xl h-full bg-[#090f1d] border-l border-slate-700/80 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-slate-950 via-[#101a30] to-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-300 via-amber-500 to-amber-600 flex items-center justify-center shadow">
              <Bot className="w-5 h-5 text-slate-950" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-extrabold text-white">足球大师 Agent · 战术与滚球副驾</h3>
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold">
                  {llmCfg.enabled && llmCfg.apiKey ? 'LLM + 本地工具' : '本地多工具零延迟'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 flex items-center gap-1">
                <Lock className="w-3 h-3 text-emerald-400" />
                直连实盘卡库与复盘账本 · 赛前锁定预测只读零污染
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className={`p-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                showSettings
                  ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
              title="配置可选外部大模型 API (DeepSeek / 火山方舟 / Gemini)"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMessages((prev) => prev.slice(0, 1))}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-300 cursor-pointer"
              title="清空对话历史"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Optional BYOK LLM Configuration Drawer */}
        {showSettings && (
          <div className="p-3.5 bg-slate-950 border-b border-slate-800 space-y-2.5 text-xs shrink-0">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-amber-300">
                ⚙️ 可选大模型推理增强（密钥仅保存在本地浏览器）
              </span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={llmCfg.enabled}
                  onChange={(e) => updateConfig({ enabled: e.target.checked })}
                  className="accent-amber-400"
                />
                <span className="text-slate-200 font-bold">启用外部 LLM 润色推理</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-slate-400">服务商预设</label>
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
                  className="w-full mt-0.5 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
                >
                  {Object.entries(PROVIDER_PRESETS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] text-slate-400">模型名 / Endpoint ID</label>
                <input
                  type="text"
                  value={llmCfg.model}
                  onChange={(e) => updateConfig({ model: e.target.value })}
                  className="w-full mt-0.5 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-mono text-[11px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-slate-400">API Base URL</label>
                <input
                  type="text"
                  value={llmCfg.baseUrl}
                  onChange={(e) => updateConfig({ baseUrl: e.target.value })}
                  className="w-full mt-0.5 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-mono text-[11px]"
                />
              </div>
              <div>
                <label className="text-[10px] text-slate-400">API Key（未填则默认用本地工具引擎）</label>
                <input
                  type="password"
                  value={llmCfg.apiKey}
                  onChange={(e) => updateConfig({ apiKey: e.target.value })}
                  placeholder="sk-..."
                  className="w-full mt-0.5 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-mono text-[11px]"
                />
              </div>
            </div>
          </div>
        )}

        {/* Active Match Context Pill */}
        {fm && (
          <div className="px-4 py-2 bg-amber-400/10 border-b border-amber-400/25 flex items-center justify-between text-[11px] shrink-0">
            <span className="text-amber-200 truncate">
              当前挂载焦点赛事：<strong>{fm.issueCode} {fm.homeNameZh} vs {fm.awayNameZh}</strong>（赛前预测：{fm.prediction.pickLabel}）
            </span>
            <button
              type="button"
              onClick={() => onOpenMatch(fm.id)}
              className="text-amber-300 font-bold hover:underline shrink-0 ml-2 cursor-pointer"
            >
              查看弹窗 →
            </button>
          </div>
        )}

        {/* Messages Stream */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[94%] rounded-2xl p-3.5 space-y-2.5 ${
                  msg.role === 'user'
                    ? 'bg-amber-400 text-slate-950 font-bold text-xs shadow'
                    : 'bg-slate-900/95 border border-slate-800 text-slate-200 shadow-lg'
                }`}
              >
                {msg.role === 'assistant' && msg.toolTraces && msg.toolTraces.length > 0 && (
                  <div className="space-y-1 pb-2 border-b border-slate-800/80">
                    {msg.toolTraces.map((tr, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-1.5 text-[10px] text-sky-300 bg-sky-950/40 border border-sky-500/25 rounded-lg px-2 py-1"
                      >
                        <Wrench className="w-3 h-3 text-sky-400 shrink-0 mt-0.5" />
                        <div>
                          <strong>{tr.labelZh}：</strong>
                          <span className="text-slate-300">{tr.summaryZh}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {msg.role === 'user' ? (
                  <div>{msg.content}</div>
                ) : (
                  <FormattedAgentMarkdown text={msg.content} />
                )}

                {msg.role === 'assistant' && msg.actions && msg.actions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800/80">
                    {msg.actions.map((act, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleActionClick(act)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-amber-400/35 text-amber-300 text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        <span>{act.label}</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="text-[10px] text-slate-500 mt-1 px-1 flex items-center gap-1">
                {msg.role === 'assistant' && msg.mode === 'llm_grounded' && (
                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                )}
                {msg.timestamp}
              </span>
            </div>
          ))}

          {busy && (
            <div className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-900 border border-slate-800 text-xs text-sky-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              正在检索实盘数据库并执行战术推演…
            </div>
          )}
        </div>

        {/* Quick Prompts + Input Box */}
        <div className="p-3.5 bg-slate-950 border-t border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => void handleSend(qp)}
                disabled={busy}
                className="px-2.5 py-1 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] text-slate-300 hover:text-amber-300 whitespace-nowrap cursor-pointer shrink-0 transition-colors"
              >
                {qp}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="问任何比赛战术、冷门暗雷、65'滚球胜率、或假如某主力缺阵..."
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 focus:border-amber-400 focus:outline-none text-xs text-white placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              推演
            </button>
          </form>
        </div>
      </aside>
    </div>
  );
};
