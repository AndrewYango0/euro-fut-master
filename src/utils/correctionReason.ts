import type { MatchItem, MatchPrediction, SystemLogEntry } from '../types/football';

const PICK_LABEL_BY_CODE: Record<string, string> = {
  '3': '主胜',
  '1': '平局',
  '0': '客胜',
  '3/1': '主不败',
  '1/0': '客不败',
};

function parseProbSummary(probSummary?: string): [number, number, number] | null {
  if (!probSummary) return null;
  const m = probSummary.match(/主\s*([0-9.]+)%?\s*\/\s*平\s*([0-9.]+)%?\s*\/\s*客\s*([0-9.]+)%?/);
  if (!m) return null;
  const h = Number.parseFloat(m[1]);
  const d = Number.parseFloat(m[2]);
  const a = Number.parseFloat(m[3]);
  if (!Number.isFinite(h) || !Number.isFinite(d) || !Number.isFinite(a)) return null;
  return [h, d, a];
}

function parseTeamNames(matchLabel?: string, match?: MatchItem | null): { home: string; away: string } {
  if (match) {
    return { home: match.homeNameZh, away: match.awayNameZh };
  }
  if (matchLabel) {
    const parts = matchLabel.split(/\s+vs\s+/i);
    if (parts.length === 2) {
      return { home: parts[0].trim(), away: parts[1].trim() };
    }
  }
  return { home: '主队', away: '客队' };
}

function extractThresholdPct(applied: string[]): number | null {
  for (const line of applied) {
    const m = line.match(/(?:安全阈值|安全线)\s*[（(]?\s*([0-9.]+)%/);
    if (m) {
      const val = Number.parseFloat(m[1]);
      if (Number.isFinite(val)) return val;
    }
  }
  return null;
}

function isLegacyJargonSummary(text: string): boolean {
  if (!text) return true;
  return (
    text.includes('命中规则：') ||
    text.includes('综合主客战力残差校准') ||
    text.includes('吸取历史脆弱单选冷平教训') ||
    text.includes('动态抑制纸面评分过拟合') ||
    text.startsWith('由基线【')
  );
}

function dedupeStrings(items: string[], limit = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const s = raw.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

interface ParsedClues {
  homeInjuries: string | null;
  awayInjuries: string | null;
  homeConflict: string | null;
  awayConflict: string | null;
  homeSchedule: string[];
  awaySchedule: string[];
  awayGiant: string | null;
  marketDiv: string | null;
  oddsMove: string | null;
  homeLineup: string | null;
  awayLineup: string | null;
  homeWasteful: boolean;
  awayWasteful: boolean;
  drawRisk: boolean;
  homeFade: boolean;
  awayFade: boolean;
  homeSteam: boolean;
  awaySteam: boolean;
}

function extractClues(
  applied: string[],
  riskTags: string[],
  homeName: string,
  awayName: string,
  match?: MatchItem | null
): ParsedClues {
  const clues: ParsedClues = {
    homeInjuries: null,
    awayInjuries: null,
    homeConflict: null,
    awayConflict: null,
    homeSchedule: [],
    awaySchedule: [],
    awayGiant: null,
    marketDiv: null,
    oddsMove: null,
    homeLineup: null,
    awayLineup: null,
    homeWasteful: false,
    awayWasteful: false,
    drawRisk: false,
    homeFade: false,
    awayFade: false,
    homeSteam: false,
    awaySteam: false,
  };

  for (const raw of applied) {
    const line = raw.trim();
    if (!line) continue;

    if (line.includes('实时伤停/更衣室折算：')) {
      const content = line.split('实时伤停/更衣室折算：')[1]?.trim() || '';
      const isHome = content.startsWith(homeName);
      const isAway = content.startsWith(awayName);
      if (content.includes('更衣室矛盾') || content.includes('舆论压力')) {
        const clean = content
          .replace(/更衣室矛盾风波减成/, '正受更衣室矛盾风波困扰')
          .replace(/内部舆论压力减成/, '近期队内舆论压力偏大');
        if (isHome) clues.homeConflict = `主队${clean}`;
        else if (isAway) clues.awayConflict = `客队${clean}`;
      } else if (content.includes('伤停缺阵')) {
        if (isHome) clues.homeInjuries = `主队${content}`;
        else if (isAway) clues.awayInjuries = `客队${content}`;
      }
      continue;
    }

    if (line.includes('跨赛事体能折损：')) {
      const content = line.split('跨赛事体能折损：')[1]?.trim() || '';
      const clean = content
        .replace(/，下调主场体能强度/, '，连续作战体能消耗偏大')
        .replace(/，下调客战体能强度/, '，连续作战体能消耗偏大');
      if (content.includes(homeName)) clues.homeSchedule.push(`主队${clean}`);
      else if (content.includes(awayName)) clues.awaySchedule.push(`客队${clean}`);
      continue;
    }

    if (line.includes('跨赛事留力预警：')) {
      const content = line.split('跨赛事留力预警：')[1]?.trim() || '';
      const clean = content.replace(/，谨防周末轮换/, '，周末联赛存在轮换留力隐患');
      if (content.includes(homeName)) clues.homeSchedule.push(`主队${clean}`);
      else if (content.includes(awayName)) clues.awaySchedule.push(`客队${clean}`);
      continue;
    }

    if (line.includes('官方首发校准：')) {
      const content = line.split('官方首发校准：')[1]?.trim() || '';
      if (content.includes(homeName)) clues.homeLineup = `主队官方首发出现轮换（${content}）`;
      else if (content.includes(awayName)) clues.awayLineup = `客队官方首发出现轮换（${content}）`;
      continue;
    }

    if (line.includes('强队客战去主场泡沫') || line.includes('客队纸面实力显著领先')) {
      const m = line.match(/\(([0-9.]+)\s*vs\s*([0-9.]+)\)/);
      clues.awayGiant = m
        ? `客队${awayName}纸面阵容均评明显高出主队（${m[1]} vs ${m[2]}），按历史经验削减了弱队偏高的主场加成`
        : `客队${awayName}纸面实力明显高于主队，按历史经验削减了偏高的主场加成`;
      continue;
    }

    if (line.includes('市场共识强校准') || line.includes('真实盘口共识校准')) {
      const m = line.match(/偏差达([0-9.]+)%|分歧达([0-9.]+)%/);
      const div = m?.[1] || m?.[2];
      clues.marketDiv = div
        ? `模型初判与真实国际体育盘口存在 ${div}% 的较大分歧，校准时已按市场共识大幅拉回`
        : '模型初判与真实国际体育盘口存在明显分歧，校准时已向市场共识靠拢';
      continue;
    }

    if (line.includes('临场变盘信号：')) {
      const content = line.split('临场变盘信号：')[1]?.trim() || '';
      clues.oddsMove = `临场盘口出现资金异动（${content}）`;
      if (content.includes('主胜逆势升赔退热')) clues.homeFade = true;
      if (content.includes('客胜逆势升赔退热')) clues.awayFade = true;
      if (content.includes('主胜临场受捧')) clues.homeSteam = true;
      if (content.includes('客胜临场受捧')) clues.awaySteam = true;
      continue;
    }
  }

  for (const tag of riskTags) {
    if (tag.includes(`${homeName}防得势不得分`)) clues.homeWasteful = true;
    if (tag.includes(`${awayName}防得势不得分`)) clues.awayWasteful = true;
    if (tag.includes('平局分流预警')) clues.drawRisk = true;
    if (tag.includes('主胜临场升赔退热')) clues.homeFade = true;
    if (tag.includes('客胜临场升赔退热')) clues.awayFade = true;
    if (tag.includes('主胜临场受捧')) clues.homeSteam = true;
    if (tag.includes('客胜临场受捧')) clues.awaySteam = true;
  }

  // Enrich from live MatchItem sportsbook odds if available
  if (match && match.odds?.source === 'espn_sportsbook') {
    const [impH, impD, impA] = match.odds.euro.impliedProb;
    const ms = match.odds.marketSignals;
    if (ms?.fadeSide === 'home') clues.homeFade = true;
    if (ms?.fadeSide === 'away') clues.awayFade = true;
    if (ms?.steamSide === 'home') clues.homeSteam = true;
    if (ms?.steamSide === 'away') clues.awaySteam = true;
    if (!clues.oddsMove && ms && (ms.movementLevel === 'sharp' || ms.movementLevel === 'moderate') && ms.summaryZh) {
      clues.oddsMove = `临场盘口出现资金异动（${ms.summaryZh}）`;
    }
    if (!clues.marketDiv && Math.abs(impH - impA) >= 8) {
      if (impH > impA + 8) {
        clues.marketDiv = `国际体育盘口明显更看好主队${homeName}（市场主胜隐含概率 ${impH.toFixed(1)}%，高于客胜 ${impA.toFixed(1)}%）`;
      } else if (impA > impH + 8) {
        clues.marketDiv = `国际体育盘口明显更倾向客队${awayName}（市场客胜隐含概率 ${impA.toFixed(1)}%，高于主胜 ${impH.toFixed(1)}%）`;
      }
    } else if (clues.marketDiv) {
      // Upgrade generic divergence note with concrete sportsbook numbers
      if (impH > impA + 4) {
        clues.marketDiv = `国际体育盘口明显更偏向主队${homeName}（市场主胜隐含概率 ${impH.toFixed(1)}% / 平 ${impD.toFixed(1)}% / 客 ${impA.toFixed(1)}%），校准时已向市场共识靠拢`;
      } else if (impA > impH + 4) {
        clues.marketDiv = `国际体育盘口明显更偏向客队${awayName}（市场客胜隐含概率 ${impA.toFixed(1)}% / 平 ${impD.toFixed(1)}% / 主 ${impH.toFixed(1)}%），校准时已向市场共识靠拢`;
      } else {
        clues.marketDiv = `国际体育盘口显示双方差距比纸面更接近（市场概率 主 ${impH.toFixed(1)}% / 平 ${impD.toFixed(1)}% / 客 ${impA.toFixed(1)}%），校准时已向市场共识拉回`;
      }
    }
  }

  return clues;
}

function synthesizeReadableReason(params: {
  homeName: string;
  awayName: string;
  leagueName?: string;
  pickBefore: string;
  pickAfter: string;
  probs: [number, number, number] | null;
  baselineProbs?: [number, number, number] | null;
  applied: string[];
  riskTags: string[];
  match?: MatchItem | null;
}): string {
  const {
    homeName,
    awayName,
    leagueName,
    pickBefore,
    pickAfter,
    probs,
    baselineProbs,
    applied,
    riskTags,
    match,
  } = params;

  const clues = extractClues(applied, riskTags, homeName, awayName, match);
  const thresh = extractThresholdPct(applied);
  const hw = probs ? probs[0] : null;
  const dr = probs ? probs[1] : null;
  const aw = probs ? probs[2] : null;

  const isSingleToHedge =
    (pickBefore === '主胜' && pickAfter === '主不败') ||
    (pickBefore === '客胜' && pickAfter === '客不败');

  if (isSingleToHedge) {
    const isHomeFav = pickBefore === '主胜';
    const favName = isHomeFav ? homeName : awayName;
    const favProb = isHomeFav ? hw : aw;
    const baseFavProb = baselineProbs ? (isHomeFav ? baselineProbs[0] : baselineProbs[2]) : null;
    const favInj = isHomeFav ? clues.homeInjuries : clues.awayInjuries;
    const favConf = isHomeFav ? clues.homeConflict : clues.awayConflict;
    const favSched = isHomeFav ? clues.homeSchedule : clues.awaySchedule;
    const favLineup = isHomeFav ? clues.homeLineup : clues.awayLineup;
    const favWasteful = isHomeFav ? clues.homeWasteful : clues.awayWasteful;
    const favFade = isHomeFav ? clues.homeFade : clues.awayFade;

    const probClause =
      favProb !== null && dr !== null
        ? baseFavProb !== null && Math.abs(baseFavProb - favProb) >= 1.0
          ? `${pickBefore}概率由初判 ${baseFavProb.toFixed(1)}% 调整为 ${favProb.toFixed(1)}%（平局 ${dr.toFixed(1)}%）`
          : `校准后${pickBefore}概率为 ${favProb.toFixed(1)}%（平局 ${dr.toFixed(1)}%）`
        : '经经验库综合校准后';

    const threshClause =
      thresh !== null
        ? `未达到本场直接单选的安全线（${thresh.toFixed(1)}%）`
        : '仍处于容易爆冷踢平的临界区间';

    const opening = `模型最初按常规战力看好【${pickBefore}】，但${probClause}，${threshClause}，因此补防一手平局，由单博【${pickBefore}】加固为更稳妥的【${pickAfter}】。`;

    const reasons: string[] = [];
    if (favLineup) reasons.push(favLineup);
    if (favInj) reasons.push(favInj);
    if (favConf) reasons.push(favConf);
    if (favSched.length > 0) reasons.push(favSched[0]);
    if (favFade && clues.oddsMove) {
      reasons.push(`${clues.oddsMove}，市场对${favName}直接取胜趋于谨慎`);
    } else if (favFade) {
      reasons.push(`临场盘口出现${pickBefore}升赔退热信号，市场对直接赢球趋于谨慎`);
    }
    if (clues.marketDiv && (!match || match.odds.source !== 'espn_sportsbook' || (isHomeFav ? match.odds.euro.impliedProb[0] < (favProb ?? 100) + 2 : match.odds.euro.impliedProb[2] < (favProb ?? 100) + 2))) {
      reasons.push(clues.marketDiv);
    }

    const guardrails: string[] = [];
    if (favWasteful) guardrails.push(`${favName}历史上曾多次出现“场面占优却赢不下球”的得势不得分情况`);
    if (clues.drawRisk) {
      guardrails.push(`${leagueName || '本联赛'}及双方近期平局分流风险偏高`);
    }

    const cleanReasons = dedupeStrings(reasons, 3);
    if (cleanReasons.length > 0 && guardrails.length > 0) {
      return `${opening}具体原因：${cleanReasons.join('；')}。此外，由于${guardrails.join('、')}，经验库提高了本场单选门槛，加选平局容错率更高。`;
    }
    if (cleanReasons.length > 0) {
      return `${opening}主要原因：${cleanReasons.join('；')}。历史复盘显示这类局面直接单选很容易被逼平，转为【${pickAfter}】更为稳健。`;
    }
    if (guardrails.length > 0) {
      return `${opening}主要原因：${guardrails.join('，且')}，历史复盘表明这类胜率优势不够明显的场次强行单选最容易遇上冷平，因此改为【${pickAfter}】防平。`;
    }
    return `${opening}历史复盘表明，当热门方胜率处于临界区间时直接单博很容易被逼平；虽然${favName}依然占优，但补防平局改为【${pickAfter}】能显著降低失误率。`;
  }

  // Side flip (e.g., 客不败 <-> 主不败, 主胜 -> 客不败, etc.)
  const toHome = pickAfter.includes('主');
  const toAway = pickAfter.includes('客');
  const fromHome = pickBefore.includes('主');
  const fromAway = pickBefore.includes('客');

  if ((toHome && fromAway) || (toAway && fromHome)) {
    const newIsHome = toHome;
    const oldInj = newIsHome ? clues.awayInjuries : clues.homeInjuries;
    const oldConf = newIsHome ? clues.awayConflict : clues.homeConflict;
    const oldSched = newIsHome ? clues.awaySchedule : clues.homeSchedule;
    const oldLineup = newIsHome ? clues.awayLineup : clues.homeLineup;
    const newSteam = newIsHome ? clues.homeSteam : clues.awaySteam;
    const oldFade = newIsHome ? clues.awayFade : clues.homeFade;

    const proNew: string[] = [];
    if (oldLineup) proNew.push(oldLineup);
    if (oldInj) proNew.push(oldInj);
    if (oldConf) proNew.push(oldConf);
    if (oldSched.length > 0) proNew.push(oldSched[0]);
    if (clues.marketDiv) {
      const mktMatchesDir =
        !match ||
        match.odds.source !== 'espn_sportsbook' ||
        (newIsHome
          ? match.odds.euro.impliedProb[0] >= match.odds.euro.impliedProb[2] - 2
          : match.odds.euro.impliedProb[2] >= match.odds.euro.impliedProb[0] - 2);
      if (mktMatchesDir) proNew.push(clues.marketDiv);
    }
    if ((newSteam || oldFade) && clues.oddsMove) {
      proNew.push(clues.oddsMove);
    }
    if (!newIsHome && clues.awayGiant) {
      proNew.push(clues.awayGiant);
    }

    const cleanPro = dedupeStrings(proNew, 3);
    const isNearTieHome =
      newIsHome && pickAfter === '主不败' && hw !== null && aw !== null && aw >= hw && aw - hw <= 1.2;

    if (isNearTieHome && hw !== null && aw !== null) {
      const opening = `模型最初偏向【${pickBefore}】，但结合赛前情报与盘口校准后，双方胜率几乎拉平（主胜 ${hw.toFixed(1)}% vs 客胜 ${aw.toFixed(1)}%，差距已缩至 1% 以内），客队失去明确优势。`;
      if (cleanPro.length > 0) {
        return `${opening}主要原因：${cleanPro.join('；')}。在双方接近五五开的胶着局面下，坐镇主场的${homeName}守住不败更有保障，因此由【${pickBefore}】微调为【${pickAfter}】。`;
      }
      return `${opening}在双方接近五五开的胶着局面下，坐镇主场的${homeName}守住不败更有保障，因此由【${pickBefore}】微调为【${pickAfter}】。`;
    }

    const probTxt =
      hw !== null && aw !== null ? `（校准后主胜 ${hw.toFixed(1)}% / 客胜 ${aw.toFixed(1)}%）` : '';
    const opening = `模型最初偏向【${pickBefore}】，但结合最新赛前情报与经验库校准后，胜率天平发生反转${probTxt}，因此方向由【${pickBefore}】修正为【${pickAfter}】。`;
    if (cleanPro.length > 0) {
      return `${opening}核心原因：${cleanPro.join('；')}。`;
    }
    return `${opening}综合双方伤停、赛程体能、真实盘口与近期抢分效率修正后，${newIsHome ? homeName : awayName}的整体抢分面已反超对手。`;
  }

  // Upgrade double-chance to single or generic fallback
  const allClues = dedupeStrings(
    [
      clues.marketDiv || '',
      clues.oddsMove || '',
      clues.homeLineup || '',
      clues.awayLineup || '',
      clues.homeInjuries || '',
      clues.awayInjuries || '',
      ...clues.homeSchedule,
      ...clues.awaySchedule,
      clues.awayGiant || '',
    ],
    3
  );
  const probTail =
    hw !== null && dr !== null && aw !== null
      ? `（校准后主胜 ${hw.toFixed(1)}% / 平局 ${dr.toFixed(1)}% / 客胜 ${aw.toFixed(1)}%）`
      : '';
  if (allClues.length > 0) {
    return `结合最新赛前情报与经验库校准${probTail}，预测方向由初判【${pickBefore}】调整为【${pickAfter}】。主要依据：${allClues.join('；')}。`;
  }
  return `结合最新伤停、赛程与历史复盘经验校准${probTail}，预测方向由初判【${pickBefore}】修正为【${pickAfter}】。`;
}

/**
 * Returns a human-understandable Chinese paragraph explaining why a match's AI prediction
 * direction was modified by the experience base. Prefers the backend-generated `correctionReason`,
 * and seamlessly synthesizes one from structured rules/odds when reading older snapshots.
 */
export function resolveMatchCorrectionReason(
  match: MatchItem,
  predOverride?: MatchPrediction
): string | null {
  const pred = predOverride || match.prediction;
  if (!pred.baselinePickCode || pred.baselinePickCode === pred.pickCode) {
    return null;
  }
  if (pred.correctionReason && pred.correctionReason.trim()) {
    return pred.correctionReason.trim();
  }
  const pickBefore =
    pred.baselinePickLabel || PICK_LABEL_BY_CODE[pred.baselinePickCode] || pred.baselinePickCode;
  const pickAfter = pred.pickLabel || PICK_LABEL_BY_CODE[pred.pickCode] || pred.pickCode;
  return synthesizeReadableReason({
    homeName: match.homeNameZh,
    awayName: match.awayNameZh,
    leagueName: match.leagueName,
    pickBefore,
    pickAfter,
    probs: [pred.homeWinProb, pred.drawProb, pred.awayWinProb],
    baselineProbs: pred.baselineProbs ?? null,
    applied: pred.appliedExperiences || [],
    riskTags: pred.riskTags || [],
    match,
  });
}

/**
 * Returns a human-understandable Chinese correction reason for a SystemLogEntry
 * (especially `AI_PICK_MODIFIED` / "赛前 AI 预测方向经经验库修正").
 * Works seamlessly for both newly generated pipeline logs and legacy remote `data-live` logs!
 */
export function resolveLogCorrectionReason(
  entry: SystemLogEntry,
  linkedMatch?: MatchItem | null
): string | null {
  const isDirectionModified =
    entry.action === 'AI_PICK_MODIFIED' ||
    entry.action === 'AI_OFFICIAL_LINEUP_ADJUSTED' ||
    Boolean(entry.pickBefore && entry.pickAfter && entry.pickBefore !== entry.pickAfter);

  if (!isDirectionModified) return null;

  const details = entry.details as Record<string, unknown> | undefined;
  const detailReason =
    typeof details?.correctionReason === 'string' ? details.correctionReason.trim() : '';
  if (detailReason) return detailReason;

  // If the linked match already has a backend-generated correctionReason matching this pick, use it
  if (
    linkedMatch?.prediction.correctionReason &&
    (!entry.pickAfter || linkedMatch.prediction.pickLabel === entry.pickAfter)
  ) {
    return linkedMatch.prediction.correctionReason.trim();
  }

  // If summary itself is already clean human prose (not legacy jargon), reuse it directly
  if (entry.summary && !isLegacyJargonSummary(entry.summary)) {
    return entry.summary.trim();
  }

  const pickBefore = entry.pickBefore || linkedMatch?.prediction.baselinePickLabel || '';
  const pickAfter = entry.pickAfter || linkedMatch?.prediction.pickLabel || '';
  if (!pickBefore || !pickAfter) return entry.summary || null;

  const { home, away } = parseTeamNames(entry.matchLabel, linkedMatch);
  const applied = Array.isArray(details?.appliedExperiences)
    ? details.appliedExperiences.filter((x): x is string => typeof x === 'string')
    : linkedMatch?.prediction.appliedExperiences || [];
  const riskTags = Array.isArray(details?.riskTags)
    ? details.riskTags.filter((x): x is string => typeof x === 'string')
    : linkedMatch?.prediction.riskTags || [];
  const baselineProbs =
    Array.isArray(details?.baselineProbs) && details.baselineProbs.length === 3
      ? (details.baselineProbs as [number, number, number])
      : linkedMatch?.prediction.baselineProbs ?? null;

  const probs =
    parseProbSummary(entry.probSummary) ||
    (linkedMatch
      ? [
          linkedMatch.prediction.homeWinProb,
          linkedMatch.prediction.drawProb,
          linkedMatch.prediction.awayWinProb,
        ]
      : null);

  return synthesizeReadableReason({
    homeName: home,
    awayName: away,
    leagueName: entry.leagueName || linkedMatch?.leagueName,
    pickBefore,
    pickAfter,
    probs,
    baselineProbs,
    applied,
    riskTags,
    match: linkedMatch,
  });
}

/**
 * Translates a single legacy `appliedExperiences` bullet into cleaner plain Chinese for display.
 */
export function humanizeExperienceBullet(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (s.startsWith('吸取历史脆弱单选冷平教训：')) {
    const m = s.match(/原基线【([^】]+)】处于冷平高发区\(安全阈值([0-9.]+)%\)，自动加固为【([^】]+)】/);
    if (m) {
      return `防平加固：初判【${m[1]}】未达本场单选安全线（${m[2]}%），补防平局改为【${m[3]}】`;
    }
  }
  if (s.startsWith('综合主客战力残差校准：')) {
    const m = s.match(/由基线【([^】]+)】修正为【([^】]+)】/);
    if (m) {
      return `方向修正：综合伤停、赛程与市场盘口校准，预测由初判【${m[1]}】调整为【${m[2]}】`;
    }
  }
  if (s.includes('市场共识强校准') && s.includes('动态抑制纸面评分过拟合')) {
    const m = s.match(/偏差达([0-9.]+)%/);
    return m
      ? `真实盘口校准：模型初判与国际盘口分歧达 ${m[1]}%，已按 35% 权重向市场共识靠拢`
      : '真实盘口校准：模型初判与国际盘口分歧较大，已向市场共识靠拢';
  }
  if (s.includes('应用温和「强队客战去主场泡沫」修正')) {
    return s.replace('应用温和「强队客战去主场泡沫」修正', '削减弱队偏高的主场加成');
  }
  if (s.startsWith('实时伤停/更衣室折算：')) {
    return s.replace('实时伤停/更衣室折算：', '赛前伤停/队内情报：');
  }
  return s;
}
