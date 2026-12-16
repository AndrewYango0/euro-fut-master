import {
  AiReviewLedgerDataset,
  ClubSummary,
  FutCard,
  LeagueId,
  MatchHubDataset,
  MatchItem,
  TeamFormationsDataset,
} from '../types/football';
import {
  computeInPlayAnalysis,
  computeLineupWhatIfSimulation,
} from './inPlayEngine';

export interface AgentToolTrace {
  toolName: string;
  labelZh: string;
  summaryZh: string;
}

export interface AgentActionLink {
  type: 'open_match' | 'open_card' | 'switch_tab';
  label: string;
  targetId: string;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  mode?: 'local_tools' | 'llm_grounded';
  toolTraces?: AgentToolTrace[];
  actions?: AgentActionLink[];
}

export interface AgentLlmConfig {
  enabled: boolean;
  provider: 'deepseek' | 'ark' | 'gemini' | 'openai_custom';
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const DEFAULT_AGENT_LLM_CONFIG: AgentLlmConfig = {
  enabled: false,
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
};

const AGENT_LLM_STORAGE_KEY = 'efm_agent_llm_config_v1';

export function loadAgentLlmConfig(): AgentLlmConfig {
  if (typeof window === 'undefined') return DEFAULT_AGENT_LLM_CONFIG;
  try {
    const raw = window.localStorage.getItem(AGENT_LLM_STORAGE_KEY);
    if (!raw) return DEFAULT_AGENT_LLM_CONFIG;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_AGENT_LLM_CONFIG, ...parsed };
  } catch {
    return DEFAULT_AGENT_LLM_CONFIG;
  }
}

export function saveAgentLlmConfig(cfg: AgentLlmConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AGENT_LLM_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

export interface AgentDataContext {
  hub: MatchHubDataset | null;
  clubs: ClubSummary[];
  cards: FutCard[];
  reviewLedger: AiReviewLedgerDataset | null;
  teamFormations: TeamFormationsDataset | null;
  focusedMatch: MatchItem | null;
}

const LEAGUE_KEYWORDS: { token: string; id: LeagueId; name: string }[] = [
  { token: '英超', id: 'eng.1', name: '英超' },
  { token: '西甲', id: 'esp.1', name: '西甲' },
  { token: '意甲', id: 'ita.1', name: '意甲' },
  { token: '德甲', id: 'ger.1', name: '德甲' },
  { token: '法甲', id: 'fra.1', name: '法甲' },
];

const CLUB_NICKNAMES: Record<string, string> = {
  枪手: '阿森纳',
  蓝军: '切尔西',
  红军: '利物浦',
  蓝月: '曼城',
  红魔: '曼联',
  热刺: '托特纳姆热刺',
  纽卡: '纽卡斯尔联',
  维拉: '阿斯顿维拉',
  皇马: '皇家马德里',
  巴萨: '巴塞罗那',
  马竞: '马德里竞技',
  皇社: '皇家社会',
  毕巴: '毕尔巴鄂竞技',
  黄潜: '比利亚雷亚尔',
  国米: '国际米兰',
  米兰: 'AC米兰',
  尤文: '尤文图斯',
  那不勒斯: '那不勒斯',
  拜仁: '拜仁慕尼黑',
  多特: '多特蒙德',
  药厂: '勒沃库森',
  莱比锡: 'RB莱比锡',
  大巴黎: '巴黎圣日耳曼',
  巴黎: '巴黎圣日耳曼',
};

function expandNicknames(query: string): string {
  let out = query;
  for (const [nick, full] of Object.entries(CLUB_NICKNAMES)) {
    if (out.includes(nick) && !out.includes(full)) {
      out += ` ${full}`;
    }
  }
  return out;
}

function findReferencedMatch(
  rawQuery: string,
  matches: MatchItem[],
  focusedMatch: MatchItem | null
): MatchItem | null {
  const q = expandNicknames(rawQuery).toLowerCase();

  // 1. Check exact issueCode e.g. 周六001
  const issueMatch = rawQuery.match(/周[一二三四五六日]\d{3}/);
  if (issueMatch) {
    const found = matches.find((m) => m.issueCode === issueMatch[0]);
    if (found) return found;
  }

  // 2. Match club names prioritizing live ('in') & upcoming ('pre'), then most recent 'post'
  const scored: { m: MatchItem; score: number }[] = [];
  for (const m of matches) {
    let hitCount = 0;
    const hShort = m.homeNameZh.replace(/竞技|联|足球俱乐部/g, '');
    const aShort = m.awayNameZh.replace(/竞技|联|足球俱乐部/g, '');
    if (q.includes(m.homeNameZh.toLowerCase()) || (hShort.length >= 2 && q.includes(hShort.toLowerCase()))) {
      hitCount += 2;
    }
    if (q.includes(m.awayNameZh.toLowerCase()) || (aShort.length >= 2 && q.includes(aShort.toLowerCase()))) {
      hitCount += 2;
    }
    if (hitCount > 0) {
      const statusWeight = m.status === 'in' ? 1.5 : m.status === 'pre' ? 1.2 : 0.4;
      scored.push({ m, score: hitCount + statusWeight });
    }
  }
  if (scored.length > 0) {
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.m.status === 'pre' && b.m.status === 'pre') {
        return a.m.kickoffUtc.localeCompare(b.m.kickoffUtc);
      }
      return b.m.kickoffUtc.localeCompare(a.m.kickoffUtc);
    });
    return scored[0].m;
  }

  if (
    focusedMatch &&
    /这场|本场|当前|该场|怎么看|胜率|滚球|缺阵|变阵|下一球/.test(rawQuery)
  ) {
    return focusedMatch;
  }
  return null;
}

/**
 * Executes deterministic, grounded football analytics tool calls against the live loaded datasets.
 */
export function runLocalFootballAgentTools(
  query: string,
  ctx: AgentDataContext
): {
  markdown: string;
  toolTraces: AgentToolTrace[];
  actions: AgentActionLink[];
  groundedContextJson: string;
} {
  const { hub, clubs, cards, reviewLedger, focusedMatch } = ctx;
  const traces: AgentToolTrace[] = [];
  const actions: AgentActionLink[] = [];
  const qExpanded = expandNicknames(query);
  const qLower = qExpanded.toLowerCase();

  if (!hub) {
    return {
      markdown: '赛事数据正在加载中，请稍候片刻再向我提问。',
      toolTraces: [],
      actions: [],
      groundedContextJson: '{}',
    };
  }

  const leagueFilter = LEAGUE_KEYWORDS.find((lk) => qExpanded.includes(lk.token))?.id || null;
  const targetMatch = findReferencedMatch(query, hub.matches, focusedMatch);
  const clubMap = new Map(clubs.map((c) => [c.id, c]));
  const clubExpMap = new Map(
    (reviewLedger?.experienceStore?.clubProfiles || []).map((cp) => [cp.clubId, cp])
  );

  // ---------------------------------------------------------------------------
  // Tool Route 1: In-Play Live / Game-State Simulation Query
  // ---------------------------------------------------------------------------
  const isInPlayIntent =
    /滚球|进行中|下一球|绝杀|少一人|少打一人|染红|红牌.*落后|分钟|\d+'\s*\d+[-:]\d+|\d+[-:]\d+.*分钟/.test(
      query
    );
  if (isInPlayIntent) {
    const liveMatches = hub.matches.filter((m) => m.status === 'in');
    const matchForLive =
      targetMatch ||
      liveMatches[0] ||
      hub.matches.find((m) => m.status === 'pre') ||
      hub.matches[0];

    if (matchForLive) {
      const minMatch = query.match(/(\d{1,2})\s*(?:分钟|'|分)/);
      const scoreMatch = query.match(/(\d)\s*[-:比]\s*(\d)/);
      const hasRedHome = /主队.*(红牌|少一人|染红)|少打一人/.test(query);
      const hasRedAway = /客队.*(红牌|少一人|染红)/.test(query);

      const useOverride =
        matchForLive.status !== 'in' || Boolean(minMatch || scoreMatch || hasRedHome || hasRedAway);

      const res = computeInPlayAnalysis(
        matchForLive,
        useOverride
          ? {
              minute: minMatch ? Number(minMatch[1]) : matchForLive.status === 'in' ? 60 : 65,
              homeScore: scoreMatch ? Number(scoreMatch[1]) : matchForLive.homeScore ?? 0,
              awayScore: scoreMatch ? Number(scoreMatch[2]) : matchForLive.awayScore ?? 0,
              homeRedCards: hasRedHome ? 1 : matchForLive.homeRedCards ?? 0,
              awayRedCards: hasRedAway ? 1 : matchForLive.awayRedCards ?? 0,
              momentumBias: /主.*围攻|主.*压制/.test(query)
                ? 3
                : /客.*围攻|客.*压制/.test(query)
                ? -3
                : 0,
            }
          : null
      );

      traces.push({
        toolName: 'simulate_inplay_live_momentum',
        labelZh: '滚球马尔可夫-泊松动态推演引擎',
        summaryZh: `推演 ${matchForLive.homeNameZh} vs ${matchForLive.awayNameZh} (${res.minute}' 比分 ${res.currentScore[0]}-${res.currentScore[1]})，严守赛前预测零修改隔离`,
      });
      actions.push({
        type: 'open_match',
        label: `打开 ${matchForLive.homeNameZh} vs ${matchForLive.awayNameZh} 滚球沙盘`,
        targetId: matchForLive.id,
      });

      const md = [
        `### 📡 滚球动态态势推演：${matchForLive.homeNameZh} vs ${matchForLive.awayNameZh}`,
        `> 🔒 **赛前预测硬锁定保护**：赛前锁定主推为 **【${res.lockedPreMatchPick}】**（主 ${res.lockedPreMatchProbs[0]}% / 平 ${res.lockedPreMatchProbs[1]}% / 客 ${res.lockedPreMatchProbs[2]}%），开赛后永久封存不改动。`,
        '',
        `- **推演场景**：${res.mode === 'live_actual' ? 'ESPN 实时滚球实况' : '沙盒情景试算'} · **${res.minute}'** · 当前比分 **${res.currentScore[0]} : ${res.currentScore[1]}**（红牌 ${res.redCards[0]}:${res.redCards[1]}）`,
        `- **实时动态胜平负**：主胜 **${res.liveProbs[0]}%** (${res.probShiftVsLocked[0] >= 0 ? '+' : ''}${res.probShiftVsLocked[0]}%) ｜ 平局 **${res.liveProbs[1]}%** (${res.probShiftVsLocked[1] >= 0 ? '+' : ''}${res.probShiftVsLocked[1]}%) ｜ 客胜 **${res.liveProbs[2]}%** (${res.probShiftVsLocked[2] >= 0 ? '+' : ''}${res.probShiftVsLocked[2]}%)`,
        `- **下一粒进球归属**：${matchForLive.homeNameZh} **${res.nextGoal.homePct}%** ｜ 维持当前比分完场 **${res.nextGoal.nonePct}%** ｜ ${matchForLive.awayNameZh} **${res.nextGoal.awayPct}%**`,
        `- **剩余时间预期进球**：+${res.remHomeXg} : +${res.remAwayXg}（预计总球 **${res.projectedTotalGoals}**，大 ${res.ouLine} 球概率 **${res.liveOverProb}%**，破门威胁度 **${res.goalThreatIndex}/100**）`,
        `- **实时终场波胆 Top3**：${res.topFinalScores
          .slice(0, 3)
          .map((s) => `\`${s.score}\` (${s.prob}%)`)
          .join(' · ')}`,
        `- **战术信号**：${res.keySignalsZh.join('；')}`,
      ].join('\n');

      return {
        markdown: md,
        toolTraces: traces,
        actions,
        groundedContextJson: JSON.stringify({ match: matchForLive.id, inPlay: res }),
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Tool Route 2: Counterfactual What-If Lineup / Formation Simulation
  // ---------------------------------------------------------------------------
  const isWhatIfIntent =
    /假如|如果|假设|变阵|改打|缺阵|不上|轮休|替补|[345]-\d-\d(?:-\d)?/.test(query) &&
    Boolean(targetMatch);
  if (isWhatIfIntent && targetMatch) {
    const hClub = clubMap.get(targetMatch.homeClubId) || null;
    const aClub = clubMap.get(targetMatch.awayClubId) || null;
    const hSquad = cards.filter((c) => c.clubId === targetMatch.homeClubId && c.role === 'player');
    const aSquad = cards.filter((c) => c.clubId === targetMatch.awayClubId && c.role === 'player');

    const fmMatches = query.match(/[345]-\d-\d(?:-\d)?/g) || [];
    const baseHFm =
      targetMatch.prediction.deepFactors?.homeFormation || hClub?.formation || '4-2-3-1';
    const baseAFm =
      targetMatch.prediction.deepFactors?.awayFormation || aClub?.formation || '4-2-3-1';

    let simHFm = baseHFm;
    let simAFm = baseAFm;
    if (fmMatches.length >= 2) {
      simHFm = fmMatches[0] || baseHFm;
      simAFm = fmMatches[1] || baseAFm;
    } else if (fmMatches.length === 1) {
      const onlyFm = fmMatches[0] || baseHFm;
      if (qExpanded.includes(targetMatch.awayNameZh) && !qExpanded.includes(targetMatch.homeNameZh)) {
        simAFm = onlyFm;
      } else {
        simHFm = onlyFm;
      }
    }

    const excludedH: FutCard[] = [];
    const excludedA: FutCard[] = [];
    if (/缺阵|不上|轮休|伤缺|休战|拿掉/.test(query)) {
      for (const p of hSquad) {
        const zh = p.nameZh || '';
        if ((zh.length >= 2 && query.includes(zh)) || query.toLowerCase().includes(p.shortName.toLowerCase())) {
          excludedH.push(p);
        }
      }
      for (const p of aSquad) {
        const zh = p.nameZh || '';
        if ((zh.length >= 2 && query.includes(zh)) || query.toLowerCase().includes(p.shortName.toLowerCase())) {
          excludedA.push(p);
        }
      }
    }

    const sim = computeLineupWhatIfSimulation({
      match: targetMatch,
      homeClub: hClub,
      awayClub: aClub,
      homeSquad: hSquad,
      awaySquad: aSquad,
      config: {
        homeFormation: simHFm,
        awayFormation: simAFm,
        excludedHomeCardIds: excludedH.map((p) => p.id),
        excludedAwayCardIds: excludedA.map((p) => p.id),
      },
    });

    traces.push({
      toolName: 'simulate_counterfactual_what_if',
      labelZh: '反事实阵容/变阵沙盒推演器',
      summaryZh: `沙盒试算 ${targetMatch.homeNameZh}(${simHFm}) vs ${targetMatch.awayNameZh}(${simAFm})，排除主力 ${excludedH.length + excludedA.length} 人`,
    });
    actions.push({
      type: 'open_match',
      label: `打开 ${targetMatch.homeNameZh} vs ${targetMatch.awayNameZh} 沙盘弹窗`,
      targetId: targetMatch.id,
    });

    const missingText =
      excludedH.length + excludedA.length > 0
        ? `模拟缺阵：${[...excludedH, ...excludedA]
            .map((p) => `${p.nameZh || p.shortName}(OVR ${p.ovr})`)
            .join('、')}`
        : '按当前主力池测试变阵对位';

    const md = [
      `### 🧪 What-If 反事实沙盒试算：${targetMatch.homeNameZh} vs ${targetMatch.awayNameZh}`,
      `> 🔒 **正式赛前预测不受影响**：系统正式锁定预测仍为 **【${targetMatch.prediction.pickLabel}】**（主 ${sim.lockedProbs[0]}% / 平 ${sim.lockedProbs[1]}% / 客 ${sim.lockedProbs[2]}%）。`,
      '',
      `- **试算条件**：${targetMatch.homeNameZh} \`${sim.homeFormation}\` (均评 ${sim.homeSimOvr}) vs ${targetMatch.awayNameZh} \`${sim.awayFormation}\` (均评 ${sim.awaySimOvr}) · ${missingText}`,
      `- **沙盒模拟胜率**：主胜 **${sim.simProbs[0]}%** (${sim.probDeltas[0] >= 0 ? '+' : ''}${sim.probDeltas[0]}%) ｜ 平局 **${sim.simProbs[1]}%** (${sim.probDeltas[1] >= 0 ? '+' : ''}${sim.probDeltas[1]}%) ｜ 客胜 **${sim.simProbs[2]}%** (${sim.probDeltas[2] >= 0 ? '+' : ''}${sim.probDeltas[2]}%)`,
      `- **模拟预期进球 & 倾向**：\`${sim.simHomeXg} : ${sim.simAwayXg}\` → 沙盒方向 **【${sim.simPickLabel}】**`,
      `- **战术相克解读**：${sim.tacticalNoteZh}`,
    ].join('\n');

    return {
      markdown: md,
      toolTraces: traces,
      actions,
      groundedContextJson: JSON.stringify({ match: targetMatch.id, whatIf: sim }),
    };
  }

  // ---------------------------------------------------------------------------
  // Tool Route 3: Specific Single-Match Deep Tactical & Experience Analysis
  // ---------------------------------------------------------------------------
  if (targetMatch) {
    const p = targetMatch.prediction;
    const df = p.deepFactors;
    const hExp = clubExpMap.get(targetMatch.homeClubId);
    const aExp = clubExpMap.get(targetMatch.awayClubId);

    traces.push({
      toolName: 'analyze_match_deep_tactical',
      labelZh: '单场五维深层因子与锁定快照透视',
      summaryZh: `提取 ${targetMatch.issueCode} ${targetMatch.homeNameZh} vs ${targetMatch.awayNameZh} 赛前预测、阵型相克、xSOT、伤停与盘口信号`,
    });
    actions.push({
      type: 'open_match',
      label: `查看 ${targetMatch.homeNameZh} vs ${targetMatch.awayNameZh} 完整11v11分析`,
      targetId: targetMatch.id,
    });

    const lines: string[] = [
      `### ⚽ 深度战术与预测剖析：${targetMatch.issueCode} ${targetMatch.homeNameZh} vs ${targetMatch.awayNameZh}`,
      `- **赛程状态**：${targetMatch.leagueName} ${targetMatch.roundLabel} · ${targetMatch.dateBj} ${targetMatch.timeBj}（${
        targetMatch.status === 'pre'
          ? '待赛 · 开赛前将锁定快照'
          : targetMatch.status === 'in'
          ? `进行中 ${targetMatch.statusLabel} (${targetMatch.homeScore}:${targetMatch.awayScore}) · 🔒赛前预测已锁定`
          : `完场 ${targetMatch.homeScore}:${targetMatch.awayScore} · 🔒赛前预测快照已归档`
      }）`,
      `- **AI 赛前正式预测**：**【${p.pickLabel}】**（置信度 **${p.confidence}%**${p.isBanker ? ' · ★稳胆认证' : ''}）｜ 主胜 **${p.homeWinProb}%** / 平 **${p.drawProb}%** / 客胜 **${p.awayWinProb}%** ｜ 泊松 xG \`${p.homeXg} : ${p.awayXg}\`（大2.5球 **${p.over25Prob}%**）`,
    ];

    if (p.correctionReason) {
      lines.push(`- **🧠 经验库纠偏说明**：${p.correctionReason}`);
    }
    if (df) {
      lines.push(
        `- **🧬 五维深层因子**：`,
        `  1. **阵型与战术相克**：${df.tacticalSummaryZh}`,
        `  2. **底层射正支配(xSOT)**：主队 \`${(df.homeSotDominance ?? 0) >= 0 ? '+' : ''}${df.homeSotDominance ?? 0}\` vs 客队 \`${(df.awaySotDominance ?? 0) >= 0 ? '+' : ''}${df.awaySotDominance ?? 0}\``,
        `  3. **主客分项 & 积分战意**：主队【${df.homeStakeZh || '常规'}】${df.homeVenueWinPct != null ? `(主场胜率 ${df.homeVenueWinPct}%)` : ''} vs 客队【${df.awayStakeZh || '常规'}】${df.awayVenueUnbeatenPct != null ? `(客战不败率 ${df.awayVenueUnbeatenPct}%)` : ''}${df.weather ? ` ｜ 球场天气：${df.weather.conditionZh} (${df.weather.tempC}°C)` : ''}`
      );
    }
    if (targetMatch.odds.marketSignals?.summaryZh) {
      lines.push(
        `- **📈 欧亚指数信号**：亚盘终盘 \`${targetMatch.odds.asian.closeLineZh}\` · ${targetMatch.odds.marketSignals.summaryZh}`
      );
    }
    if (hExp?.tags?.length || aExp?.tags?.length) {
      lines.push(
        `- **🛡️ 历史避坑画像**：${[
          hExp?.tags?.length ? `${targetMatch.homeNameZh}[${hExp.tags.join('/')}]` : '',
          aExp?.tags?.length ? `${targetMatch.awayNameZh}[${aExp.tags.join('/')}]` : '',
        ]
          .filter(Boolean)
          .join(' ； ')}`
      );
    }
    lines.push(
      `- **首选波胆矩阵**：${p.topScores
        .slice(0, 4)
        .map((s) => `\`${s.score}\` (${s.prob}%)`)
        .join(' · ')}`
    );

    return {
      markdown: lines.join('\n'),
      toolTraces: traces,
      actions,
      groundedContextJson: JSON.stringify({
        match: {
          title: `${targetMatch.homeNameZh} vs ${targetMatch.awayNameZh}`,
          league: targetMatch.leagueName,
          status: targetMatch.status,
          odds: targetMatch.odds,
          prediction: targetMatch.prediction,
          scheduleContext: targetMatch.scheduleContext,
        },
      }),
    };
  }

  // ---------------------------------------------------------------------------
  // Tool Route 4: Scout Player / Coach Cards Query
  // ---------------------------------------------------------------------------
  if (
    /球员|球星|边锋|前锋|中锋|中场|后腰|后卫|中卫|门将|主帅|教练|速度|射门|盘带|总评|紫金|黑金|potm|totw|黄牌预警|停赛/.test(
      qLower
    )
  ) {
    let pool = [...cards];
    if (leagueFilter) pool = pool.filter((c) => c.leagueId === leagueFilter);
    if (/主帅|教练/.test(query)) pool = pool.filter((c) => c.role === 'coach');
    else pool = pool.filter((c) => c.role === 'player');

    if (/边锋/.test(query)) pool = pool.filter((c) => ['LW', 'RW', 'LM', 'RM'].includes(c.position));
    else if (/前锋|中锋/.test(query)) pool = pool.filter((c) => c.positionGroup === 'FWD');
    else if (/中场|后腰|前腰/.test(query)) pool = pool.filter((c) => c.positionGroup === 'MID');
    else if (/后卫|中卫|边卫/.test(query)) pool = pool.filter((c) => c.positionGroup === 'DEF');
    else if (/门将/.test(query)) pool = pool.filter((c) => c.isGK);

    if (/紫金|potm/i.test(query)) pool = pool.filter((c) => c.rarity === 'potm');
    if (/黑金|totw/i.test(query)) pool = pool.filter((c) => c.rarity === 'totw');
    if (/涨|上升|飙升/.test(query)) pool = pool.filter((c) => c.ovrDelta > 0);
    if (/黄牌预警|差1黄/.test(query)) pool = pool.filter((c) => c.weeklyIntel?.yellowWarning);
    if (/伤病|伤缺/.test(query)) pool = pool.filter((c) => c.weeklyIntel?.availability === 'injured');

    const numMatch = query.match(/(?:>|>=|超过|高于|至少)\s*(\d{2})/);
    const minVal = numMatch ? Number(numMatch[1]) : null;
    if (/速度|pac/i.test(query)) {
      if (minVal) pool = pool.filter((c) => !c.isGK && c.attributes.s1 >= minVal);
      pool.sort((a, b) => b.attributes.s1 - a.attributes.s1 || b.ovr - a.ovr);
    } else if (/射门|sho/i.test(query)) {
      if (minVal) pool = pool.filter((c) => !c.isGK && c.attributes.s2 >= minVal);
      pool.sort((a, b) => b.attributes.s2 - a.attributes.s2 || b.ovr - a.ovr);
    } else if (/涨|飙升/.test(query)) {
      pool.sort((a, b) => b.ovrDelta - a.ovrDelta || b.ovr - a.ovr);
    } else {
      if (minVal) pool = pool.filter((c) => c.ovr >= minVal);
      pool.sort((a, b) => b.ovr - a.ovr || b.formScore - a.formScore);
    }

    const topCards = pool.slice(0, 6);
    traces.push({
      toolName: 'search_scout_cards_and_pk',
      labelZh: '3000+角色卡多维球探检索引擎',
      summaryZh: `命中 ${pool.length} 张符合条件的角色卡，提取前 ${topCards.length} 名核心目标`,
    });

    topCards.slice(0, 3).forEach((c) =>
      actions.push({
        type: 'open_card',
        label: `球探卡：${c.nameZh || c.shortName} (${c.ovr})`,
        targetId: c.id,
      })
    );

    const md = [
      `### 🃏 球探卡库检索结果（共匹配 ${pool.length} 人，展示 Top ${topCards.length}）`,
      '',
      ...topCards.map(
        (c, idx) =>
          `${idx + 1}. **${c.nameZh || c.shortName}**（${c.clubNameZh} · \`${c.position}\` · 总评 **${c.ovr}** ${
            c.ovrDelta > 0 ? `↑+${c.ovrDelta}` : c.ovrDelta < 0 ? `↓${c.ovrDelta}` : ''
          }）— 速度 \`${c.attributes.s1}\` / 射门 \`${c.attributes.s2}\` / 传球 \`${c.attributes.s3}\` / 盘带 \`${c.attributes.s4}\`${
            c.weeklyIntel?.statusBadge ? ` · ⚠️${c.weeklyIntel.statusBadge}` : ''
          }`
      ),
    ].join('\n');

    return {
      markdown: md,
      toolTraces: traces,
      actions,
      groundedContextJson: JSON.stringify({ totalMatched: pool.length, topCards: topCards.map((c) => ({ name: c.nameZh, club: c.clubNameZh, ovr: c.ovr, pos: c.position, attrs: c.attributes })) }),
    };
  }

  // ---------------------------------------------------------------------------
  // Tool Route 5: Upset Alerts, Draw Traps & Risk Radar
  // ---------------------------------------------------------------------------
  if (/爆冷|冷门|暗雷|避坑|风险|平局陷阱|防平|纠偏|轮换/.test(query)) {
    const upcoming = hub.matches.filter(
      (m) => m.status === 'pre' && (!leagueFilter || m.leagueId === leagueFilter)
    );
    const risky = upcoming
      .filter(
        (m) =>
          (m.prediction.baselinePickCode &&
            m.prediction.baselinePickCode !== m.prediction.pickCode) ||
          (m.prediction.riskTags && m.prediction.riskTags.length >= 2) ||
          m.odds.marketSignals?.movementLevel === 'sharp'
      )
      .slice(0, 6);

    traces.push({
      toolName: 'detect_upset_and_draw_traps',
      labelZh: '待赛冷门暗雷与经验纠偏扫描器',
      summaryZh: `扫描 ${upcoming.length} 场待赛，识别 ${risky.length} 场高危冷平/轮换/退热预警场次`,
    });

    risky.slice(0, 3).forEach((m) =>
      actions.push({
        type: 'open_match',
        label: `排查 ${m.homeNameZh} vs ${m.awayNameZh}`,
        targetId: m.id,
      })
    );

    const md = [
      `### 🚨 本轮待赛冷门暗雷 & 经验库主动纠偏清单`,
      risky.length === 0
        ? '当前筛选范围内暂无高危异动待赛。'
        : risky
            .map(
              (m, i) =>
                `${i + 1}. **${m.issueCode} ${m.homeNameZh} vs ${m.awayNameZh}**（${m.leagueName} · ${m.dateBj} ${m.timeBj}）\n   - **锁定推荐**：**【${m.prediction.pickLabel}】**${
                  m.prediction.baselinePickLabel &&
                  m.prediction.baselinePickCode !== m.prediction.pickCode
                    ? `（原初判【${m.prediction.baselinePickLabel}】已被经验库纠偏拦截）`
                    : ''
                }\n   - **风险标签**：${(m.prediction.riskTags || ['盘口分歧']).map((t) => `\`${t}\``).join(' ')}`
            )
            .join('\n'),
    ].join('\n\n');

    return {
      markdown: md,
      toolTraces: traces,
      actions,
      groundedContextJson: JSON.stringify({ riskyMatches: risky.map((m) => ({ id: m.id, title: `${m.homeNameZh} vs ${m.awayNameZh}`, pick: m.prediction.pickLabel, reason: m.prediction.correctionReason, tags: m.prediction.riskTags })) }),
    };
  }

  // ---------------------------------------------------------------------------
  // Tool Route 6: AI Review Ledger & Accuracy Audit
  // ---------------------------------------------------------------------------
  if (/复盘|准确率|命中率|错误率|错因|账本|回测/.test(query) && reviewLedger) {
    const wf = reviewLedger.walkForwardValidation;
    const fl = reviewLedger.frozenLiveValidation;
    const topCauses = reviewLedger.errorTaxonomy.slice(0, 4);

    traces.push({
      toolName: 'audit_ai_review_and_lessons',
      labelZh: 'AI复盘总账本与13类错因统计器',
      summaryZh: `读取 ${reviewLedger.totalReviewed} 场完场核对记录（实盘冻结 ${reviewLedger.frozenPrematchCount} 场 + 滚动回测 ${reviewLedger.walkForwardCount} 场）`,
    });
    actions.push({
      type: 'switch_tab',
      label: '打开 AI复盘与经验库工作台',
      targetId: 'review',
    });

    const md = [
      `### 📊 AI 预测准确率与经验反哺降错审计`,
      `- **全量已核对完场**：**${reviewLedger.totalReviewed} 场**（其中开赛前实盘冻结快照 **${fl?.totalMatches ?? 0} 场**，严格零穿越滚动回测 **${reviewLedger.walkForwardCount ?? 0} 场**）`,
      `- **经验反哺降错成效**：综合首推错误率由静态基线 \`${wf.baselineErrorRatePct}%\` 压降至 **\`${wf.calibratedErrorRatePct}%\`**（净降 **${wf.errorRateReductionPct}%**，成功挽救 **${wf.fixedMatchesCount} 场**失误）`,
      `- **稳胆与细分表现**：稳胆翻车率压降至 **\`${wf.calibratedBankerErrorPct}%\`** ｜ 单选直推命中率 **\`${wf.calibratedSinglePrecisionPct}%\`** ｜ 大小2.5球准确率 **\`${wf.calibratedOuAccuracyPct}%\`**`,
      `- **历史前四大失误根因**：${topCauses.map((c) => `${c.label}(${c.primaryMissCount}次)`).join('、')}`,
    ].join('\n');

    return {
      markdown: md,
      toolTraces: traces,
      actions,
      groundedContextJson: JSON.stringify({ walkForward: wf, frozenLive: fl, topCauses }),
    };
  }

  // ---------------------------------------------------------------------------
  // Default Tool Route 7: Curated Bankers, Smart 2-Leg Parlays & Value Picks
  // ---------------------------------------------------------------------------
  const upcoming = hub.matches.filter(
    (m) => m.status === 'pre' && (!leagueFilter || m.leagueId === leagueFilter)
  );
  const matchById = new Map(hub.matches.map((m) => [m.id, m]));
  const bankers = hub.aiHighlights.bankerMatchIds
    .map((id) => matchById.get(id))
    .filter((m): m is MatchItem => Boolean(m && (!leagueFilter || m.leagueId === leagueFilter)))
    .slice(0, 4);
  const values = hub.aiHighlights.valueMatchIds
    .map((id) => matchById.get(id))
    .filter((m): m is MatchItem => Boolean(m && (!leagueFilter || m.leagueId === leagueFilter)))
    .slice(0, 3);
  const parlays = hub.aiHighlights.smartParlays.slice(0, 2);

  traces.push({
    toolName: 'scan_curated_bankers_and_value',
    labelZh: '待赛稳胆锦囊、精选2串1与价值偏差引擎',
    summaryZh: `从 ${upcoming.length} 场待赛中遴选 ${bankers.length} 场五维校准稳胆与 ${values.length} 场高价值博弈`,
  });

  bankers.slice(0, 3).forEach((m) =>
    actions.push({
      type: 'open_match',
      label: `稳胆：${m.homeNameZh} vs ${m.awayNameZh}`,
      targetId: m.id,
    })
  );

  const md = [
    `### 🏆 足球大师 Agent · 本轮精选稳胆与价值锦囊${leagueFilter ? `（${LEAGUE_KEYWORDS.find((x) => x.id === leagueFilter)?.name}）` : ''}`,
    `> 所有待赛推荐均已注入**阵型相克、主客分项、底层射正(xSOT)、战意差与赔率共识**校准，并将在开赛前一刻硬锁定快照。`,
    '',
    `**1. 高置信精选稳胆（${bankers.length} 场）：**`,
    ...(bankers.length > 0
      ? bankers.map(
          (m, idx) =>
            `${idx + 1}. **${m.issueCode} ${m.homeNameZh} vs ${m.awayNameZh}**（${m.leagueName} · ${m.dateBj} ${m.timeBj}）→ **【${m.prediction.pickLabel}】**（置信 **${m.prediction.confidence}%**，xG \`${m.prediction.homeXg}:${m.prediction.awayXg}\`）`
        )
      : ['- 当前筛选联赛暂无满足严格护栏的单选稳胆。']),
    '',
    `**2. 指数价值偏差博弈（${values.length} 场）：**`,
    ...(values.length > 0
      ? values.map(
          (m) =>
            `- **${m.issueCode} ${m.homeNameZh} vs ${m.awayNameZh}**：博 **【${m.prediction.valueLabel}】**（模型胜率超市场隐含概率 **+${m.prediction.valueEdgePct}%**）`
        )
      : ['- 暂无显著正向价值偏差场次。']),
    ...(parlays.length > 0 && !leagueFilter
      ? [
          '',
          `**3. AI 精选 2串1 组合：**`,
          ...parlays.map(
            (sp) =>
              `- **${sp.title}**（组合赔率 \`${sp.combinedOdds}\` · 联合命中率 **${sp.hitProbPct}%**）：${sp.legs
                .map((l) => `${l.matchTitle}【${l.pickLabel}】`)
                .join(' × ')}`
          ),
        ]
      : []),
  ].join('\n');

  return {
    markdown: md,
    toolTraces: traces,
    actions,
    groundedContextJson: JSON.stringify({
      bankers: bankers.map((m) => ({ title: `${m.homeNameZh} vs ${m.awayNameZh}`, pick: m.prediction.pickLabel, conf: m.prediction.confidence, xg: [m.prediction.homeXg, m.prediction.awayXg] })),
      values: values.map((m) => ({ title: `${m.homeNameZh} vs ${m.awayNameZh}`, valuePick: m.prediction.valueLabel, edge: m.prediction.valueEdgePct })),
    }),
  };
}

/**
 * Optional BYOK LLM reasoning layer grounded strictly on the retrieved local tool JSON.
 * Falls back cleanly to `localMarkdown` if API fails or is disabled.
 */
export async function queryFootballMasterAgent(
  userQuery: string,
  ctx: AgentDataContext,
  llmConfig: AgentLlmConfig
): Promise<{
  content: string;
  mode: 'local_tools' | 'llm_grounded';
  toolTraces: AgentToolTrace[];
  actions: AgentActionLink[];
}> {
  const localRes = runLocalFootballAgentTools(userQuery, ctx);

  if (!llmConfig.enabled || !llmConfig.apiKey.trim()) {
    return {
      content: localRes.markdown,
      mode: 'local_tools',
      toolTraces: localRes.toolTraces,
      actions: localRes.actions,
    };
  }

  const systemPrompt = [
    '你是 EURO FUT MASTER（足球大师 Agent）的首席战术与量化足球分析师。',
    '你必须严格基于下方【本地工具检索实盘数据】回答用户问题，严禁编造比分、伤停或赔率。',
    '核心铁律：赛前锁定的 AI 胜率预测（prediction）在开赛前即封存锁定，任何滚球推演或 What-If 阵容沙盒试算都是独立分析通道，绝不能混淆或篡改赛前锁定预测。',
    '输出风格：专业、精炼、结构清晰，使用 Markdown 要点给出明确结论与风险提示。',
    `【本地工具检索实盘数据】：\n${localRes.groundedContextJson}`,
    `【本地基线推演摘要】：\n${localRes.markdown}`,
  ].join('\n\n');

  try {
    if (llmConfig.provider === 'gemini') {
      const modelName = llmConfig.model.trim() || 'gemini-2.5-flash';
      const base = (llmConfig.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(
        /\/+$/,
        ''
      );
      const url = `${base}/models/${modelName}:generateContent?key=${encodeURIComponent(
        llmConfig.apiKey.trim()
      )}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userQuery }] }],
          generationConfig: { temperature: 0.35, maxOutputTokens: 900 },
        }),
      });
      if (!resp.ok) throw new Error(`Gemini HTTP ${resp.status}`);
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof text === 'string' && text.trim()) {
        return {
          content: text.trim(),
          mode: 'llm_grounded',
          toolTraces: localRes.toolTraces,
          actions: localRes.actions,
        };
      }
    } else {
      const base = (llmConfig.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
      const url = `${base}/chat/completions`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llmConfig.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: llmConfig.model.trim() || 'deepseek-chat',
          temperature: 0.35,
          max_tokens: 900,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userQuery },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`LLM HTTP ${resp.status}`);
      const data = await resp.json();
      const text = data?.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim()) {
        return {
          content: text.trim(),
          mode: 'llm_grounded',
          toolTraces: localRes.toolTraces,
          actions: localRes.actions,
        };
      }
    }
  } catch (err) {
    const fallbackNote = `\n\n---\n*注：外部大模型接口暂不可达（${
      err instanceof Error ? err.message : '网络受限'
    }），已自动由本地多工具引擎返回精准实盘推演。*`;
    return {
      content: localRes.markdown + fallbackNote,
      mode: 'local_tools',
      toolTraces: localRes.toolTraces,
      actions: localRes.actions,
    };
  }

  return {
    content: localRes.markdown,
    mode: 'local_tools',
    toolTraces: localRes.toolTraces,
    actions: localRes.actions,
  };
}
