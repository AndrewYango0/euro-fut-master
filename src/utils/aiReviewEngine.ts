import {
  AiErrorCauseItem,
  AiReviewLedgerDataset,
  ClubSummary,
  CustomExperienceRule,
  DailyReviewSummary,
  DiscrepancyLevel,
  MatchItem,
  MatchReviewRecord,
  PrimaryPickVerdict,
  SimOutcomeCode,
  UserMatchReviewNote,
} from '../types/football';

export const ERROR_CAUSE_META: Record<
  string,
  { label: string; category: string; ruleTemplate: string }
> = {
  red_card_disruption: {
    label: '红牌突发减员改写战局',
    category: '突发事件',
    ruleTemplate: '涉事球队纪律吃牌风险偏高时，降低单选稳胆权重并提示红牌波动风险。',
  },
  finishing_wastefulness: {
    label: '场面占优但终结转化率失常',
    category: '临场效率',
    ruleTemplate: '对高频「高射门低进球/得势不得分」球队收紧单选门槛，防破密防哑火闷平。',
  },
  clinical_counter_setpiece: {
    label: '防线抗反击脆弱或点球/乌龙突发',
    category: '防守容错',
    ruleTemplate: '强队防线容错率不足或易送点/被打穿反击时，下调零封预期并适度补防冷门。',
  },
  draw_underestimation: {
    label: '低估平局粘性（脆弱区单博胜负失手）',
    category: '概率校准',
    ruleTemplate: '当首选胜率处于 46%~54% 脆弱区间或联赛平局率偏高时，自动切换双选(3/1或1/0)防平。',
  },
  away_strength_underestimated: {
    label: '高估主场加成而低估强队客战统治力',
    category: '主客偏差',
    ruleTemplate: '当客队阵容纸面均评显著领先主队(>1.5点)时，削减静态主场泡沫，优先倾向客不败/客胜。',
  },
  paper_ovr_overreliance: {
    label: '过度依赖FIFA纸面总评（忽视状态滑坡）',
    category: '战力评估',
    ruleTemplate: '引入球队赛季真实抢分效率残差，对持续跑输纸面OVR的「纸面豪门」下调胜率与稳胆评级。',
  },
  dark_horse_underestimation: {
    label: '低估黑马球队真实抢分与对抗韧性',
    category: '战力评估',
    ruleTemplate: '对赛季实际得分效率持续跑赢纸面底盘的黑马球队给予正向战力补偿。',
  },
  venue_split_divergence: {
    label: '忽视主客场龙虫剧烈反差',
    category: '主客偏差',
    ruleTemplate: '结合主队主场不败率与客队客场胜率反差，修正跨主客场的盲目追捧。',
  },
  injury_conflict_impact: {
    label: '主力伤停折损或更衣室风波减成不足',
    category: '伤停内耗',
    ruleTemplate: '按实际健康可出战首发11人均评重算战力，并对更衣室矛盾/帅位危机球队施加稳定性折损。',
  },
  schedule_fatigue_lookahead: {
    label: '密集赛程体能透支或下场恶战留力',
    category: '赛程体能',
    ruleTemplate: '休整≤3天或距离下一场关键战≤3天时，叠加下半场体能与轮换留力折损因子。',
  },
  goal_tempo_mismatch: {
    label: '大小球与联赛/球队真实进球节奏偏差',
    category: '进球节奏',
    ruleTemplate: '按分联赛真实场均进球倍率与双方近期得失球节奏动态校准泊松总预期进球(xG)。',
  },
  market_odds_trap: {
    label: '逆市场指数冷热陷阱（伪价值博弈）',
    category: '指数背离',
    ruleTemplate: '当模型胜率大幅高于市场隐含概率但临场欧指持续抬升时，引入市场先验锚定，抑制伪价值推荐。',
  },
  tactical_lowblock_counter: {
    label: '阵型体系相克（传控攻坚受阻于低位铁桶防反）',
    category: '战术克制',
    ruleTemplate: '传控强队面对5后卫/3中卫低位防反铁桶阵时，收敛总进球预期并抬高单选与稳胆防平门槛。',
  },
};

const RESULT_LABELS: Record<SimOutcomeCode, string> = {
  '3': '主胜',
  '1': '平局',
  '0': '客胜',
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function isPickCodeHit(pickCode: string, resultCode: SimOutcomeCode): boolean {
  return (pickCode || '').split('/').includes(resultCode);
}

/**
 * Real-time browser-side AI vs Actual Match Comparison & Root-Cause Attribution.
 * Invoked automatically when live ESPN polling transitions a match to `'post'` before the next
 * scheduled Python pipeline snapshot update, ensuring zero-delay matchday verification & persistence!
 */
export function buildLiveMatchReviewRecord(
  match: MatchItem,
  clubMap: Map<string, ClubSummary>
): MatchReviewRecord | null {
  if (match.status !== 'post' || match.homeScore === null || match.awayScore === null) {
    return null;
  }

  const hs = match.homeScore;
  const as = match.awayScore;
  const htH = match.htHomeScore ?? 0;
  const htA = match.htAwayScore ?? 0;
  const rc: SimOutcomeCode =
    match.settlement?.resultCode ?? (hs > as ? '3' : hs === as ? '1' : '0');
  const actualLabel = RESULT_LABELS[rc];
  const scoreText = `${hs}-${as}`;
  const totalGoals = hs + as;
  const actualOver25 = totalGoals >= 3;
  const actualBtts = hs >= 1 && as >= 1;

  const pred = match.prediction;
  const pickCode = pred.pickCode || '3/1';
  const pickLabel = pred.pickLabel || pickCode;
  const hitPrimary = isPickCodeHit(pickCode, rc);
  const basePickCode = pred.baselinePickCode || pickCode;
  const baseHitPrimary = isPickCodeHit(basePickCode, rc);

  const primaryVerdict: PrimaryPickVerdict = hitPrimary
    ? pickCode.includes('/')
      ? 'hedged_hit'
      : 'hit'
    : pred.isBanker
    ? 'banker_upset'
    : 'miss';

  const assignedProb =
    rc === '3' ? pred.homeWinProb : rc === '1' ? pred.drawProb : pred.awayWinProb;
  const y3 = rc === '3' ? 1 : 0;
  const y1 = rc === '1' ? 1 : 0;
  const y0 = rc === '0' ? 1 : 0;
  const brier = Number(
    (
      Math.pow(pred.homeWinProb / 100 - y3, 2) +
      Math.pow(pred.drawProb / 100 - y1, 2) +
      Math.pow(pred.awayWinProb / 100 - y0, 2)
    ).toFixed(4)
  );

  const totXg = Number((pred.homeXg + pred.awayXg).toFixed(2));
  const xgDiff = Number((totalGoals - totXg).toFixed(2));
  const ouHit = (pred.over25Prob >= 50) === actualOver25;
  const bttsHit = (pred.bttsProb >= 50) === actualBtts;

  const ahLine = match.odds.asian.closeLine;
  const ahRes =
    match.settlement?.asianResult ??
    (hs - as + ahLine >= 0.2 ? 'win' : hs - as + ahLine <= -0.2 ? 'loss' : 'push');
  const ouRes =
    match.settlement?.ouResult ??
    (totalGoals - match.odds.overUnder.line >= 0.2
      ? 'over'
      : totalGoals - match.odds.overUnder.line <= -0.2
      ? 'under'
      : 'push');
  const predAhSide = pred.homeXg - pred.awayXg + ahLine >= 0 ? 'home' : 'away';
  const ahHit =
    ahRes === 'push'
      ? null
      : (predAhSide === 'home' && ahRes === 'win') || (predAhSide === 'away' && ahRes === 'loss');

  const exactIdx = (pred.topScores || []).findIndex((s) => s.score === scoreText);
  const exactScoreRank = exactIdx >= 0 ? exactIdx + 1 : null;

  const valueVerdict: 'value_hit' | 'value_trap' | 'none' = pred.valuePick
    ? pred.valuePick === rc
      ? 'value_hit'
      : 'value_trap'
    : 'none';

  let scorePts = 0;
  if (hitPrimary) scorePts += pickCode.includes('/') ? 38 : 46;
  scorePts += clamp(assignedProb * 0.42, 0, 24);
  if (ouHit) scorePts += 12;
  if (bttsHit) scorePts += 6;
  if (exactScoreRank === 1) scorePts += 14;
  else if (exactScoreRank && exactScoreRank <= 3) scorePts += 10;
  else if (exactScoreRank) scorePts += 6;
  scorePts -= Math.min(14, Math.abs(xgDiff) * 3.5);
  const alignmentScore = Math.round(clamp(scorePts, 4, 99));

  let discrepancyLevel: DiscrepancyLevel = 'exact';
  if (!hitPrimary) {
    discrepancyLevel = pred.isBanker || assignedProb < 22 ? 'upset' : 'major';
  } else if ((!ouHit && Math.abs(xgDiff) >= 1.65) || valueVerdict === 'value_trap') {
    discrepancyLevel = 'minor';
  }

  const shots: [number, number] = match.stats?.shots ?? [10, 10];
  const sot: [number, number] = match.stats?.shotsOnTarget ?? [3, 3];
  const poss: [number, number] = match.stats?.possession ?? [50, 50];

  const favSide: 'home' | 'away' =
    pickCode.includes('3') && !pickCode.includes('0')
      ? 'home'
      : pickCode.includes('0') && !pickCode.includes('3')
      ? 'away'
      : pred.homeWinProb >= pred.awayWinProb
      ? 'home'
      : 'away';
  const favName = favSide === 'home' ? match.homeNameZh : match.awayNameZh;
  const oppName = favSide === 'home' ? match.awayNameZh : match.homeNameZh;
  const favGoals = favSide === 'home' ? hs : as;
  const oppGoals = favSide === 'home' ? as : hs;
  const favRc = favSide === 'home' ? match.homeRedCards : match.awayRedCards;
  const oppRc = favSide === 'home' ? match.awayRedCards : match.homeRedCards;
  const favShots = favSide === 'home' ? shots[0] : shots[1];
  const oppShots = favSide === 'home' ? shots[1] : shots[0];
  const favSot = favSide === 'home' ? sot[0] : sot[1];
  const oppSot = favSide === 'home' ? sot[1] : sot[0];
  const favPoss = favSide === 'home' ? poss[0] : poss[1];

  const hClub = clubMap.get(match.homeClubId);
  const aClub = clubMap.get(match.awayClubId);
  const hOvr = hClub?.avgSquadOvr ?? 78;
  const aOvr = aClub?.avgSquadOvr ?? 78;

  const causes: AiErrorCauseItem[] = [];
  const pushCause = (code: string, evidence: string, weight: number) => {
    const meta = ERROR_CAUSE_META[code];
    if (!meta) return;
    causes.push({
      code,
      label: meta.label,
      category: meta.category,
      evidence,
      weight,
    });
  };

  if (!hitPrimary) {
    if (favRc > 0) {
      const rcEv = match.events.find((e) => e.type === 'red' && e.side === favSide);
      pushCause(
        'red_card_disruption',
        `AI看好方${favName}遭遇红牌减员（${
          rcEv ? `${rcEv.minute} ${rcEv.playerName}染红` : `吃到${favRc}张红牌`
        }），人数劣势直接扭转比赛战局。`,
        0.95
      );
    }
    if ((favShots >= oppShots + 5 || (favPoss >= 58 && favShots >= 14)) && favGoals <= 1) {
      pushCause(
        'finishing_wastefulness',
        `${favName}控球 ${favPoss.toFixed(0)}%、射门 ${favShots}:${oppShots}（射正 ${favSot}:${oppSot}）场面占优，但仅入 ${favGoals} 球，门前把握机会效率失常。`,
        0.88
      );
    }
    if (favPoss >= 56 && favGoals <= 1 && oppShots <= 10 && favRc === 0) {
      pushCause(
        'tactical_lowblock_counter',
        `${favName}控球率达 ${favPoss.toFixed(0)}% 主导场面，但遭遇${oppName}紧凑低位防反铁桶限制（对手仅 ${oppShots} 次射门即拿分），阵地破密防受阻。`,
        0.75
      );
    }
    const oppPen = match.events.find((e) => e.type === 'penalty' && e.side !== favSide);
    const oppOg = match.events.find((e) => e.type === 'own_goal' && e.side !== favSide);
    const oppXg = favSide === 'home' ? pred.awayXg : pred.homeXg;
    const htFav = favSide === 'home' ? htH : htA;
    const htOpp = favSide === 'home' ? htA : htH;
    if (
      (oppShots <= 8 && oppGoals >= 2) ||
      oppPen ||
      oppOg ||
      (oppGoals >= 3 && oppGoals - oppXg >= 1.6) ||
      (htFav > htOpp && favGoals < oppGoals)
    ) {
      const bits: string[] = [];
      if (htFav > htOpp && favGoals < oppGoals) {
        bits.push(`半场 ${htH}:${htA} 领先形势下下半场防线崩盘遭逆转`);
      }
      if (oppShots <= 8 && oppGoals >= 2) {
        bits.push(`${oppName}仅 ${oppShots} 次射门高效攻入 ${oppGoals} 球`);
      }
      if (oppPen) bits.push(`${oppPen.minute}送出点球`);
      if (oppOg) bits.push(`${oppOg.minute}乌龙失误`);
      pushCause(
        'clinical_counter_setpiece',
        `${favName}防线容错失守：${bits.join('，') || `被攻入 ${oppGoals} 球超出预期`}。`,
        0.85
      );
    }
    if (rc === '1' && (pickCode === '3' || pickCode === '0')) {
      pushCause(
        'draw_underestimation',
        `AI单博【${pickLabel}】(置信 ${pred.confidence}% / 平局概率 ${pred.drawProb}%)，低估均势胶着局的平局粘性。`,
        0.86
      );
    }
    if (rc === '0' && (pickCode === '3' || pickCode === '3/1') && aOvr >= hOvr + 1.2) {
      pushCause(
        'away_strength_underestimated',
        `客队${match.awayNameZh}阵容均评(${aOvr})领先主队(${hOvr})，静态主场加成高估导致误判。`,
        0.84
      );
    }
    const favOvr = favSide === 'home' ? hOvr : aOvr;
    const oppOvr = favSide === 'home' ? aOvr : hOvr;
    if (favOvr - oppOvr >= 2.2 && favRc === 0) {
      pushCause(
        'paper_ovr_overreliance',
        `${favName}纸面均评领先 +${(favOvr - oppOvr).toFixed(1)} 点，模型高估纸面底盘而忽视临场状态低迷。`,
        0.78
      );
    }
    const favRest =
      favSide === 'home' ? match.scheduleContext.homeRestDays : match.scheduleContext.awayRestDays;
    const favNext =
      favSide === 'home'
        ? match.scheduleContext.homeNextGapDays
        : match.scheduleContext.awayNextGapDays;
    if ((favRest !== null && favRest <= 3) || (favNext !== null && favNext <= 4)) {
      pushCause(
        'schedule_fatigue_lookahead',
        `${favName}${favRest && favRest <= 3 ? `仅休整 ${favRest} 天` : `下战仅隔 ${favNext} 天分心留力`}，密集赛程拖累临场表现。`,
        0.76
      );
    }
    const favClub = favSide === 'home' ? hClub : aClub;
    const missCnt =
      (favClub?.weeklyIntel?.injuredCount ?? 0) + (favClub?.weeklyIntel?.suspendedCount ?? 0);
    if (
      missCnt >= 4 ||
      favClub?.weeklyIntel?.conflictSeverity === 'conflict' ||
      favClub?.weeklyIntel?.conflictSeverity === 'tension'
    ) {
      pushCause(
        'injury_conflict_impact',
        `${favName}存在阵容伤停(${missCnt}人)或更衣室风波干扰，实战战力低于纸面配置。`,
        0.73
      );
    }
  }

  if (valueVerdict === 'value_trap') {
    pushCause(
      'market_odds_trap',
      `模型判断【${pred.valueLabel}】具 +${pred.valueEdgePct}% 价值优势，实际打出【${actualLabel}】，属逆市场冷热伪价值陷阱。`,
      0.68
    );
  }

  if (!ouHit && Math.abs(xgDiff) >= 1.35) {
    pushCause(
      'goal_tempo_mismatch',
      actualOver25
        ? `模型预期总进球 ${totXg} 球倾向小球，实际打出 ${scoreText} 共 ${totalGoals} 球开放大球。`
        : `模型预期总进球 ${totXg} 球倾向大球，实际射正 ${sot[0]}:${sot[1]} 打出 ${scoreText} 闷战小球。`,
      0.66
    );
  }

  if (causes.length === 0 && discrepancyLevel !== 'exact') {
    pushCause(
      rc === '1' ? 'draw_underestimation' : 'clinical_counter_setpiece',
      `双方预期进球(${pred.homeXg}:${pred.awayXg})与射门(${shots[0]}:${shots[1]})高度接近，关键机会把握决定胜负走向。`,
      0.55
    );
  }

  causes.sort((a, b) => b.weight - a.weight);
  const topCauses = causes.slice(0, 3);

  let rootCauseSummary = '';
  let extractedLesson = '';
  if (discrepancyLevel === 'exact') {
    rootCauseSummary = `AI 赛前推荐【${pickLabel}】(置信 ${pred.confidence}%) 与当天实况 ${scoreText}（${actualLabel}）完全吻合${
      exactScoreRank ? `，命中 Top${exactScoreRank} 波胆` : ''
    }。`;
    extractedLesson = `正向验证：${match.homeNameZh} vs ${match.awayNameZh} 战力与进球预期校准准确，维持特征权重。`;
  } else if (discrepancyLevel === 'minor') {
    rootCauseSummary = `AI 胜平负主推【${pickLabel}】命中实况 ${scoreText}（${actualLabel}），但局部维度有出入：${topCauses
      .map((c, i) => `(${i + 1}) ${c.evidence}`)
      .join('；')}`;
    extractedLesson = `局部修正经验：${
      ERROR_CAUSE_META[topCauses[0]?.code]?.ruleTemplate || '动态微调进球节奏系数。'
    }`;
  } else {
    rootCauseSummary = `${
      pred.isBanker ? '【稳胆翻车预警】' : ''
    }AI 赛前推荐【${pickLabel}】(置信 ${pred.confidence}%，预期 ${pred.homeXg}:${
      pred.awayXg
    })，实际完场 ${scoreText}（${actualLabel}，半场 ${htH}:${htA}）。错因总结：${topCauses
      .map((c, i) => `(${i + 1}) ${c.evidence}`)
      .join('；')}`;
    extractedLesson = `后续纠偏经验 (${match.leagueName} / ${favName})：${topCauses
      .slice(0, 2)
      .map((c) => ERROR_CAUSE_META[c.code]?.ruleTemplate || '')
      .join(' ')}`;
  }

  return {
    matchId: match.id,
    issueCode: match.issueCode,
    dateBj: match.dateBj,
    timeBj: match.timeBj,
    leagueId: match.leagueId,
    leagueName: match.leagueName,
    roundLabel: match.roundLabel,
    homeClubId: match.homeClubId,
    homeNameZh: match.homeNameZh,
    awayClubId: match.awayClubId,
    awayNameZh: match.awayNameZh,
    snapshotSource: 'live_auto',
    actual: {
      homeScore: hs,
      awayScore: as,
      htHomeScore: htH,
      htAwayScore: htA,
      scoreText,
      resultCode: rc,
      resultLabel: actualLabel,
      totalGoals,
      over25: actualOver25,
      btts: actualBtts,
      asianResult: ahRes,
      ouResult: ouRes,
      homeRedCards: match.homeRedCards,
      awayRedCards: match.awayRedCards,
      shots,
      shotsOnTarget: sot,
      possession: poss,
    },
    predicted: {
      pickCode,
      pickLabel,
      confidence: pred.confidence,
      isBanker: pred.isBanker,
      homeXg: pred.homeXg,
      awayXg: pred.awayXg,
      totalXg: totXg,
      homeWinProb: pred.homeWinProb,
      drawProb: pred.drawProb,
      awayWinProb: pred.awayWinProb,
      over25Prob: pred.over25Prob,
      bttsProb: pred.bttsProb,
      asianLine: ahLine,
      asianLineZh: match.odds.asian.closeLineZh,
      valuePick: pred.valuePick,
      valueLabel: pred.valueLabel,
      valueEdgePct: pred.valueEdgePct,
      topScore: pred.topScores[0]?.score || '1-1',
      baselinePickCode: pred.baselinePickCode || pickCode,
      baselinePickLabel: pred.baselinePickLabel || pickLabel,
      ...(pred.correctionReason ? { correctionReason: pred.correctionReason } : {}),
      predictedAt:
        pred.predictedAt && Date.parse(pred.predictedAt) < Date.parse(match.kickoffUtc)
          ? pred.predictedAt
          : undefined,
    },
    comparison: {
      primaryHit: hitPrimary,
      baselinePrimaryHit: baseHitPrimary,
      fixedBaselineError: !baseHitPrimary && hitPrimary,
      primaryVerdict,
      assignedProbPct: Number(assignedProb.toFixed(1)),
      brierScore: brier,
      baselineBrierScore: brier,
      xgDiff,
      ouHit,
      bttsHit,
      ahHit,
      exactScoreRank,
      valueVerdict,
      alignmentScore,
      discrepancyLevel,
    },
    errorCauses: topCauses,
    rootCauseSummary,
    extractedLesson,
  };
}

/**
 * Merges static pipeline `ai_review_ledger.json` with any real-time browser-captured
 * live completed match comparisons (`savedLiveReviews`), recomputing affected daily summaries.
 */
export function mergeLedgerWithLiveReviews(
  staticLedger: AiReviewLedgerDataset | null,
  savedLiveReviews: Record<string, MatchReviewRecord>
): AiReviewLedgerDataset | null {
  if (!staticLedger) return null;
  const liveList = Object.values(savedLiveReviews);
  if (liveList.length === 0) return staticLedger;

  const existingIds = new Set(staticLedger.reviews.map((r) => r.matchId));
  const newOnes = liveList.filter((r) => !existingIds.has(r.matchId));
  if (newOnes.length === 0) return staticLedger;

  const allReviews = [...newOnes, ...staticLedger.reviews].sort((a, b) =>
    `${b.dateBj}_${b.timeBj}_${b.matchId}`.localeCompare(`${a.dateBj}_${a.timeBj}_${a.matchId}`)
  );

  // Rebuild daily summaries for dates touched by live reviews
  const touchedDates = new Set(newOnes.map((r) => r.dateBj));
  const keptDaily = staticLedger.dailySummaries.filter((d) => !touchedDates.has(d.dateBj));
  const rebuiltDaily: DailyReviewSummary[] = [];

  for (const d of touchedDates) {
    const dayRevs = allReviews.filter((r) => r.dateBj === d);
    const dn = dayRevs.length;
    if (dn === 0) continue;
    const hits = dayRevs.filter((r) => r.comparison.primaryHit).length;
    const baseHits = dayRevs.filter((r) => r.comparison.baselinePrimaryHit).length;
    const ouHits = dayRevs.filter((r) => r.comparison.ouHit).length;
    const top6 = dayRevs.filter((r) => r.comparison.exactScoreRank !== null).length;
    const exactCount = dayRevs.filter((r) => r.comparison.discrepancyLevel === 'exact').length;
    const minorCount = dayRevs.filter((r) => r.comparison.discrepancyLevel === 'minor').length;
    const majorCount = dayRevs.filter((r) => r.comparison.discrepancyLevel === 'major').length;
    const upsetCount = dayRevs.filter((r) => r.comparison.discrepancyLevel === 'upset').length;

    const causeMap = new Map<string, { code: string; label: string; count: number }>();
    for (const r of dayRevs) {
      if (r.comparison.discrepancyLevel !== 'exact') {
        for (const c of r.errorCauses) {
          const cur = causeMap.get(c.code) || { code: c.code, label: c.label, count: 0 };
          cur.count += 1;
          causeMap.set(c.code, cur);
        }
      }
    }
    const topErrorCauses = Array.from(causeMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);

    const dayTakeaway =
      hits === dn
        ? `当日实时完场 ${dn} 场 AI 主推全部命中（100%）。`
        : `当日实时完场 ${dn} 场，命中 ${hits} 场（错误率 ${(
            ((dn - hits) / dn) *
            100
          ).toFixed(1)}%），主要出入原因：【${
            topErrorCauses[0]?.label || '临场波动'
          }】。`;

    const dFrozen = dayRevs.filter((r) => r.snapshotSource !== 'walk_forward').length;
    rebuiltDaily.push({
      dateBj: d,
      totalMatches: dn,
      frozenCount: dFrozen,
      walkForwardCount: dn - dFrozen,
      hitCount: hits,
      missCount: dn - hits,
      errorRatePct: Number((((dn - hits) / dn) * 100).toFixed(1)),
      baselineErrorRatePct: Number((((dn - baseHits) / dn) * 100).toFixed(1)),
      ouHitRatePct: Number(((ouHits / dn) * 100).toFixed(1)),
      exactScoreTop6Pct: Number(((top6 / dn) * 100).toFixed(1)),
      exactCount,
      minorCount,
      majorCount,
      upsetCount,
      topErrorCauses,
      dayTakeaway,
    });
  }

  const mergedDaily = [...rebuiltDaily, ...keptDaily].sort((a, b) =>
    b.dateBj.localeCompare(a.dateBj)
  );

  return {
    ...staticLedger,
    totalReviewed: allReviews.length,
    matchdaysReviewed: mergedDaily.length,
    dailySummaries: mergedDaily,
    reviews: allReviews,
  };
}

/**
 * Finds matching active custom experience rules (user-curated lessons) applicable to a given match.
 */
export function getMatchingCustomExperienceRules(
  match: MatchItem,
  customRules: CustomExperienceRule[]
): CustomExperienceRule[] {
  return customRules.filter((r) => {
    if (!r.enabled) return false;
    if (r.scopeType === 'global') return true;
    if (r.scopeType === 'league') return r.scopeId === match.leagueId;
    if (r.scopeType === 'club') {
      return r.scopeId === match.homeClubId || r.scopeId === match.awayClubId;
    }
    return false;
  });
}

/**
 * Downloads the complete AI Comparison & Experience Knowledge Base (including user notes & custom rules)
 * as a structured JSON archive file.
 */
export function downloadAiReviewArchive(
  ledger: AiReviewLedgerDataset,
  userNotes: Record<string, UserMatchReviewNote>,
  customRules: CustomExperienceRule[],
  filterDate?: string
): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}`;
  const isSingleDay = Boolean(filterDate && filterDate !== 'all');
  const filename = isSingleDay
    ? `ai-match-review-${filterDate}.json`
    : `ai-review-experience-archive-${stamp}.json`;

  const scopedReviews = isSingleDay
    ? ledger.reviews.filter((r) => r.dateBj === filterDate)
    : ledger.reviews;
  const scopedDaily = isSingleDay
    ? ledger.dailySummaries.filter((d) => d.dateBj === filterDate)
    : ledger.dailySummaries;

  const payload = {
    exportedAt: now.toISOString(),
    scope: isSingleDay ? `单日比对归档 (${filterDate})` : '全赛季AI比对与经验进化总账本',
    walkForwardValidation: ledger.walkForwardValidation,
    errorTaxonomy: ledger.errorTaxonomy,
    experienceStore: ledger.experienceStore,
    customUserExperienceRules: customRules,
    userReviewNotes: userNotes,
    dailySummaries: scopedDaily,
    reviews: scopedReviews,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
