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

export type AgentVisualWidget =
  | {
      kind: 'match_cards';
      items: {
        matchId: string;
        issueCode: string;
        leagueName: string;
        kickoffText: string;
        homeNameZh: string;
        awayNameZh: string;
        homeLogo: string;
        awayLogo: string;
        pickLabel: string;
        confidence: number;
        isBanker: boolean;
        probs: [number, number, number];
        xg: [number, number];
        badgeText?: string;
        badgeTone?: 'emerald' | 'amber' | 'rose' | 'sky';
        subNote?: string;
      }[];
    }
  | {
      kind: 'inplay_gauge';
      matchId: string;
      homeNameZh: string;
      awayNameZh: string;
      homeLogo: string;
      awayLogo: string;
      modeLabel: string;
      minute: number;
      score: [number, number];
      redCards: [number, number];
      lockedPick: string;
      lockedProbs: [number, number, number];
      liveProbs: [number, number, number];
      probDeltas: [number, number, number];
      nextGoal: { homePct: number; nonePct: number; awayPct: number };
      goalThreatIndex: number;
      highGoalAlert: boolean;
      topScores: { score: string; prob: number }[];
    }
  | {
      kind: 'whatif_duel';
      matchId: string;
      homeNameZh: string;
      awayNameZh: string;
      homeLogo: string;
      awayLogo: string;
      homeFormation: string;
      awayFormation: string;
      homeSimOvr: number;
      awaySimOvr: number;
      lockedPick: string;
      simPick: string;
      lockedProbs: [number, number, number];
      simProbs: [number, number, number];
      probDeltas: [number, number, number];
      simXg: [number, number];
    }
  | {
      kind: 'player_cards';
      items: {
        cardId: string;
        nameZh: string;
        clubNameZh: string;
        clubLogo: string;
        avatarUrl?: string;
        position: string;
        ovr: number;
        ovrDelta: number;
        rarity: string;
        stats: { label: string; val: number }[];
        badge?: string;
      }[];
    }
  | {
      kind: 'audit_kpis';
      totalReviewed: number;
      frozenCount: number;
      baselineErrPct: number;
      calibratedErrPct: number;
      fixedCount: number;
      bankerErrPct: number;
      singlePrecPct: number;
      ouAccPct: number;
    };

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  mode?: 'local_tools' | 'llm_grounded';
  toolTraces?: AgentToolTrace[];
  visualWidget?: AgentVisualWidget;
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

  const issueMatch = rawQuery.match(/周[一二三四五六日]\d{3}/);
  if (issueMatch) {
    const found = matches.find((m) => m.issueCode === issueMatch[0]);
    if (found) return found;
  }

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
    /这场|本场|当前|该场|怎么看|胜率|滚球|缺阵|变阵|下一球|五维|焦点/.test(rawQuery)
  ) {
    return focusedMatch;
  }
  return null;
}

/**
 * Executes deterministic, grounded football analytics tool calls against the live loaded datasets,
 * returning both concise analytical commentary and rich structured UI widgets.
 */
export function runLocalFootballAgentTools(
  query: string,
  ctx: AgentDataContext
): {
  markdown: string;
  toolTraces: AgentToolTrace[];
  visualWidget?: AgentVisualWidget;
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
      markdown: '赛事数据正在加载中，请稍候片刻再试。',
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
        labelZh: '滚球马尔可夫-泊松引擎',
        summaryZh: `${matchForLive.homeNameZh} vs ${matchForLive.awayNameZh} (${res.minute}' ${res.currentScore[0]}:${res.currentScore[1]}) · 赛前快照只读隔离`,
      });
      actions.push({
        type: 'open_match',
        label: '打开单场滚球推演沙盘',
        targetId: matchForLive.id,
      });

      const visualWidget: AgentVisualWidget = {
        kind: 'inplay_gauge',
        matchId: matchForLive.id,
        homeNameZh: matchForLive.homeNameZh,
        awayNameZh: matchForLive.awayNameZh,
        homeLogo: matchForLive.homeLogo,
        awayLogo: matchForLive.awayLogo,
        modeLabel: res.mode === 'live_actual' ? 'ESPN 实况滚球' : '沙盒滚球试算',
        minute: res.minute,
        score: res.currentScore,
        redCards: res.redCards,
        lockedPick: res.lockedPreMatchPick,
        lockedProbs: res.lockedPreMatchProbs,
        liveProbs: res.liveProbs,
        probDeltas: res.probShiftVsLocked,
        nextGoal: res.nextGoal,
        goalThreatIndex: res.goalThreatIndex,
        highGoalAlert: res.highGoalAlert,
        topScores: res.topFinalScores.slice(0, 4).map((s) => ({ score: s.score, prob: s.prob })),
      };

      const md = [
        `**推演结论**：剩余时间双方预期还将产生 \`+${(res.remHomeXg + res.remAwayXg).toFixed(2)}\` 球（全场预计总球 **${res.projectedTotalGoals}**，大 ${res.ouLine} 球概率 **${res.liveOverProb}%**）。`,
        ...res.keySignalsZh.map((s) => `- ${s}`),
      ].join('\n');

      return {
        markdown: md,
        toolTraces: traces,
        visualWidget,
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
    Boolean(targetMatch || hub.matches.find((m) => m.status === 'pre'));
  if (isWhatIfIntent) {
    const mTarget = targetMatch || hub.matches.find((m) => m.status === 'pre')!;
    const hClub = clubMap.get(mTarget.homeClubId) || null;
    const aClub = clubMap.get(mTarget.awayClubId) || null;
    const hSquad = cards.filter((c) => c.clubId === mTarget.homeClubId && c.role === 'player');
    const aSquad = cards.filter((c) => c.clubId === mTarget.awayClubId && c.role === 'player');

    const fmMatches = query.match(/[345]-\d-\d(?:-\d)?/g) || [];
    const baseHFm = mTarget.prediction.deepFactors?.homeFormation || hClub?.formation || '4-2-3-1';
    const baseAFm = mTarget.prediction.deepFactors?.awayFormation || aClub?.formation || '4-2-3-1';

    let simHFm = baseHFm;
    let simAFm = baseAFm;
    if (fmMatches.length >= 2) {
      simHFm = fmMatches[0] || baseHFm;
      simAFm = fmMatches[1] || baseAFm;
    } else if (fmMatches.length === 1) {
      const onlyFm = fmMatches[0] || '5-4-1';
      if (qExpanded.includes(mTarget.awayNameZh) && !qExpanded.includes(mTarget.homeNameZh)) {
        simAFm = onlyFm;
      } else {
        simAFm = onlyFm === baseAFm ? '5-4-1' : onlyFm;
      }
    } else {
      simAFm = '5-4-1';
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
      match: mTarget,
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
      labelZh: '反事实战术沙盒引擎',
      summaryZh: `${mTarget.homeNameZh}(${simHFm}) vs ${mTarget.awayNameZh}(${simAFm}) · 调整球员 ${excludedH.length + excludedA.length} 人`,
    });
    actions.push({
      type: 'open_match',
      label: '进入交互式变阵沙盘微调',
      targetId: mTarget.id,
    });

    const visualWidget: AgentVisualWidget = {
      kind: 'whatif_duel',
      matchId: mTarget.id,
      homeNameZh: mTarget.homeNameZh,
      awayNameZh: mTarget.awayNameZh,
      homeLogo: mTarget.homeLogo,
      awayLogo: mTarget.awayLogo,
      homeFormation: sim.homeFormation,
      awayFormation: sim.awayFormation,
      homeSimOvr: sim.homeSimOvr,
      awaySimOvr: sim.awaySimOvr,
      lockedPick: mTarget.prediction.pickLabel,
      simPick: sim.simPickLabel,
      lockedProbs: sim.lockedProbs,
      simProbs: sim.simProbs,
      probDeltas: sim.probDeltas,
      simXg: [sim.simHomeXg, sim.simAwayXg],
    };

    const missingText =
      excludedH.length + excludedA.length > 0
        ? `- **模拟伤缺/轮休**：${[...excludedH, ...excludedA]
            .map((p) => `${p.nameZh || p.shortName}(OVR ${p.ovr})`)
            .join('、')}\n`
        : '';

    const md = `${missingText}- **战术相克推演**：${sim.tacticalNoteZh}\n- **首选模拟比分**：${sim.topSimScores
      .slice(0, 3)
      .map((s) => `\`${s.score}\` (${s.prob}%)`)
      .join(' · ')}`;

    return {
      markdown: md,
      toolTraces: traces,
      visualWidget,
      actions,
      groundedContextJson: JSON.stringify({ match: mTarget.id, whatIf: sim }),
    };
  }

  // ---------------------------------------------------------------------------
  // Tool Route 3: Specific Single-Match Deep Tactical & Experience Analysis
  // ---------------------------------------------------------------------------
  if (targetMatch || /五维|焦点战/.test(query)) {
    const m =
      targetMatch ||
      hub.matches.find((x) => x.status === 'in') ||
      hub.matches.find((x) => x.status === 'pre') ||
      hub.matches[0]!;
    const p = m.prediction;
    const df = p.deepFactors;
    const hExp = clubExpMap.get(m.homeClubId);
    const aExp = clubExpMap.get(m.awayClubId);

    traces.push({
      toolName: 'analyze_match_deep_tactical',
      labelZh: '单场五维深层战术引擎',
      summaryZh: `${m.issueCode} ${m.homeNameZh} vs ${m.awayNameZh}`,
    });
    actions.push({
      type: 'open_match',
      label: `打开 ${m.homeNameZh} vs ${m.awayNameZh} 11v11对阵板`,
      targetId: m.id,
    });

    const visualWidget: AgentVisualWidget = {
      kind: 'match_cards',
      items: [
        {
          matchId: m.id,
          issueCode: m.issueCode,
          leagueName: `${m.leagueName} · ${m.roundLabel}`,
          kickoffText: `${m.dateBj.slice(5)} ${m.timeBj}`,
          homeNameZh: m.homeNameZh,
          awayNameZh: m.awayNameZh,
          homeLogo: m.homeLogo,
          awayLogo: m.awayLogo,
          pickLabel: p.pickLabel,
          confidence: p.confidence,
          isBanker: p.isBanker,
          probs: [p.homeWinProb, p.drawProb, p.awayWinProb],
          xg: [p.homeXg, p.awayXg],
          badgeText: m.status === 'pre' ? `置信 ${p.confidence}%` : '🔒 赛前已锁',
          badgeTone: p.isBanker ? 'emerald' : 'amber',
          subNote: df?.tacticalSummaryZh,
        },
      ],
    };

    const lines: string[] = [];
    if (p.correctionReason) {
      lines.push(`> **经验库主动纠偏**：${p.correctionReason}`);
    }
    if (df) {
      lines.push(
        `- **底层射正支配 (xSOT)**：${m.homeNameZh} \`${(df.homeSotDominance ?? 0) >= 0 ? '+' : ''}${df.homeSotDominance ?? 0}\` vs ${m.awayNameZh} \`${(df.awaySotDominance ?? 0) >= 0 ? '+' : ''}${df.awaySotDominance ?? 0}\``,
        `- **主客表现 & 抢分战意**：主队【${df.homeStakeZh || '常规'}】${df.homeVenueWinPct != null ? `(主场胜率 ${df.homeVenueWinPct}%)` : ''} vs 客队【${df.awayStakeZh || '常规'}】${df.awayVenueUnbeatenPct != null ? `(客战不败 ${df.awayVenueUnbeatenPct}%)` : ''}`
      );
    }
    if (m.odds.marketSignals?.summaryZh) {
      lines.push(`- **欧亚盘口信号**：亚盘 \`${m.odds.asian.closeLineZh}\` · ${m.odds.marketSignals.summaryZh}`);
    }
    if (hExp?.tags?.length || aExp?.tags?.length) {
      lines.push(
        `- **历史避坑标签**：${[
          hExp?.tags?.length ? `${m.homeNameZh}（${hExp.tags.join(' / ')}）` : '',
          aExp?.tags?.length ? `${m.awayNameZh}（${aExp.tags.join(' / ')}）` : '',
        ]
          .filter(Boolean)
          .join('；')}`
      );
    }
    lines.push(
      `- **Dixon-Coles 波胆 Top4**：${p.topScores
        .slice(0, 4)
        .map((s) => `\`${s.score}\` (${s.prob}%)`)
        .join(' · ')}`
    );

    return {
      markdown: lines.join('\n'),
      toolTraces: traces,
      visualWidget,
      actions,
      groundedContextJson: JSON.stringify({
        match: {
          title: `${m.homeNameZh} vs ${m.awayNameZh}`,
          league: m.leagueName,
          status: m.status,
          odds: m.odds,
          prediction: m.prediction,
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
      labelZh: '3100+球探卡库检索引擎',
      summaryZh: `匹配 ${pool.length} 人 · 精选 Top ${topCards.length}`,
    });

    const visualWidget: AgentVisualWidget = {
      kind: 'player_cards',
      items: topCards.map((c) => ({
        cardId: c.id,
        nameZh: c.nameZh || c.shortName,
        clubNameZh: c.clubNameZh,
        clubLogo: c.clubLogo,
        avatarUrl: c.avatarUrl,
        position: c.position,
        ovr: c.ovr,
        ovrDelta: c.ovrDelta,
        rarity: c.rarity,
        badge: c.weeklyIntel?.statusBadge,
        stats:
          c.role === 'coach'
            ? [
                { label: '战术', val: c.attributes.s1 },
                { label: '进攻', val: c.attributes.s2 },
                { label: '防线', val: c.attributes.s3 },
                { label: '临场', val: c.attributes.s5 },
              ]
            : c.isGK
            ? [
                { label: '扑救', val: c.attributes.s1 },
                { label: '反应', val: c.attributes.s4 },
                { label: '手型', val: c.attributes.s2 },
                { label: '站位', val: c.attributes.s6 },
              ]
            : [
                { label: '速度', val: c.attributes.s1 },
                { label: '射门', val: c.attributes.s2 },
                { label: '传球', val: c.attributes.s3 },
                { label: '盘带', val: c.attributes.s4 },
              ],
      })),
    };

    return {
      markdown: `已从五大联赛角色卡库中匹配到 **${pool.length}** 名目标，点击下方任意球探卡可直接查看六维雷达图或导出高清卡面：`,
      toolTraces: traces,
      visualWidget,
      actions,
      groundedContextJson: JSON.stringify({ totalMatched: pool.length, topCards: topCards.map((c) => ({ name: c.nameZh, club: c.clubNameZh, ovr: c.ovr, pos: c.position })) }),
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
      .slice(0, 4);

    traces.push({
      toolName: 'detect_upset_and_draw_traps',
      labelZh: '待赛冷门暗雷扫描器',
      summaryZh: `扫描 ${upcoming.length} 场待赛 · 拦截 ${risky.length} 场高危异动`,
    });

    const visualWidget: AgentVisualWidget = {
      kind: 'match_cards',
      items: risky.map((m) => ({
        matchId: m.id,
        issueCode: m.issueCode,
        leagueName: m.leagueName,
        kickoffText: `${m.dateBj.slice(5)} ${m.timeBj}`,
        homeNameZh: m.homeNameZh,
        awayNameZh: m.awayNameZh,
        homeLogo: m.homeLogo,
        awayLogo: m.awayLogo,
        pickLabel: m.prediction.pickLabel,
        confidence: m.prediction.confidence,
        isBanker: false,
        probs: [
          m.prediction.homeWinProb,
          m.prediction.drawProb,
          m.prediction.awayWinProb,
        ],
        xg: [m.prediction.homeXg, m.prediction.awayXg],
        badgeText:
          m.prediction.baselinePickLabel &&
          m.prediction.baselinePickCode !== m.prediction.pickCode
            ? `初判${m.prediction.baselinePickLabel} → 纠偏`
            : '冷门预警',
        badgeTone: 'rose',
        subNote: (m.prediction.riskTags || []).slice(0, 3).join(' · '),
      })),
    };

    return {
      markdown:
        risky.length === 0
          ? '当前筛选范围内暂无高危异动待赛。'
          : `已为你筛出本轮 **${risky.length} 场** 存在明显冷平摩擦、欧战疲劳或临场升赔退热的暗雷场次（点击卡片可查看详细纠偏原因）：`,
      toolTraces: traces,
      visualWidget,
      actions,
      groundedContextJson: JSON.stringify({ riskyMatches: risky.map((m) => ({ id: m.id, title: `${m.homeNameZh} vs ${m.awayNameZh}`, pick: m.prediction.pickLabel, tags: m.prediction.riskTags })) }),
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
      labelZh: 'AI复盘总账本审计器',
      summaryZh: `${reviewLedger.totalReviewed} 场完场核对（实盘冻结 ${reviewLedger.frozenPrematchCount} 场）`,
    });
    actions.push({
      type: 'switch_tab',
      label: '进入 AI复盘与经验库总览',
      targetId: 'review',
    });

    const visualWidget: AgentVisualWidget = {
      kind: 'audit_kpis',
      totalReviewed: reviewLedger.totalReviewed,
      frozenCount: fl?.totalMatches ?? 0,
      baselineErrPct: wf.baselineErrorRatePct,
      calibratedErrPct: wf.calibratedErrorRatePct,
      fixedCount: wf.fixedMatchesCount,
      bankerErrPct: wf.calibratedBankerErrorPct,
      singlePrecPct: wf.calibratedSinglePrecisionPct,
      ouAccPct: wf.calibratedOuAccuracyPct,
    };

    const md = `**历史前四大失误根因归因**：${topCauses
      .map((c) => `**${c.label}**（${c.primaryMissCount}次）`)
      .join('、')}。所有已积累经验均已自动反哺至后续待赛校准模型。`;

    return {
      markdown: md,
      toolTraces: traces,
      visualWidget,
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
  const parlays = hub.aiHighlights.smartParlays.slice(0, 2);

  traces.push({
    toolName: 'scan_curated_bankers_and_value',
    labelZh: '五维校准稳胆与2串1引擎',
    summaryZh: `扫描 ${upcoming.length} 场待赛 · 精选 ${bankers.length} 场高置信胆码`,
  });

  const visualWidget: AgentVisualWidget = {
    kind: 'match_cards',
    items: bankers.map((m) => ({
      matchId: m.id,
      issueCode: m.issueCode,
      leagueName: m.leagueName,
      kickoffText: `${m.dateBj.slice(5)} ${m.timeBj}`,
      homeNameZh: m.homeNameZh,
      awayNameZh: m.awayNameZh,
      homeLogo: m.homeLogo,
      awayLogo: m.awayLogo,
      pickLabel: m.prediction.pickLabel,
      confidence: m.prediction.confidence,
      isBanker: m.prediction.isBanker,
      probs: [
        m.prediction.homeWinProb,
        m.prediction.drawProb,
        m.prediction.awayWinProb,
      ],
      xg: [m.prediction.homeXg, m.prediction.awayXg],
      badgeText: m.prediction.isBanker ? `★ 稳胆 ${m.prediction.confidence}%` : `精选 ${m.prediction.confidence}%`,
      badgeTone: 'emerald',
      subNote: m.prediction.deepFactors?.tacticalSummaryZh,
    })),
  };

  const parlayLines =
    parlays.length > 0 && !leagueFilter
      ? [
          '**精选 2串1 组合方案：**',
          ...parlays.map(
            (sp) =>
              `- **${sp.title}**（组合赔率 \`${sp.combinedOdds}\` · 理论命中率 **${sp.hitProbPct}%**）：${sp.legs
                .map((l) => `${l.matchTitle}【${l.pickLabel}】`)
                .join(' × ')}`
          ),
        ].join('\n')
      : '以上推荐均已通过五维深层校准，并将在开赛前一刻硬锁定快照。';

  return {
    markdown: parlayLines,
    toolTraces: traces,
    visualWidget,
    actions,
    groundedContextJson: JSON.stringify({
      bankers: bankers.map((m) => ({ title: `${m.homeNameZh} vs ${m.awayNameZh}`, pick: m.prediction.pickLabel, conf: m.prediction.confidence })),
    }),
  };
}

/**
 * Optional BYOK LLM reasoning layer grounded strictly on the retrieved local tool JSON.
 */
export async function queryFootballMasterAgent(
  userQuery: string,
  ctx: AgentDataContext,
  llmConfig: AgentLlmConfig
): Promise<{
  content: string;
  mode: 'local_tools' | 'llm_grounded';
  toolTraces: AgentToolTrace[];
  visualWidget?: AgentVisualWidget;
  actions: AgentActionLink[];
}> {
  const localRes = runLocalFootballAgentTools(userQuery, ctx);

  if (!llmConfig.enabled || !llmConfig.apiKey.trim()) {
    return {
      content: localRes.markdown,
      mode: 'local_tools',
      toolTraces: localRes.toolTraces,
      visualWidget: localRes.visualWidget,
      actions: localRes.actions,
    };
  }

  const systemPrompt = [
    '你是 EURO FUT MASTER（足球大师 Agent）的首席战术与量化足球分析师。',
    '你必须严格基于下方【本地工具检索实盘数据】回答用户问题，严禁编造比分、伤停或赔率。',
    '核心铁律：赛前锁定的 AI 胜率预测（prediction）在开赛前即封存锁定，任何滚球推演或 What-If 阵容沙盒试算都是独立分析通道，绝不能混淆或篡改赛前锁定预测。',
    '界面上方已同步展示可视化战术卡片，请直接输出精炼、有洞见的深度战术解读与风险提示（控制在 4~6 条要点以内）。',
    `【本地工具检索实盘数据】：\n${localRes.groundedContextJson}`,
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
          generationConfig: { temperature: 0.35, maxOutputTokens: 800 },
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
          visualWidget: localRes.visualWidget,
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
          max_tokens: 800,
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
          visualWidget: localRes.visualWidget,
          actions: localRes.actions,
        };
      }
    }
  } catch (err) {
    return {
      content: `${localRes.markdown}\n\n*（外部大模型接口未连通：${
        err instanceof Error ? err.message : '网络受限'
      }，已自动采用本地七维引擎结果）*`,
      mode: 'local_tools',
      toolTraces: localRes.toolTraces,
      visualWidget: localRes.visualWidget,
      actions: localRes.actions,
    };
  }

  return {
    content: localRes.markdown,
    mode: 'local_tools',
    toolTraces: localRes.toolTraces,
    visualWidget: localRes.visualWidget,
    actions: localRes.actions,
  };
}
