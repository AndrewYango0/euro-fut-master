#!/usr/bin/env python3
"""
EURO FUT MASTER - Post-Match AI vs Reality Comparison, Error Root-Cause Attribution
& Closed-Loop Experience Self-Calibration Engine (`pipeline/ai_review_learning.py`)

Core Responsibilities:
1. Pre-Match Snapshot Freezing (`prematchSnapshots`):
   - Preserves pre-kickoff AI predictions, live sportsbook odds (before ESPN removes odds post-match),
     and pre-match injury/suspension/conflict context for upcoming (`pre`) fixtures.
2. Multi-Dimensional Post-Match Comparison (`reviews`):
   - Compares every completed (`post`) match's pre-match AI analysis against actual match reality across:
     (1) 1X2 Primary Pick & Banker status,
     (2) 1X2 Probability Distribution & Brier Calibration,
     (3) Expected Goals (xG), Over/Under 2.5 & BTTS vs actual goals & shot telemetry,
     (4) Asian Handicap xG margin tendency vs actual handicap settlement,
     (5) Dixon-Coles Top-6 Exact Scoreline coverage,
     (6) Market Value-Edge pick realization vs market odds movement trap.
3. Evidence-Backed Error Root-Cause Summarization (`errorCauses`, `rootCauseSummary`, `extractedLesson`):
   - Diagnoses concrete causes whenever discrepancies occur using real match events (red cards, penalties,
     own goals), technical stats (possession, shots, shots on target), schedule congestion/lookahead,
     squad injuries/suspensions/locker-room conflicts, venue splits, and paper-OVR vs reality divergence.
4. Strictly Walk-Forward Experience Learning & Feedback Injection (`experienceStore`):
   - Consolidates daily post-match lessons chronologically (zero data leakage) into global guardrails,
     per-league calibration multipliers (goal tempo, draw propensity, single-pick safety thresholds),
     and 96-club tactical error profiles, feeding directly into subsequent match AI predictions to
     measurably reduce the AI analysis error rate.
"""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from deep_match_factors import (
    evaluate_league_table_stakes,
    evaluate_tactical_matchup,
    fetch_kickoff_stadium_weather,
    load_coach_style_map,
    load_historical_match_formations,
    resolve_club_expected_formation,
)

RESULT_LABELS: dict[str, str] = {
    "3": "主胜",
    "1": "平局",
    "0": "客胜",
}

PICK_LABELS: dict[str, str] = {
    "3": "主胜",
    "1": "平局",
    "0": "客胜",
    "3/1": "主不败",
    "1/0": "客不败",
}

ERROR_CAUSE_CATALOG: dict[str, dict[str, str]] = {
    "red_card_disruption": {
        "label": "红牌突发减员改写战局",
        "category": "突发事件",
        "ruleTemplate": "涉事球队纪律吃牌风险偏高时，降低单选稳胆权重并提示红牌波动风险。",
    },
    "finishing_wastefulness": {
        "label": "场面占优但终结转化率失常",
        "category": "临场效率",
        "ruleTemplate": "对高频「高射门低进球/得势不得分」球队收紧单选门槛，防破密防哑火闷平。",
    },
    "clinical_counter_setpiece": {
        "label": "防线抗反击脆弱或点球/乌龙突发",
        "category": "防守容错",
        "ruleTemplate": "强队防线容错率不足或易送点/被打穿反击时，下调零封预期并适度补防冷门。",
    },
    "draw_underestimation": {
        "label": "低估平局粘性（脆弱区单博胜负失手）",
        "category": "概率校准",
        "ruleTemplate": "当首选胜率处于 46%~54% 脆弱区间或联赛平局率偏高时，自动切换双选(3/1或1/0)防平。",
    },
    "away_strength_underestimated": {
        "label": "高估主场加成而低估强队客战统治力",
        "category": "主客偏差",
        "ruleTemplate": "当客队阵容纸面均评显著领先主队(>1.5点)时，削减静态主场泡沫，优先倾向客不败/客胜。",
    },
    "paper_ovr_overreliance": {
        "label": "过度依赖FIFA纸面总评（忽视状态滑坡）",
        "category": "战力评估",
        "ruleTemplate": "引入球队赛季真实抢分效率残差，对持续跑输纸面OVR的「纸面豪门」下调胜率与稳胆评级。",
    },
    "dark_horse_underestimation": {
        "label": "低估黑马球队真实抢分与对抗韧性",
        "category": "战力评估",
        "ruleTemplate": "对赛季实际得分效率持续跑赢纸面底盘的黑马球队给予正向战力补偿。",
    },
    "venue_split_divergence": {
        "label": "忽视主客场龙虫剧烈反差",
        "category": "主客偏差",
        "ruleTemplate": "结合主队主场不败率与客队客场胜率反差，修正跨主客场的盲目追捧。",
    },
    "injury_conflict_impact": {
        "label": "主力伤停折损或更衣室风波减成不足",
        "category": "伤停内耗",
        "ruleTemplate": "按实际健康可出战首发11人均评重算战力，并对更衣室矛盾/帅位危机球队施加稳定性折损。",
    },
    "schedule_fatigue_lookahead": {
        "label": "密集赛程体能透支或下场恶战留力",
        "category": "赛程体能",
        "ruleTemplate": "休整≤3天或距离下一场关键战≤3天时，叠加下半场体能与轮换留力折损因子。",
    },
    "goal_tempo_mismatch": {
        "label": "大小球与联赛/球队真实进球节奏偏差",
        "category": "进球节奏",
        "ruleTemplate": "按分联赛真实场均进球倍率与双方近期得失球节奏动态校准泊松总预期进球(xG)。",
    },
    "market_odds_trap": {
        "label": "逆市场指数冷热陷阱（伪价值博弈）",
        "category": "指数背离",
        "ruleTemplate": "当模型胜率大幅高于市场隐含概率但临场欧指持续抬升时，引入市场先验锚定，抑制伪价值推荐。",
    },
    "tactical_lowblock_counter": {
        "label": "阵型体系相克（传控攻坚受阻于低位铁桶防反）",
        "category": "战术克制",
        "ruleTemplate": "传控强队面对5后卫/3中卫低位防反铁桶阵时，收敛总进球预期并抬高单选与稳胆防平门槛。",
    },
}


def clamp_float(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def parse_iso_utc(raw: Any) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip()
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def is_strictly_pre_kickoff(ts_raw: Any, kickoff_raw: Any) -> bool:
    """Returns True ONLY when the prediction timestamp is strictly earlier than match kickoff."""
    dt_ts = parse_iso_utc(ts_raw)
    dt_ko = parse_iso_utc(kickoff_raw)
    if dt_ts is None or dt_ko is None:
        return False
    return dt_ts < dt_ko


def poisson_pmf(k: int, lam: float) -> float:
    return (lam ** k) * math.exp(-lam) / math.factorial(k)


def compute_calibrated_bivariate_probs(
    home_xg: float,
    away_xg: float,
    rho: float = -0.065,
    draw_scale: float = 1.0,
) -> dict[str, Any]:
    """Dixon-Coles bivariate Poisson goal matrix with learned league/matchup draw calibration."""
    max_g = 6
    matrix: list[list[float]] = []
    total_mass = 0.0
    for h in range(max_g + 1):
        row: list[float] = []
        ph = poisson_pmf(h, home_xg)
        for a in range(max_g + 1):
            pa = poisson_pmf(a, away_xg)
            tau = 1.0
            if h == 0 and a == 0:
                tau = 1.0 - min(0.22, home_xg * away_xg * rho)
            elif h == 0 and a == 1:
                tau = 1.0 + min(0.18, home_xg * rho)
            elif h == 1 and a == 0:
                tau = 1.0 + min(0.18, away_xg * rho)
            elif h == 1 and a == 1:
                tau = 1.0 - rho
            if h == a:
                tau *= draw_scale
            p = max(0.00001, ph * pa * tau)
            row.append(p)
            total_mass += p
        matrix.append(row)

    hw = 0.0
    dr = 0.0
    aw = 0.0
    over25 = 0.0
    btts = 0.0
    scores: list[dict[str, Any]] = []

    for h in range(max_g + 1):
        for a in range(max_g + 1):
            p = matrix[h][a] / total_mass
            if h > a:
                hw += p
            elif h == a:
                dr += p
            else:
                aw += p
            if h + a >= 3:
                over25 += p
            if h >= 1 and a >= 1:
                btts += p
            scores.append({"score": f"{h}-{a}", "prob": round(p * 100.0, 1), "home": h, "away": a})

    scores.sort(key=lambda x: x["prob"], reverse=True)
    hw_pct = round(hw * 100.0, 1)
    dr_pct = round(dr * 100.0, 1)
    aw_pct = round(100.0 - hw_pct - dr_pct, 1)

    return {
        "homeWinProb": hw_pct,
        "drawProb": dr_pct,
        "awayWinProb": aw_pct,
        "over25Prob": round(over25 * 100.0, 1),
        "bttsProb": round(btts * 100.0, 1),
        "topScores": scores[:6],
    }


def argmax_310(pred: dict[str, Any]) -> str:
    hw = float(pred.get("homeWinProb", 0.0))
    dr = float(pred.get("drawProb", 0.0))
    aw = float(pred.get("awayWinProb", 0.0))
    if hw >= dr and hw >= aw:
        return "3"
    if aw >= hw and aw >= dr:
        return "0"
    return "1"


def is_pick_hit(pick_code: str, result_code: str) -> bool:
    return result_code in (pick_code or "").split("/")


def compute_brier_3way(pred: dict[str, Any], result_code: str) -> float:
    y3 = 1.0 if result_code == "3" else 0.0
    y1 = 1.0 if result_code == "1" else 0.0
    y0 = 1.0 if result_code == "0" else 0.0
    hw = float(pred.get("homeWinProb", 33.3)) / 100.0
    dr = float(pred.get("drawProb", 33.3)) / 100.0
    aw = float(pred.get("awayWinProb", 33.4)) / 100.0
    return round((hw - y3) ** 2 + (dr - y1) ** 2 + (aw - y0) ** 2, 4)


def analyze_squad_intel_adjustment(
    club: dict[str, Any],
    club_players: list[dict[str, Any]],
) -> tuple[float, list[str], dict[str, Any]]:
    """
    Computes live availability & locker-room turmoil adjustment in xG log-space for upcoming fixtures,
    returning (log_xg_delta, explanatory_notes, structured_detail).
    """
    notes: list[str] = []
    delta = 0.0

    # Check top-14 high-OVR players for confirmed injuries or suspensions
    sorted_players = sorted(club_players, key=lambda p: (-float(p.get("ovr", 75)), -float(p.get("formScore", 50))))
    core_pool = sorted_players[:14]
    missing_core: list[str] = []
    core_ovr_loss = 0.0
    avg_core_ovr = (
        sum(float(p.get("ovr", 76)) for p in core_pool[:11]) / max(1, len(core_pool[:11]))
        if core_pool
        else float(club.get("avgSquadOvr") or 78.0)
    )

    for idx, p in enumerate(core_pool):
        wi = p.get("weeklyIntel") or {}
        is_out = wi.get("availability") == "injured" or bool(wi.get("isSuspended"))
        if is_out:
            weight = 1.0 if idx < 5 else 0.55
            ovr_excess = max(0.5, float(p.get("ovr", 76)) - (avg_core_ovr - 2.0))
            core_ovr_loss += weight * min(3.0, ovr_excess * 0.45)
            missing_core.append(p.get("nameZh") or p.get("shortName") or p.get("name") or "主力")

    if missing_core:
        inj_pen = -clamp_float(core_ovr_loss * 0.014, 0.015, 0.095)
        delta += inj_pen
        sample_names = "、".join(missing_core[:2])
        suffix = f"等{len(missing_core)}名核心" if len(missing_core) > 2 else f"({len(missing_core)}名主力)"
        notes.append(f"{club.get('nameZh', '球队')}伤停缺阵{sample_names}{suffix}")

    c_wi = club.get("weeklyIntel") or {}
    sev = c_wi.get("conflictSeverity") or "none"
    if sev == "conflict":
        delta -= 0.045
        notes.append(f"{club.get('nameZh', '球队')}更衣室矛盾风波减成")
    elif sev == "tension":
        delta -= 0.022
        notes.append(f"{club.get('nameZh', '球队')}内部舆论压力减成")

    detail = {
        "missingNames": missing_core[:3],
        "missingCount": len(missing_core),
        "conflictSeverity": sev,
    }
    return clamp_float(delta, -0.12, 0.0), notes, detail


def compute_effective_squad_adjustment(
    club: dict[str, Any],
    club_players: list[dict[str, Any]],
) -> tuple[float, list[str]]:
    delta, notes, _ = analyze_squad_intel_adjustment(club, club_players)
    return delta, notes


def _format_squad_loss_phrase(
    team_name: str,
    side_prefix: str,
    squad_detail: dict[str, Any],
    official_lineup: dict[str, Any] | None = None,
) -> str | None:
    """Formats a clear, plain-Chinese description of a team's lineup rotation / injury / conflict loss."""
    ol = official_lineup or {}
    if ol.get("confirmed"):
        rot = ol.get("rotationLevel")
        ol_summary = str(ol.get("summaryZh") or "").strip()
        if rot == "heavy":
            return (
                f"{side_prefix}{team_name}官方首发出现大幅轮换（{ol_summary}）"
                if ol_summary
                else f"{side_prefix}{team_name}官方首发大幅轮换，主力战力明显下降"
            )
        if rot == "minor" or (ol.get("missingKeyRoles") or []):
            return (
                f"{side_prefix}{team_name}官方首发有局部轮换（{ol_summary}）"
                if ol_summary
                else f"{side_prefix}{team_name}官方首发缺少关键位置主力"
            )
        return None

    missing_names = squad_detail.get("missingNames") or []
    missing_cnt = int(squad_detail.get("missingCount") or 0)
    sev = str(squad_detail.get("conflictSeverity") or "none")

    parts: list[str] = []
    if missing_cnt > 2:
        parts.append(f"伤停缺阵{'、'.join(missing_names[:2])}等 {missing_cnt} 名核心主力")
    elif missing_cnt == 2:
        parts.append(f"伤停缺阵{'、'.join(missing_names[:2])} 2 名主力")
    elif missing_cnt == 1:
        parts.append(f"伤停缺阵主力{missing_names[0]}")

    if sev == "conflict":
        parts.append("且正受更衣室矛盾风波困扰")
    elif sev == "tension":
        parts.append("且近期队内舆论压力偏大")

    if not parts:
        return None
    return f"{side_prefix}{team_name}{''.join(parts)}"


def _format_schedule_phrase(
    team_name: str,
    side_prefix: str,
    rest_days: int | None,
    prev_comp: str | None,
    next_gap: int | None,
    next_comp: str | None,
    euro_names: set[str],
) -> str | None:
    """Formats a plain-Chinese description of cross-competition fatigue or lookahead rotation risk."""
    has_prev_euro = prev_comp in euro_names and rest_days is not None and rest_days <= 3
    has_next_euro = next_comp in euro_names and next_gap is not None and next_gap <= 4
    has_next_tight = next_gap is not None and next_gap <= 3

    if has_prev_euro and has_next_euro:
        if prev_comp == next_comp:
            return (
                f"{side_prefix}{team_name}正处{prev_comp}双赛夹缝期（{rest_days}天前刚踢完，"
                f"{next_gap}天后又要再战），体能消耗大且联赛存在轮换留力隐患"
            )
        return (
            f"{side_prefix}{team_name}仅 {rest_days} 天前刚踢完{prev_comp}、{next_gap} 天后又要迎战{next_comp}，"
            f"连续双赛体能吃紧且可能留力"
        )
    if has_prev_euro:
        return f"{side_prefix}{team_name}仅 {rest_days} 天前刚踢完{prev_comp}，连续作战体能消耗偏大"
    if has_next_euro:
        return f"{side_prefix}{team_name}在 {next_gap} 天后还要迎战{next_comp}，周末联赛存在轮换留力可能"
    if has_next_tight:
        return f"{side_prefix}{team_name}距离下一场比赛仅隔 {next_gap} 天，赛程紧凑可能有所留力"
    return None


def _dedupe_phrases(items: list[str], limit: int = 3) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for s in items:
        clean = (s or "").strip()
        if not clean or clean in seen:
            continue
        seen.add(clean)
        out.append(clean)
        if len(out) >= limit:
            break
    return out


def build_human_correction_reason(
    *,
    home_name: str,
    away_name: str,
    league_name: str,
    base_pick: str,
    base_label: str,
    base_hw: float,
    base_dr: float,
    base_aw: float,
    pick_code: str,
    pick_label: str,
    hw_p: float,
    dr_p: float,
    aw_p: float,
    pre_mkt_hw: float,
    pre_mkt_dr: float,
    pre_mkt_aw: float,
    after_mkt_hw: float,
    after_mkt_dr: float,
    after_mkt_aw: float,
    use_market: bool,
    imp_h: float,
    imp_d: float,
    imp_a: float,
    mv_level: str,
    p_shift: list[float],
    steam_side: str | None,
    fade_side: str | None,
    h_ovr: float,
    a_ovr: float,
    away_giant_tilt: float,
    h_perf: float,
    a_perf: float,
    h_mem_n: int,
    a_mem_n: int,
    team_perf_tilt: float,
    look_tilt: float,
    obs_dr: float,
    dr_scale: float,
    lg_dr_guard: float,
    h_wasteful: int,
    a_wasteful: int,
    h_draw_high: bool,
    a_draw_high: bool,
    h_draw_rate: float,
    a_draw_rate: float,
    hw_thresh: float,
    aw_thresh: float,
    h_intel_adj: float,
    a_intel_adj: float,
    h_squad_detail: dict[str, Any],
    a_squad_detail: dict[str, Any],
    h_ol: dict[str, Any] | None,
    a_ol: dict[str, Any] | None,
    h_schedule_desc: str | None,
    a_schedule_desc: str | None,
    h_heavy_rotation: bool,
    a_heavy_rotation: bool,
) -> str:
    """
    Generates a clear, plain-Chinese explanation paragraph describing WHY the experience base
    revised the pre-match AI prediction direction from `base_label` to `pick_label`.
    """
    sh_h = float(p_shift[0]) if len(p_shift) >= 3 else 0.0
    sh_d = float(p_shift[1]) if len(p_shift) >= 3 else 0.0
    sh_a = float(p_shift[2]) if len(p_shift) >= 3 else 0.0

    mkt_dh = round(after_mkt_hw - pre_mkt_hw, 1) if use_market else 0.0
    mkt_dd = round(after_mkt_dr - pre_mkt_dr, 1) if use_market else 0.0
    mkt_da = round(after_mkt_aw - pre_mkt_aw, 1) if use_market else 0.0

    h_loss_phrase = _format_squad_loss_phrase(home_name, "主队", h_squad_detail, h_ol)
    a_loss_phrase = _format_squad_loss_phrase(away_name, "客队", a_squad_detail, a_ol)
    h_miss_cnt = int(h_squad_detail.get("missingCount") or 0)
    a_miss_cnt = int(a_squad_detail.get("missingCount") or 0)

    def _side_fade_phrase(side: str) -> str | None:
        if not use_market or mv_level not in ("moderate", "sharp"):
            return None
        if side == "home" and (fade_side == "home" or sh_h <= -1.8):
            tail = ""
            if steam_side == "away":
                tail = f"、客胜更受资金支持（{sh_a:+.1f}%）"
            elif steam_side == "draw":
                tail = f"、平局受捧（{sh_d:+.1f}%）"
            return f"临场赔率显示主胜升赔退热（隐含概率变动 {sh_h:+.1f}%）{tail}，市场对主队直接赢球趋于谨慎"
        if side == "away" and (fade_side == "away" or sh_a <= -1.8):
            tail = ""
            if steam_side == "home":
                tail = f"、主胜更受资金支持（{sh_h:+.1f}%）"
            elif steam_side == "draw":
                tail = f"、平局受捧（{sh_d:+.1f}%）"
            return f"临场赔率显示客胜升赔退热（隐含概率变动 {sh_a:+.1f}%）{tail}，市场对客队直接取胜趋于谨慎"
        return None

    def _side_steam_phrase(side: str) -> str | None:
        if not use_market or mv_level not in ("moderate", "sharp"):
            return None
        if side == "home" and (steam_side == "home" or (fade_side == "away" and sh_h - sh_a >= 2.0)):
            bits: list[str] = []
            if sh_h >= 1.5:
                bits.append(f"主胜隐含概率上涨 {sh_h:+.1f}%")
            if sh_a <= -1.5:
                bits.append(f"客胜升赔退热 {sh_a:+.1f}%")
            if bits:
                return f"临场资金明显偏向主队（{'，'.join(bits)}）"
        if side == "away" and (steam_side == "away" or (fade_side == "home" and sh_a - sh_h >= 2.0)):
            bits = []
            if sh_a >= 1.5:
                bits.append(f"客胜隐含概率上涨 {sh_a:+.1f}%")
            if sh_h <= -1.5:
                bits.append(f"主胜升赔退热 {sh_h:+.1f}%")
            if bits:
                return f"临场资金明显偏向客队（{'，'.join(bits)}）"
        return None

    # ------------------------------------------------------------------
    # Case 1: Single pick downgraded to Double-Chance anti-draw hedge
    # (主胜 -> 主不败 or 客胜 -> 客不败)
    # ------------------------------------------------------------------
    is_same_side_hedge = (base_pick == "3" and pick_code == "3/1") or (
        base_pick == "0" and pick_code == "1/0"
    )
    if is_same_side_hedge:
        fav_side = "home" if base_pick == "3" else "away"
        fav_name = home_name if fav_side == "home" else away_name
        opp_name = away_name if fav_side == "home" else home_name
        fav_before = base_hw if fav_side == "home" else base_aw
        fav_after = hw_p if fav_side == "home" else aw_p
        thresh = hw_thresh if fav_side == "home" else aw_thresh
        prob_drop = round(fav_before - fav_after, 1)

        fav_intel = h_intel_adj if fav_side == "home" else a_intel_adj
        opp_intel = a_intel_adj if fav_side == "home" else h_intel_adj
        fav_loss = h_loss_phrase if fav_side == "home" else a_loss_phrase
        fav_sched = h_schedule_desc if fav_side == "home" else a_schedule_desc
        fav_mkt_delta = mkt_dh if fav_side == "home" else mkt_da
        imp_fav = imp_h if fav_side == "home" else imp_a
        pre_mkt_fav = pre_mkt_hw if fav_side == "home" else pre_mkt_aw
        fav_perf = h_perf if fav_side == "home" else a_perf
        fav_mem_n = h_mem_n if fav_side == "home" else a_mem_n
        opp_perf = a_perf if fav_side == "home" else h_perf
        opp_mem_n = a_mem_n if fav_side == "home" else h_mem_n
        fav_wasteful = h_wasteful if fav_side == "home" else a_wasteful
        fav_draw_high = h_draw_high if fav_side == "home" else a_draw_high
        fav_draw_rate = h_draw_rate if fav_side == "home" else a_draw_rate
        fav_heavy_rot = h_heavy_rotation if fav_side == "home" else a_heavy_rotation
        fav_miss_cnt = h_miss_cnt if fav_side == "home" else a_miss_cnt
        fav_conflict = str((h_squad_detail if fav_side == "home" else a_squad_detail).get("conflictSeverity") or "none")

        # Opening sentence
        if prob_drop >= 1.2:
            opening = (
                f"模型最初按常规战力看好【{base_label}】（胜率 {fav_before:.1f}%），"
                f"但结合赛前情报与经验库校准后，{base_label}概率回落至 {fav_after:.1f}%（平局 {dr_p:.1f}%），"
                f"低于本场直接单选的安全线（{thresh:.1f}%），因此补防平局、改为更稳妥的【{pick_label}】。"
            )
        elif fav_after > fav_before + 1.2:
            opening = (
                f"模型最初看好【{base_label}】（胜率 {fav_before:.1f}%），"
                f"经综合校准后{fav_name}虽仍占优（胜率 {fav_after:.1f}% / 平局 {dr_p:.1f}%），"
                f"但依然未达到本场直接单选的安全线（{thresh:.1f}%），因此补防一手平局，由【{base_label}】加固为【{pick_label}】。"
            )
        else:
            opening = (
                f"模型最初按常规战力看好【{base_label}】（胜率 {fav_before:.1f}%），"
                f"经经验库校准后{base_label}概率为 {fav_after:.1f}%（平局 {dr_p:.1f}%），"
                f"仍处于容易爆冷踢平的临界区间（未达到本场单选安全线 {thresh:.1f}%），因此改为【{pick_label}】防平。"
            )

        # Concrete weakening / caution factors on the favored team
        weak_factors: list[tuple[float, str]] = []
        used_fade_in_weak = False
        used_rot_in_weak = False
        used_lg_draw_in_weak = False

        if fav_loss and (
            fav_heavy_rot
            or fav_intel <= -0.025
            or fav_conflict in ("conflict", "tension")
            or (fav_miss_cnt >= 2 and fav_intel <= opp_intel + 0.01)
        ):
            weak_factors.append((abs(fav_intel) * 100.0 + (4.0 if fav_heavy_rot else 0.0), fav_loss))
            if fav_heavy_rot:
                used_rot_in_weak = True

        if fav_sched:
            weak_factors.append((5.2, fav_sched))

        fade_txt = _side_fade_phrase(fav_side)
        if fade_txt:
            weak_factors.append((6.0, fade_txt))
            used_fade_in_weak = True

        if use_market and fav_mkt_delta <= -1.8:
            weak_factors.append(
                (
                    abs(fav_mkt_delta) * 1.1,
                    f"国际体育盘口对{fav_name}直接取胜更为谨慎（市场{base_label}隐含概率仅 {imp_fav:.1f}%，低于模型原本估算的 {pre_mkt_fav:.1f}%）",
                )
            )
        elif use_market and mkt_dd >= 1.5:
            weak_factors.append(
                (
                    mkt_dd * 1.1,
                    f"国际体育盘口给出的平局概率偏高（{imp_d:.1f}%），显示本场走平压力较大",
                )
            )

        if fav_mem_n >= 4 and fav_perf <= -0.15:
            weak_factors.append((3.0, f"{fav_name}本季实际抢分表现低于纸面身价，实战稳定性打折"))
        if opp_mem_n >= 4 and opp_perf >= 0.18:
            weak_factors.append((2.8, f"对手{opp_name}本季实际抢分韧性持续跑赢纸面预期，具备较强抗衡力"))
        if dr_scale >= 1.03 and dr_p >= base_dr + 0.8 and lg_dr_guard == 0:
            weak_factors.append((2.5, f"{league_name}本季实战平局偏多（约 {obs_dr * 100:.1f}%），经验库上调了平局预期"))
            used_lg_draw_in_weak = True

        weak_factors.sort(key=lambda x: x[0], reverse=True)
        top_weak = _dedupe_phrases([txt for _, txt in weak_factors], limit=3)

        # Concrete reasons why the single-pick safety threshold was raised
        guardrails: list[str] = []
        if lg_dr_guard > 0 and not used_lg_draw_in_weak:
            guardrails.append(f"{league_name}本季整体平局偏多（实战平局率约 {obs_dr * 100:.1f}%）")
        if fav_wasteful >= 1 and fav_draw_high:
            guardrails.append(
                f"{fav_name}本季平局率偏高（约 {fav_draw_rate:.0f}%）并有 {fav_wasteful} 次“场面占优却赢不下球”的记录"
            )
        elif fav_wasteful >= 1:
            guardrails.append(f"{fav_name}本季有 {fav_wasteful} 次“场面占优却赢不下球”的得势不得分记录")
        elif fav_draw_high:
            guardrails.append(f"{fav_name}本季平局率偏高（约 {fav_draw_rate:.0f}%）")
        if fade_side == fav_side and not used_fade_in_weak:
            guardrails.append(f"临场盘口出现{base_label}升赔退热信号")
        if fav_heavy_rot and not used_rot_in_weak:
            guardrails.append(f"{fav_name}官方首发大幅轮换")

        if top_weak and guardrails:
            body = (
                f"具体原因：{'；'.join(top_weak)}。"
                f"此外，由于{'、'.join(guardrails)}，经验库将本场单选{base_label}的安全门槛提高至 {thresh:.1f}%，"
                f"历史复盘显示这类局面直接单博容易被逼平，补防平局更稳健。"
            )
        elif top_weak:
            body = (
                f"主要原因：{'；'.join(top_weak)}。"
                f"历史复盘表明，在存在上述隐患且胜率未达 {thresh:.1f}% 时强行单博{base_label}容易遇冷平，改为【{pick_label}】容错率更高。"
            )
        elif guardrails:
            body = (
                f"门槛收紧原因：{'，且'.join(guardrails)}，经验库将本场单选{base_label}的安全线抬高至 {thresh:.1f}%。"
                f"历史复盘显示，这类胜率优势不够明显的场次直接单选最容易被逼平，因此改为【{pick_label}】补防平局。"
            )
        else:
            low_band = max(40, int(round(thresh - 6.0)))
            body = (
                f"历史复盘表明，当{'客队' if fav_side == 'away' else '主队'}胜率处于 {low_band}%~{thresh:.1f}% 这一偏脆弱区间时，"
                f"直接单博【{base_label}】极易因临场终结波动被逼平；虽然{fav_name}依然占优，但补防一手平局改为【{pick_label}】能有效降低失误率。"
            )

        return f"{opening}{body}"

    # ------------------------------------------------------------------
    # Case 2: Double-Chance upgraded to Single Win
    # (主不败 -> 主胜 or 客不败 -> 客胜)
    # ------------------------------------------------------------------
    is_same_side_upgrade = (base_pick == "3/1" and pick_code == "3") or (
        base_pick == "1/0" and pick_code == "0"
    )
    if is_same_side_upgrade:
        fav_side = "home" if pick_code == "3" else "away"
        fav_name = home_name if fav_side == "home" else away_name
        fav_before = base_hw if fav_side == "home" else base_aw
        fav_after = hw_p if fav_side == "home" else aw_p
        thresh = hw_thresh if fav_side == "home" else aw_thresh
        opp_loss = a_loss_phrase if fav_side == "home" else h_loss_phrase
        opp_intel = a_intel_adj if fav_side == "home" else h_intel_adj
        fav_intel = h_intel_adj if fav_side == "home" else a_intel_adj
        opp_sched = a_schedule_desc if fav_side == "home" else h_schedule_desc
        fav_mkt_delta = mkt_dh if fav_side == "home" else mkt_da
        imp_fav = imp_h if fav_side == "home" else imp_a
        pre_mkt_fav = pre_mkt_hw if fav_side == "home" else pre_mkt_aw

        boost_factors: list[tuple[float, str]] = []
        if use_market and fav_mkt_delta >= 1.8:
            boost_factors.append(
                (
                    fav_mkt_delta * 1.2,
                    f"国际体育盘口明显更支持{fav_name}赢球（市场{pick_label}隐含概率达 {imp_fav:.1f}%，高于模型原本估算的 {pre_mkt_fav:.1f}%）",
                )
            )
        steam_txt = _side_steam_phrase(fav_side)
        if steam_txt:
            boost_factors.append((5.8, steam_txt))
        if opp_loss and opp_intel <= fav_intel - 0.015:
            boost_factors.append((abs(opp_intel - fav_intel) * 100.0, opp_loss))
        if opp_sched:
            boost_factors.append((5.0, opp_sched))
        if fav_side == "away" and away_giant_tilt <= -0.005:
            boost_factors.append(
                (4.2, f"客队{away_name}阵容纸面均评明显高出主队（{a_ovr:.1f} vs {h_ovr:.1f}），经验库削减了弱队虚高的主场加成")
            )
        if fav_side == "home" and team_perf_tilt >= 0.006:
            boost_factors.append((3.2, f"{home_name}本季实际抢分表现优于对手纸面预期"))
        elif fav_side == "away" and team_perf_tilt <= -0.006:
            boost_factors.append((3.2, f"{away_name}本季实际抢分效率持续优于主队预期"))

        boost_factors.sort(key=lambda x: x[0], reverse=True)
        top_boost = _dedupe_phrases([txt for _, txt in boost_factors], limit=3)

        opening = (
            f"模型最初相对保守，给出了双选【{base_label}】（初判{pick_label}胜率 {fav_before:.1f}%），"
            f"但结合最新赛前情报与经验库校准后，{fav_name}胜率提升至 {fav_after:.1f}%，已突破本场单选安全线（{thresh:.1f}%），"
            f"因此升级为单博【{pick_label}】。"
        )
        if top_boost:
            return f"{opening}核心加分项：{'；'.join(top_boost)}。"
        return f"{opening}综合赛前战力与盘口校准后，{fav_name}的取胜优势已经足够明确。"

    # ------------------------------------------------------------------
    # Case 3: Side Reversal (e.g. 客不败 <-> 主不败, 主胜 -> 客不败/客胜, 客胜 -> 主不败/主胜)
    # ------------------------------------------------------------------
    old_side = "home" if "3" in base_pick else ("away" if "0" in base_pick else "draw")
    new_side = "home" if "3" in pick_code else ("away" if "0" in pick_code else "draw")

    if new_side in ("home", "away") and old_side in ("home", "away") and new_side != old_side:
        new_name = home_name if new_side == "home" else away_name
        old_name = away_name if new_side == "home" else home_name

        # Ranked factors specifically pushing TOWARD new_side
        pro_new: list[tuple[float, str]] = []

        # 3a. Real sportsbook consensus push
        mkt_edge_push = mkt_dh - mkt_da  # positive favors home, negative favors away
        if use_market:
            if new_side == "home" and mkt_edge_push >= 1.8:
                if imp_h > imp_a + 1.0:
                    pro_new.append(
                        (
                            abs(mkt_edge_push) * 1.4,
                            f"国际体育盘口明显更看好主队{home_name}（市场主胜隐含概率 {imp_h:.1f}%，高于客胜的 {imp_a:.1f}%），校准后显著拉高了主队预期",
                        )
                    )
                else:
                    pro_new.append(
                        (
                            abs(mkt_edge_push) * 1.2,
                            f"国际体育盘口比模型初判更支持主队（市场主胜隐含概率 {imp_h:.1f}%，高于模型原本估算的 {pre_mkt_hw:.1f}%）",
                        )
                    )
            elif new_side == "away" and mkt_edge_push <= -1.8:
                if imp_a > imp_h + 1.0:
                    pro_new.append(
                        (
                            abs(mkt_edge_push) * 1.4,
                            f"国际体育盘口明显更倾向客队{away_name}（市场客胜隐含概率 {imp_a:.1f}%，高于主胜的 {imp_h:.1f}%），校准后显著拉高了客队预期",
                        )
                    )
                else:
                    pro_new.append(
                        (
                            abs(mkt_edge_push) * 1.2,
                            f"国际体育盘口比模型初判更支持客队（市场客胜隐含概率 {imp_a:.1f}%，高于模型原本估算的 {pre_mkt_aw:.1f}%）",
                        )
                    )

        # 3b. Live odds drift (steam new_side / fade old_side)
        steam_txt = _side_steam_phrase(new_side)
        if steam_txt:
            pro_new.append((6.2, steam_txt))
        else:
            fade_old = _side_fade_phrase(old_side)
            if fade_old:
                pro_new.append((5.6, fade_old))

        # 3c. Squad injuries / conflict / official lineup rotation imbalance hurting old_side
        old_intel = a_intel_adj if new_side == "home" else h_intel_adj
        new_intel = h_intel_adj if new_side == "home" else a_intel_adj
        old_loss = a_loss_phrase if new_side == "home" else h_loss_phrase
        old_miss_cnt = a_miss_cnt if new_side == "home" else h_miss_cnt
        new_miss_cnt = h_miss_cnt if new_side == "home" else a_miss_cnt

        if old_loss and old_intel <= -0.015 and old_intel <= new_intel - 0.005:
            contrast = ""
            if new_miss_cnt == 0 and old_miss_cnt >= 1:
                contrast = f"（{new_name}主力阵容相对齐整）"
            elif old_miss_cnt >= new_miss_cnt + 2:
                contrast = f"（对手{new_name}仅缺 {new_miss_cnt} 人）"
            pro_new.append((abs(old_intel - new_intel) * 120.0 + 2.0, f"{old_loss}{contrast}"))

        # 3d. European / dense schedule fatigue on old_side
        old_sched = a_schedule_desc if new_side == "home" else h_schedule_desc
        if old_sched and ((new_side == "home" and look_tilt > 0) or (new_side == "away" and look_tilt < 0)):
            pro_new.append((abs(look_tilt) * 130.0 + 3.0, old_sched))

        # 3e. Strong away class home-bias correction (when flipping to away)
        if new_side == "away" and away_giant_tilt <= -0.005:
            pro_new.append(
                (
                    abs(away_giant_tilt) * 140.0 + 2.5,
                    f"客队{away_name}纸面阵容均评明显高出主队（{a_ovr:.1f} vs {h_ovr:.1f}），按历史经验削减了弱队偏高的主场加成",
                )
            )

        # 3f. Real season performance residual favoring new_side
        if new_side == "home" and team_perf_tilt >= 0.004:
            perf_bits: list[str] = []
            if h_mem_n >= 4 and h_perf >= 0.12:
                perf_bits.append(f"{home_name}本季实际抢分韧性持续跑赢纸面实力")
            if a_mem_n >= 4 and a_perf <= -0.12:
                perf_bits.append(f"{away_name}本季实际抢分表现低于纸面身价")
            if perf_bits:
                pro_new.append((abs(team_perf_tilt) * 100.0 + 1.5, "，且".join(perf_bits)))
            else:
                pro_new.append((abs(team_perf_tilt) * 80.0 + 1.0, f"结合本季真实抢分效率修正后，{home_name}的实战表现相对更稳"))
        elif new_side == "away" and team_perf_tilt <= -0.004:
            perf_bits = []
            if a_mem_n >= 4 and a_perf >= 0.12:
                perf_bits.append(f"{away_name}本季实际抢分韧性持续跑赢纸面实力")
            if h_mem_n >= 4 and h_perf <= -0.12:
                perf_bits.append(f"{home_name}本季实际抢分表现低于纸面身价")
            if perf_bits:
                pro_new.append((abs(team_perf_tilt) * 100.0 + 1.5, "，且".join(perf_bits)))
            else:
                pro_new.append((abs(team_perf_tilt) * 80.0 + 1.0, f"结合本季真实抢分效率修正后，{away_name}的实战竞争力更强"))

        pro_new.sort(key=lambda x: x[0], reverse=True)
        top_reasons = _dedupe_phrases([txt for _, txt in pro_new], limit=3)

        is_near_tie_home = new_side == "home" and pick_code == "3/1" and aw_p >= hw_p
        if is_near_tie_home:
            opening = (
                f"模型最初偏向【{base_label}】（初判客胜 {base_aw:.1f}% 高于主胜 {base_hw:.1f}%），"
                f"但经综合校准后双方胜率几乎拉平（主胜 {hw_p:.1f}% vs 客胜 {aw_p:.1f}%，差距已缩至 1% 以内），客队失去明确优势。"
            )
            if top_reasons:
                return (
                    f"{opening}主要原因：{'；'.join(top_reasons)}。"
                    f"在双方接近五五开的胶着局面下，坐镇主场的{home_name}守住不败更有保障，因此由【{base_label}】微调为【{pick_label}】。"
                )
            return (
                f"{opening}在双方接近五五开的胶着局面下，坐镇主场的{home_name}守住不败更有保障，"
                f"因此由【{base_label}】微调为【{pick_label}】。"
            )

        opening = (
            f"模型最初偏向【{base_label}】（初判主胜 {base_hw:.1f}% / 客胜 {base_aw:.1f}%），"
            f"但结合最新赛前情报与经验库校准后，胜率天平发生反转（校准后主胜 {hw_p:.1f}% / 客胜 {aw_p:.1f}%），"
            f"因此方向由【{base_label}】修正为【{pick_label}】。"
        )
        if top_reasons:
            return f"{opening}核心原因：{'；'.join(top_reasons)}。"
        return (
            f"{opening}综合双方近期真实抢分效率、主客场表现与赛前信息修正后，"
            f"{new_name}的整体抢分面已反超{old_name}。"
        )

    # ------------------------------------------------------------------
    # Fallback for any other transition
    # ------------------------------------------------------------------
    return (
        f"结合最新伤停、赛程与历史复盘经验校准后，双方胜平负概率由初判（主 {base_hw:.1f}% / 平 {base_dr:.1f}% / 客 {base_aw:.1f}%）"
        f"调整为（主 {hw_p:.1f}% / 平 {dr_p:.1f}% / 客 {aw_p:.1f}%），预测方向相应由【{base_label}】修正为【{pick_label}】。"
    )


def load_existing_review_ledger(output_dir: Path) -> dict[str, Any]:
    ledger_path = output_dir / "ai_review_ledger.json"
    if ledger_path.exists():
        try:
            data = json.loads(ledger_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception as err:
            print(f"[AIReview] Warning reading existing ai_review_ledger.json: {err}")
    return {}


def calibrate_prediction_with_experience(
    match: dict[str, Any],
    baseline_pred: dict[str, Any],
    odds: dict[str, Any],
    league_mem: dict[str, Any],
    home_mem: dict[str, Any],
    away_mem: dict[str, Any],
    home_club: dict[str, Any],
    away_club: dict[str, Any],
    home_players: list[dict[str, Any]],
    away_players: list[dict[str, Any]],
    use_live_context: bool = False,
    frozen_pred_override: dict[str, Any] | None = None,
    causal_league_table: dict[str, dict[str, int]] | None = None,
    coach_style_map: dict[str, dict[str, str]] | None = None,
    h2h_records: list[dict[str, Any]] | None = None,
    weather_cache_dir: Path | None = None,
    allow_weather_network: bool = False,
) -> dict[str, Any]:
    """
    Produces an experience-calibrated MatchPrediction using ONLY lessons learned strictly prior
    to this matchday (plus live injury/conflict, tactical matchup, xSOT quality, league stakes,
    kickoff weather & sportsbook calibration on upcoming matches).
    """
    applied_lessons: list[str] = []
    risk_tags: list[str] = []

    # 1. League & Team Goal Pace + Regularized League Home-Advantage Bias Calibration
    prior_g = 50.0
    prior_ha = 85.0
    lg_n = int(league_mem.get("n", 0))
    lg_pace = clamp_float(
        (float(league_mem.get("tot_g", 0.0)) + prior_g * 2.86)
        / (float(league_mem.get("tot_xg", 0.0)) + prior_g * 2.86),
        0.92,
        1.14,
    )
    lg_ha_tilt = 0.0
    if lg_n >= 28 and float(league_mem.get("tot_hxg", 0.0)) > 0.0 and float(league_mem.get("tot_axg", 0.0)) > 0.0:
        h_ratio = (float(league_mem.get("tot_hg", 0.0)) + prior_ha * 1.58) / (
            float(league_mem.get("tot_hxg", 0.0)) + prior_ha * 1.58
        )
        a_ratio = (float(league_mem.get("tot_ag", 0.0)) + prior_ha * 1.28) / (
            float(league_mem.get("tot_axg", 0.0)) + prior_ha * 1.28
        )
        lg_ha_tilt = clamp_float((h_ratio - a_ratio) * 0.22, -0.024, 0.024)

    h_pace_res = float(home_mem.get("goal_pace_res", 0.0))
    a_pace_res = float(away_mem.get("goal_pace_res", 0.0))
    team_pace = 1.0 + clamp_float((h_pace_res + a_pace_res) * 0.02, -0.05, 0.06)
    pace = clamp_float(lg_pace * team_pace, 0.90, 1.16)

    if lg_n >= 15 and abs(lg_pace - 1.0) >= 0.035:
        dir_zh = "偏大球" if lg_pace > 1.0 else "偏小球"
        applied_lessons.append(
            f"{match['leagueName']}历史进球节奏校准(x{lg_pace:.2f}，{dir_zh})：动态调整总进球预期"
        )
        risk_tags.append("联赛大球节奏" if lg_pace > 1.0 else "联赛小球节奏")

    # 2. Structural 1X2 Tilt (Strong Away Class + Team Residual + Venue Split + xSOT Quality + Tactical + Stakes + H2H)
    h_ovr = float(home_club.get("avgSquadOvr") or 78.0)
    a_ovr = float(away_club.get("avgSquadOvr") or 78.0)

    away_giant_tilt = 0.0
    if a_ovr - h_ovr > 2.2:
        away_giant_tilt = -clamp_float((a_ovr - h_ovr - 2.2) * 0.0075, 0.0, 0.028)
        applied_lessons.append(
            f"客队纸面实力显著领先({a_ovr:.1f} vs {h_ovr:.1f})：应用「强队客战去主场泡沫」修正"
        )

    h_perf = float(home_mem.get("pts_vs_exp", 0.0))
    a_perf = float(away_mem.get("pts_vs_exp", 0.0))
    team_perf_tilt = clamp_float((h_perf - a_perf) * 0.024, -0.038, 0.038)

    # 2b. Venue-Specific Home Fortress vs Away Toughness Split (requires >= 4 venue games to prevent early noise)
    h_home_n = int(home_mem.get("home_n", 0))
    a_away_n = int(away_mem.get("away_n", 0))
    h_home_res = float(home_mem.get("home_pts_res", 0.0)) if h_home_n >= 4 else 0.0
    a_away_res = float(away_mem.get("away_pts_res", 0.0)) if a_away_n >= 4 else 0.0
    h_home_win_rate = int(home_mem.get("home_wins", 0)) / max(1, h_home_n) if h_home_n > 0 else 0.45
    a_away_unbeaten_rate = (
        (int(away_mem.get("away_wins", 0)) + int(away_mem.get("away_draws", 0))) / max(1, a_away_n)
        if a_away_n > 0
        else 0.50
    )
    venue_split_tilt = clamp_float((h_home_res - a_away_res) * 0.018, -0.024, 0.024)
    h_weak_home = h_home_n >= 5 and h_home_win_rate <= 0.22 and h_home_res <= -0.18
    a_tough_away = a_away_n >= 5 and a_away_unbeaten_rate >= 0.75 and a_away_res >= 0.16
    if h_weak_home:
        risk_tags.append(f"{match['homeNameZh']}主场抢分偏弱")
    if a_tough_away:
        risk_tags.append(f"{match['awayNameZh']}客战不败韧性")

    # 2c. Rolling Shot-on-Target (xSOT) Underlying Dominance & Finishing Luck Regression (requires >= 5 games)
    h_sot_dom = float(home_mem.get("sot_dom_ewma", 0.0))
    a_sot_dom = float(away_mem.get("sot_dom_ewma", 0.0))
    h_sot_luck = float(home_mem.get("sot_luck_ewma", 0.0))
    a_sot_luck = float(away_mem.get("sot_luck_ewma", 0.0))
    xsot_tilt = 0.0
    if int(home_mem.get("n", 0)) >= 5 and int(away_mem.get("n", 0)) >= 5:
        xsot_tilt = clamp_float(
            (h_sot_dom - a_sot_dom) * 0.016 - (h_sot_luck - a_sot_luck) * 0.006,
            -0.024,
            0.024,
        )
        if abs(h_sot_dom - a_sot_dom) >= 0.42:
            dom_team = match["homeNameZh"] if h_sot_dom > a_sot_dom else match["awayNameZh"]
            applied_lessons.append(
                f"底层射正压制(xSOT)校准：{dom_team}近期场均射正净胜效率显著占优"
            )

    # 2d. Tactical Formation & Coach Style Matchup Matrix
    c_styles = coach_style_map or {}
    h_cmeta = c_styles.get(match["homeNameZh"]) or {}
    a_cmeta = c_styles.get(match["awayNameZh"]) or {}
    official_lu_pre = (match.get("officialLineups") or {}) if use_live_context else {}
    h_exp_fm = resolve_club_expected_formation(home_mem, home_club, h_cmeta, official_lu_pre.get("home"))
    a_exp_fm = resolve_club_expected_formation(away_mem, away_club, a_cmeta, official_lu_pre.get("away"))
    tac_res = evaluate_tactical_matchup(
        home_formation=h_exp_fm,
        home_style=h_cmeta.get("tacticalStyle", ""),
        away_formation=a_exp_fm,
        away_style=a_cmeta.get("tacticalStyle", ""),
        h_ovr=h_ovr,
        a_ovr=a_ovr,
    )
    if tac_res["tag"]:
        risk_tags.append(str(tac_res["tag"]))
        applied_lessons.append(str(tac_res["summaryZh"]))

    # 2e. Causal League Table Stakes & Motivation Asymmetry
    stakes_res = (
        evaluate_league_table_stakes(
            league_id=match["leagueId"],
            home_cid=match["homeClubId"],
            away_cid=match["awayClubId"],
            causal_table=causal_league_table,
        )
        if causal_league_table
        else {"tilt": 0.0, "homeStakeZh": "常规轮次", "awayStakeZh": "常规轮次", "summaryZh": None, "tag": None}
    )
    if stakes_res["tag"] and stakes_res["summaryZh"]:
        risk_tags.append(str(stakes_res["tag"]))
        applied_lessons.append(str(stakes_res["summaryZh"]))

    # 2f. Prior Head-to-Head (H2H) Direct Matchup Memory (strictly prior meetings)
    h2h_tilt = 0.0
    if h2h_records:
        h_h2h_pts = 0.0
        for rec in h2h_records[-3:]:
            if rec["winnerCid"] == match["homeClubId"]:
                h_h2h_pts += 1.0
            elif rec["winnerCid"] == match["awayClubId"]:
                h_h2h_pts -= 1.0
        h2h_tilt = clamp_float((h_h2h_pts / len(h2h_records[-3:])) * 0.014, -0.016, 0.016)

    # 2g. Kickoff Stadium Weather Forecast (Open-Meteo, upcoming pre-kickoff matches only)
    weather_meta: dict[str, Any] | None = None
    weather_pace_mult = 1.0
    weather_tilt = 0.0
    if use_live_context and weather_cache_dir is not None:
        weather_meta = fetch_kickoff_stadium_weather(
            match=match,
            cache_dir=weather_cache_dir,
            allow_network=allow_weather_network,
        )
        if weather_meta and weather_meta.get("impactZh"):
            weather_pace_mult = float(weather_meta.get("paceMult") or 1.0)
            poss_pen = float(weather_meta.get("possessionPenalty") or 0.0)
            if poss_pen < 0:
                if tac_res["homePostureZh"] == "位置战高压传控" and tac_res["awayPostureZh"] != "位置战高压传控":
                    weather_tilt = poss_pen
                elif tac_res["awayPostureZh"] == "位置战高压传控" and tac_res["homePostureZh"] != "位置战高压传控":
                    weather_tilt = -poss_pen
            risk_tags.append(f"球场{weather_meta['conditionZh']}")
            applied_lessons.append(f"比赛日球场气象：{weather_meta['impactZh']}")

    if int(home_mem.get("n", 0)) >= 5 and h_perf <= -0.22:
        risk_tags.append(f"{match['homeNameZh']}纸面高估预警")
    elif int(home_mem.get("n", 0)) >= 5 and h_perf >= 0.22:
        risk_tags.append(f"{match['homeNameZh']}黑马抢分加成")

    if int(away_mem.get("n", 0)) >= 5 and a_perf <= -0.22:
        risk_tags.append(f"{match['awayNameZh']}近期跑输预期")
    elif int(away_mem.get("n", 0)) >= 5 and a_perf >= 0.22:
        risk_tags.append(f"{match['awayNameZh']}客战韧性加成")

    sc = match.get("scheduleContext") or {}
    h_rest = sc.get("homeRestDays")
    a_rest = sc.get("awayRestDays")
    h_prev_comp = sc.get("homePrevCompetition")
    a_prev_comp = sc.get("awayPrevCompetition")
    h_next = sc.get("homeNextGapDays")
    a_next = sc.get("awayNextGapDays")
    h_next_comp = sc.get("homeNextCompetition")
    a_next_comp = sc.get("awayNextCompetition")
    euro_names = {"欧冠", "欧联", "欧协联"}

    look_tilt = 0.0
    h_euro_fatigue = False
    a_euro_fatigue = False
    if h_prev_comp in euro_names and h_rest is not None and h_rest <= 3:
        look_tilt -= 0.025
        h_euro_fatigue = True
        risk_tags.append(f"{match['homeNameZh']}{h_prev_comp}双赛疲劳")
        applied_lessons.append(f"跨赛事体能折损：{match['homeNameZh']}仅{h_rest}天前踢完{h_prev_comp}，下调主场体能强度")
    if a_prev_comp in euro_names and a_rest is not None and a_rest <= 3:
        look_tilt += 0.025
        a_euro_fatigue = True
        risk_tags.append(f"{match['awayNameZh']}{a_prev_comp}双赛疲劳")
        applied_lessons.append(f"跨赛事体能折损：{match['awayNameZh']}仅{a_rest}天前踢完{a_prev_comp}，下调客战体能强度")

    if h_next is not None and h_next <= 4 and h_next_comp in euro_names:
        look_tilt -= 0.04
        h_euro_fatigue = True
        risk_tags.append(f"{match['homeNameZh']}{h_next_comp}前防留力")
        applied_lessons.append(f"跨赛事留力预警：{match['homeNameZh']}{h_next}天后将迎{h_next_comp}，谨防周末轮换")
    elif h_next is not None and h_next <= 3:
        look_tilt -= 0.02
        risk_tags.append(f"{match['homeNameZh']}下战间隔{h_next}天防留力")

    if a_next is not None and a_next <= 4 and a_next_comp in euro_names:
        look_tilt += 0.04
        a_euro_fatigue = True
        risk_tags.append(f"{match['awayNameZh']}{a_next_comp}前防留力")
        applied_lessons.append(f"跨赛事留力预警：{match['awayNameZh']}{a_next}天后将迎{a_next_comp}，谨防周末轮换")
    elif a_next is not None and a_next <= 3:
        look_tilt += 0.02
        risk_tags.append(f"{match['awayNameZh']}下战间隔{a_next}天防留力")

    h_intel_adj = 0.0
    a_intel_adj = 0.0
    h_squad_detail: dict[str, Any] = {"missingNames": [], "missingCount": 0, "conflictSeverity": "none"}
    a_squad_detail: dict[str, Any] = {"missingNames": [], "missingCount": 0, "conflictSeverity": "none"}
    h_ol: dict[str, Any] = {}
    a_ol: dict[str, Any] = {}
    lineup_adjusted = False
    h_heavy_rotation = False
    a_heavy_rotation = False

    if use_live_context:
        official_lu = match.get("officialLineups") or {}
        h_ol = official_lu.get("home") or {}
        a_ol = official_lu.get("away") or {}

        if h_ol.get("confirmed"):
            lineup_adjusted = True
            h_drop = float(h_ol.get("ovrDrop") or 0.0)
            h_roles = h_ol.get("missingKeyRoles") or []
            h_intel_adj = clamp_float(h_drop * 0.024 - 0.018 * len(h_roles), -0.14, 0.03)
            if h_ol.get("rotationLevel") == "heavy":
                h_heavy_rotation = True
                risk_tags.append(f"{match['homeNameZh']}官方首发大轮换")
                applied_lessons.append(f"官方首发校准：{h_ol.get('summaryZh')}")
            elif h_ol.get("rotationLevel") == "minor" or h_roles:
                applied_lessons.append(f"官方首发校准：{h_ol.get('summaryZh')}")
        else:
            h_intel_adj, h_notes, h_squad_detail = analyze_squad_intel_adjustment(home_club, home_players)
            for nt in h_notes[:1]:
                applied_lessons.append(f"实时伤停/更衣室折算：{nt}")

        if a_ol.get("confirmed"):
            lineup_adjusted = True
            a_drop = float(a_ol.get("ovrDrop") or 0.0)
            a_roles = a_ol.get("missingKeyRoles") or []
            a_intel_adj = clamp_float(a_drop * 0.024 - 0.018 * len(a_roles), -0.14, 0.03)
            if a_ol.get("rotationLevel") == "heavy":
                a_heavy_rotation = True
                risk_tags.append(f"{match['awayNameZh']}官方首发大轮换")
                applied_lessons.append(f"官方首发校准：{a_ol.get('summaryZh')}")
            elif a_ol.get("rotationLevel") == "minor" or a_roles:
                applied_lessons.append(f"官方首发校准：{a_ol.get('summaryZh')}")
        else:
            a_intel_adj, a_notes, a_squad_detail = analyze_squad_intel_adjustment(away_club, away_players)
            for nt in a_notes[:1]:
                applied_lessons.append(f"实时伤停/更衣室折算：{nt}")

        if (h_intel_adj <= -0.03 or a_intel_adj <= -0.03) and not lineup_adjusted:
            risk_tags.append("核心伤停折损")

    tot_tilt = clamp_float(
        lg_ha_tilt
        + away_giant_tilt
        + team_perf_tilt
        + venue_split_tilt
        + xsot_tilt
        + float(tac_res["tilt"]) * 0.75
        + float(stakes_res["tilt"]) * 0.75
        + h2h_tilt * 0.75
        + weather_tilt
        + look_tilt,
        -0.082,
        0.082,
    )
    tac_pace = 0.978 if (tac_res["homeFormation"].startswith("5-") or tac_res["awayFormation"].startswith("5-")) else 1.0
    eff_pace = clamp_float(pace * tac_pace * weather_pace_mult, 0.89, 1.17)

    cal_h_xg = round(
        clamp_float(float(baseline_pred["homeXg"]) * eff_pace * math.exp(tot_tilt + h_intel_adj), 0.45, 3.55),
        2,
    )
    cal_a_xg = round(
        clamp_float(float(baseline_pred["awayXg"]) * eff_pace * math.exp(-tot_tilt + a_intel_adj), 0.35, 3.20),
        2,
    )

    # 3. League Draw Propensity + Tactical Stalemate Friction Calibration
    obs_dr = (float(league_mem.get("draws", 0.0)) + 35.0 * 0.24) / (lg_n + 35.0)
    prd_dr = (float(league_mem.get("pred_dr", 0.0)) + 35.0 * 0.245) / (lg_n + 35.0)
    dr_scale = clamp_float((obs_dr / max(0.18, prd_dr)) + float(tac_res["drawNudge"]) * 0.55, 0.91, 1.17)

    probs = compute_calibrated_bivariate_probs(cal_h_xg, cal_a_xg, rho=-0.065, draw_scale=dr_scale)
    hw_p = probs["homeWinProb"]
    dr_p = probs["drawProb"]
    aw_p = probs["awayWinProb"]
    pre_mkt_hw, pre_mkt_dr, pre_mkt_aw = hw_p, dr_p, aw_p
    after_mkt_hw, after_mkt_dr, after_mkt_aw = hw_p, dr_p, aw_p

    # 3b. Upgraded Market Consensus Anchor + Opening-to-Closing Odds Drift Signals
    imp_h, imp_d, imp_a = odds["euro"]["impliedProb"]
    mkt_sig = odds.get("marketSignals") or {}
    market_weight_used = 0.0
    use_market = bool(use_live_context and odds.get("source") == "espn_sportsbook")
    fade_side = mkt_sig.get("fadeSide") if odds.get("source") == "espn_sportsbook" else None
    steam_side = mkt_sig.get("steamSide") if odds.get("source") == "espn_sportsbook" else None
    mv_level = str(mkt_sig.get("movementLevel") or "stable")
    p_shift = [float(x) for x in (mkt_sig.get("probShift") or [0.0, 0.0, 0.0])]

    if use_market:
        max_div = max(abs(hw_p - float(imp_h)), abs(aw_p - float(imp_a)))
        # Stronger market consensus anchor (28% base, 35% when model wildly diverges from real sportsbook odds)
        mkt_w = 0.35 if max_div >= 10.0 else 0.28
        market_weight_used = mkt_w
        hw_p = round((1.0 - mkt_w) * hw_p + mkt_w * float(imp_h), 1)
        dr_p = round((1.0 - mkt_w) * dr_p + mkt_w * float(imp_d), 1)
        aw_p = round(100.0 - hw_p - dr_p, 1)
        after_mkt_hw, after_mkt_dr, after_mkt_aw = hw_p, dr_p, aw_p

        if max_div >= 10.0:
            applied_lessons.append(
                f"真实盘口共识校准(权重35%)：模型初判与国际盘口分歧达{max_div:.1f}%，已向市场共识靠拢"
            )

        # Incorporate Opening -> Closing odds movement (steam / fade momentum)
        if mv_level in ("moderate", "sharp"):
            # Gentle momentum nudge (30% of opening->closing implied prob shift, capped at ±2.6%)
            dh = clamp_float(float(p_shift[0]) * 0.30, -2.6, 2.6)
            dd = clamp_float(float(p_shift[1]) * 0.30, -1.8, 1.8)
            da = clamp_float(float(p_shift[2]) * 0.30, -2.6, 2.6)
            raw_h = max(4.0, hw_p + dh)
            raw_d = max(10.0, dr_p + dd)
            raw_a = max(4.0, aw_p + da)
            tot_p = raw_h + raw_d + raw_a
            hw_p = round(raw_h / tot_p * 100.0, 1)
            dr_p = round(raw_d / tot_p * 100.0, 1)
            aw_p = round(100.0 - hw_p - dr_p, 1)

            if mkt_sig.get("summaryZh"):
                applied_lessons.append(f"临场变盘信号：{mkt_sig['summaryZh']}")
            if mv_level == "sharp":
                if fade_side == "home":
                    risk_tags.append("主胜临场升赔退热")
                elif fade_side == "away":
                    risk_tags.append("客胜临场升赔退热")
                if steam_side == "home":
                    risk_tags.append("主胜临场受捧升盘")
                elif steam_side == "away":
                    risk_tags.append("客胜临场受捧")

    # 4. Experience-Driven Pick Selection & Fragile Single-Pick Anti-Upset Guardrail
    h_n = max(1, int(home_mem.get("n", 0)))
    a_n = max(1, int(away_mem.get("n", 0)))
    h_wasteful = int(home_mem.get("wasteful_cnt", 0))
    a_wasteful = int(away_mem.get("wasteful_cnt", 0))
    h_draw_rate = (int(home_mem.get("draw_cnt", 0)) / h_n) * 100.0 if int(home_mem.get("n", 0)) > 0 else 0.0
    a_draw_rate = (int(away_mem.get("draw_cnt", 0)) / a_n) * 100.0 if int(away_mem.get("n", 0)) > 0 else 0.0
    h_draw_high = int(home_mem.get("n", 0)) >= 4 and (int(home_mem.get("draw_cnt", 0)) / h_n >= 0.32)
    a_draw_high = int(away_mem.get("n", 0)) >= 4 and (int(away_mem.get("draw_cnt", 0)) / a_n >= 0.32)

    h_card_high = int(home_mem.get("n", 0)) >= 5 and (
        int(home_mem.get("red_cards", 0)) >= 2
        or (int(home_mem.get("yellow_cards", 0)) / h_n) >= 2.65
    )
    a_card_high = int(away_mem.get("n", 0)) >= 5 and (
        int(away_mem.get("red_cards", 0)) >= 2
        or (int(away_mem.get("yellow_cards", 0)) / a_n) >= 2.65
    )
    if h_card_high or a_card_high:
        c_team = match["homeNameZh"] if h_card_high else match["awayNameZh"]
        risk_tags.append(f"{c_team}纪律吃牌波动")

    h_trap = (
        (1.5 if h_wasteful >= 1 else 0.0)
        + (1.5 if h_draw_high else 0.0)
        + (2.5 if fade_side == "home" else 0.0)
        + (2.0 if h_heavy_rotation else 0.0)
        + float(tac_res["trapHome"]) * 0.65
        + (1.4 if h_weak_home else 0.0)
        + (1.0 if a_tough_away else 0.0)
        + (0.8 if h_card_high else 0.0)
    )
    a_trap = (
        (1.5 if a_wasteful >= 1 else 0.0)
        + (1.5 if a_draw_high else 0.0)
        + (2.5 if fade_side == "away" else 0.0)
        + (2.0 if a_heavy_rotation else 0.0)
        + float(tac_res["trapAway"]) * 0.65
        + (0.8 if a_card_high else 0.0)
    )
    lg_dr_guard = 2.0 if obs_dr >= 0.26 else 0.0

    if h_wasteful >= 2 or a_wasteful >= 2:
        w_team = match["homeNameZh"] if h_wasteful >= a_wasteful else match["awayNameZh"]
        risk_tags.append(f"{w_team}防得势不得分")
    if obs_dr >= 0.265 or h_draw_high or a_draw_high:
        risk_tags.append("平局分流预警")

    hw_thresh = clamp_float(53.4 + lg_dr_guard + h_trap, 52.5, 60.5)
    aw_thresh = clamp_float(48.8 + lg_dr_guard + a_trap, 47.8, 56.5)

    # Smart tie-break for double-chance (3/1 vs 1/0): only flip razor-thin home edge when away class + underlying form strongly lead
    prefer_away_dc = (
        aw_p > hw_p + 1.0
        or (
            aw_p >= hw_p - 0.9
            and a_ovr >= h_ovr + 1.8
            and (a_tough_away or h_weak_home or (a_sot_dom - h_sot_dom >= 0.32))
        )
    )

    if hw_p >= max(dr_p, aw_p) and hw_p >= hw_thresh:
        pick_code = "3"
        pick_label = "主胜"
        confidence = clamp_float(round(hw_p + (h_ovr - a_ovr) * 0.75), 53, 93)
    elif aw_p >= max(hw_p, dr_p) and aw_p >= aw_thresh:
        pick_code = "0"
        pick_label = "客胜"
        confidence = clamp_float(round(aw_p + (a_ovr - h_ovr) * 0.75), 51, 91)
    elif prefer_away_dc:
        pick_code = "1/0"
        pick_label = "客不败"
        confidence = clamp_float(round((aw_p + dr_p) * 0.83), 56, 87)
    else:
        pick_code = "3/1"
        pick_label = "主不败"
        confidence = clamp_float(round((hw_p + dr_p) * 0.83), 56, 87)

    base_pick = baseline_pred["pickCode"]
    base_hw = round(float(baseline_pred.get("homeWinProb", hw_p)), 1)
    base_dr = round(float(baseline_pred.get("drawProb", dr_p)), 1)
    base_aw = round(float(baseline_pred.get("awayWinProb", aw_p)), 1)
    if frozen_pred_override is not None:
        hw_p = round(float(frozen_pred_override.get("homeWinProb", hw_p)), 1)
        dr_p = round(float(frozen_pred_override.get("drawProb", dr_p)), 1)
        aw_p = round(float(frozen_pred_override.get("awayWinProb", aw_p)), 1)
        pick_code = str(frozen_pred_override.get("pickCode") or pick_code)
        pick_label = str(frozen_pred_override.get("pickLabel") or pick_label)
    correction_reason: str | None = None

    if pick_code != base_pick:
        h_schedule_desc = _format_schedule_phrase(
            match["homeNameZh"], "主队", h_rest, h_prev_comp, h_next, h_next_comp, euro_names
        )
        a_schedule_desc = _format_schedule_phrase(
            match["awayNameZh"], "客队", a_rest, a_prev_comp, a_next, a_next_comp, euro_names
        )
        correction_reason = build_human_correction_reason(
            home_name=match["homeNameZh"],
            away_name=match["awayNameZh"],
            league_name=match["leagueName"],
            base_pick=base_pick,
            base_label=str(baseline_pred["pickLabel"]),
            base_hw=base_hw,
            base_dr=base_dr,
            base_aw=base_aw,
            pick_code=pick_code,
            pick_label=pick_label,
            hw_p=hw_p,
            dr_p=dr_p,
            aw_p=aw_p,
            pre_mkt_hw=pre_mkt_hw,
            pre_mkt_dr=pre_mkt_dr,
            pre_mkt_aw=pre_mkt_aw,
            after_mkt_hw=after_mkt_hw,
            after_mkt_dr=after_mkt_dr,
            after_mkt_aw=after_mkt_aw,
            use_market=use_market,
            imp_h=float(imp_h),
            imp_d=float(imp_d),
            imp_a=float(imp_a),
            mv_level=mv_level,
            p_shift=p_shift,
            steam_side=steam_side,
            fade_side=fade_side,
            h_ovr=h_ovr,
            a_ovr=a_ovr,
            away_giant_tilt=away_giant_tilt,
            h_perf=h_perf,
            a_perf=a_perf,
            h_mem_n=int(home_mem.get("n", 0)),
            a_mem_n=int(away_mem.get("n", 0)),
            team_perf_tilt=team_perf_tilt,
            look_tilt=look_tilt,
            obs_dr=obs_dr,
            dr_scale=dr_scale,
            lg_dr_guard=lg_dr_guard,
            h_wasteful=h_wasteful,
            a_wasteful=a_wasteful,
            h_draw_high=h_draw_high,
            a_draw_high=a_draw_high,
            h_draw_rate=h_draw_rate,
            a_draw_rate=a_draw_rate,
            hw_thresh=hw_thresh,
            aw_thresh=aw_thresh,
            h_intel_adj=h_intel_adj,
            a_intel_adj=a_intel_adj,
            h_squad_detail=h_squad_detail,
            a_squad_detail=a_squad_detail,
            h_ol=h_ol,
            a_ol=a_ol,
            h_schedule_desc=h_schedule_desc,
            a_schedule_desc=a_schedule_desc,
            h_heavy_rotation=h_heavy_rotation,
            a_heavy_rotation=a_heavy_rotation,
        )
        if base_pick in ("3", "0") and "/" in pick_code:
            fav_p_now = hw_p if base_pick == "3" else aw_p
            fav_th = hw_thresh if base_pick == "3" else aw_thresh
            pick_change_msg = (
                f"防平加固：原初判【{baseline_pred['pickLabel']}】校准胜率 {fav_p_now:.1f}% "
                f"未达单选安全线({fav_th:.1f}%)，补防平局改为【{pick_label}】"
            )
        else:
            pick_change_msg = (
                f"方向修正：结合伤停、赛程与盘口综合校准，预测由初判【{baseline_pred['pickLabel']}】调整为【{pick_label}】"
            )
        applied_lessons.insert(0, pick_change_msg)

    # 5. Stricter Banker & Market-Trap Filtered Value Edge (incorporating low-block friction, xSOT & away toughness)
    h_bk_fail = int(home_mem.get("banker_fail_cnt", 0))
    a_bk_fail = int(away_mem.get("banker_fail_cnt", 0))
    h_bk_min = 65.5 if (h_bk_fail >= 1 or float(tac_res["trapHome"]) >= 1.4 or a_tough_away) else 63.8
    a_bk_min = 61.5 if (a_bk_fail >= 1 or float(tac_res["trapAway"]) >= 1.2) else 59.5
    is_banker = (
        (
            pick_code == "3"
            and hw_p >= h_bk_min
            and dr_p <= 22.8
            and h_intel_adj > -0.06
            and fade_side != "home"
            and not h_heavy_rotation
            and not h_euro_fatigue
            and not h_weak_home
            and h_sot_dom >= -0.12
        )
        or (
            pick_code == "0"
            and aw_p >= a_bk_min
            and dr_p <= 23.2
            and a_intel_adj > -0.06
            and fade_side != "away"
            and not a_heavy_rotation
            and not a_euro_fatigue
            and a_sot_dom >= -0.12
        )
    )
    if baseline_pred.get("isBanker") and not is_banker:
        applied_lessons.append("历史稳胆防爆冷护栏：检测到翻车隐患，取消本场盲目稳胆标记")

    edges = [
        ("3", "主胜", round(hw_p - float(imp_h), 1), hw_p, 0),
        ("1", "平局", round(dr_p - float(imp_d), 1), dr_p, 1),
        ("0", "客胜", round(aw_p - float(imp_a), 1), aw_p, 2),
    ]
    best_val = max(edges, key=lambda x: x[2])
    idx_odd = best_val[4]
    odd_drift_up = float(odds["euro"]["close"][idx_odd]) - float(odds["euro"]["open"][idx_odd])
    # Suppress value pick if closing odds drifted sharply up (> +0.22) signaling market negative news
    has_value_edge = best_val[2] >= 4.5 and best_val[3] >= 25.0 and odd_drift_up <= 0.22

    # Compose enriched insight text
    base_insight = str(baseline_pred.get("insight") or "").split("；")[0]
    if applied_lessons:
        exp_brief = applied_lessons[0]
        insight = (
            f"{base_insight}；泊松校准预期进球 {cal_h_xg:.2f}:{cal_a_xg:.2f}，首选【{pick_label}】。"
            f"（经验校准：{exp_brief}）"
        )
    else:
        val_tail = (
            f"模型{best_val[1]}概率较市场高出 +{best_val[2]}%，具博弈价值。"
            if has_value_edge
            else f"经验校准预期进球 {cal_h_xg:.2f}:{cal_a_xg:.2f}，首选【{pick_label}】。"
        )
        insight = f"{base_insight}；{val_tail}"

    result_pred: dict[str, Any] = {
        "homeXg": cal_h_xg,
        "awayXg": cal_a_xg,
        "homeWinProb": hw_p,
        "drawProb": dr_p,
        "awayWinProb": aw_p,
        "over25Prob": probs["over25Prob"],
        "bttsProb": probs["bttsProb"],
        "pickCode": pick_code,
        "pickLabel": pick_label,
        "confidence": int(confidence),
        "isBanker": is_banker,
        "valuePick": best_val[0] if has_value_edge else None,
        "valueLabel": best_val[1] if has_value_edge else None,
        "valueEdgePct": best_val[2] if has_value_edge else 0.0,
        "topScores": probs["topScores"],
        "insight": insight,
        "baselinePickCode": base_pick,
        "baselinePickLabel": baseline_pred["pickLabel"],
        "appliedExperiences": applied_lessons[:5],
        "riskTags": list(dict.fromkeys(risk_tags))[:5],
        "marketWeightUsed": market_weight_used,
        "lineupAdjusted": lineup_adjusted,
        "deepFactors": {
            "homeFormation": tac_res["homeFormation"],
            "awayFormation": tac_res["awayFormation"],
            "homePostureZh": tac_res["homePostureZh"],
            "awayPostureZh": tac_res["awayPostureZh"],
            "tacticalSummaryZh": tac_res["summaryZh"],
            "tacticalTag": tac_res["tag"],
            "homeVenueWinPct": round(h_home_win_rate * 100.0, 1) if h_home_n > 0 else None,
            "awayVenueUnbeatenPct": round(a_away_unbeaten_rate * 100.0, 1) if a_away_n > 0 else None,
            "homeSotDominance": round(h_sot_dom, 2),
            "awaySotDominance": round(a_sot_dom, 2),
            "homeStakeZh": stakes_res["homeStakeZh"],
            "awayStakeZh": stakes_res["awayStakeZh"],
            "stakesSummaryZh": stakes_res["summaryZh"],
            "weather": (
                {
                    "tempC": weather_meta["tempC"],
                    "precipMm": weather_meta["precipMm"],
                    "windKmh": weather_meta["windKmh"],
                    "conditionZh": weather_meta["conditionZh"],
                    "impactZh": weather_meta["impactZh"],
                }
                if weather_meta
                else None
            ),
        },
    }
    if correction_reason:
        result_pred["correctionReason"] = correction_reason
        result_pred["baselineProbs"] = [base_hw, base_dr, base_aw]
    return result_pred


def evaluate_completed_match_vs_ai(
    match: dict[str, Any],
    evaluated_pred: dict[str, Any],
    baseline_pred: dict[str, Any],
    home_club: dict[str, Any],
    away_club: dict[str, Any],
    league_mem_before: dict[str, Any],
    home_mem_before: dict[str, Any],
    away_mem_before: dict[str, Any],
    snapshot_source: str = "walk_forward",
    prematch_intel: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Compares AI pre-match analysis (`evaluated_pred`) against actual match reality across all 6 dimensions,
    grades discrepancy severity, diagnoses concrete root causes, and extracts an actionable lesson.
    """
    hs = int(match.get("homeScore") or 0)
    as_ = int(match.get("awayScore") or 0)
    ht_h = int(match.get("htHomeScore") or 0)
    ht_a = int(match.get("htAwayScore") or 0)
    settlement = match.get("settlement") or {}
    rc = settlement.get("resultCode") or ("3" if hs > as_ else ("1" if hs == as_ else "0"))
    actual_label = RESULT_LABELS.get(rc, "平局")
    actual_score = f"{hs}-{as_}"
    total_goals = hs + as_
    actual_btts = hs >= 1 and as_ >= 1

    pick_code = str(evaluated_pred.get("pickCode") or "3/1")
    pick_label = str(evaluated_pred.get("pickLabel") or PICK_LABELS.get(pick_code, pick_code))
    is_banker = bool(evaluated_pred.get("isBanker"))
    confidence = int(evaluated_pred.get("confidence") or 55)

    hit_primary = is_pick_hit(pick_code, rc)
    base_hit_primary = is_pick_hit(str(baseline_pred.get("pickCode") or "3/1"), rc)

    if hit_primary:
        primary_verdict = "hedged_hit" if "/" in pick_code else "hit"
    else:
        primary_verdict = "banker_upset" if is_banker else "miss"

    hw_p = float(evaluated_pred.get("homeWinProb", 33.3))
    dr_p = float(evaluated_pred.get("drawProb", 33.3))
    aw_p = float(evaluated_pred.get("awayWinProb", 33.4))
    assigned_prob = hw_p if rc == "3" else (dr_p if rc == "1" else aw_p)
    brier = compute_brier_3way(evaluated_pred, rc)
    base_brier = compute_brier_3way(baseline_pred, rc)

    # Goals, xG, O/U 2.5 & BTTS comparison
    h_xg = float(evaluated_pred.get("homeXg", 1.4))
    a_xg = float(evaluated_pred.get("awayXg", 1.1))
    tot_xg = round(h_xg + a_xg, 2)
    xg_error = round(total_goals - tot_xg, 2)
    over25_prob = float(evaluated_pred.get("over25Prob", 50.0))
    pred_over25 = over25_prob >= 50.0
    actual_over25 = total_goals >= 3
    ou_hit = pred_over25 == actual_over25

    btts_prob = float(evaluated_pred.get("bttsProb", 50.0))
    btts_hit = (btts_prob >= 50.0) == actual_btts

    # Asian Handicap tendency comparison
    odds = match.get("odds") or {}
    ah_line = float(((odds.get("asian") or {}).get("closeLine")) or 0.0)
    ah_line_zh = str(((odds.get("asian") or {}).get("closeLineZh")) or "平手")
    ah_res = str(settlement.get("asianResult") or "push")
    pred_ah_side = "home" if (h_xg - a_xg + ah_line) >= 0.0 else "away"
    if ah_res == "push":
        ah_hit: bool | None = None
    else:
        ah_hit = (pred_ah_side == "home" and ah_res == "win") or (pred_ah_side == "away" and ah_res == "loss")

    # Exact score Top-6 comparison
    top_scores = evaluated_pred.get("topScores") or []
    exact_rank: int | None = None
    for idx, sc_item in enumerate(top_scores, start=1):
        if sc_item.get("score") == actual_score:
            exact_rank = idx
            break

    # Value pick comparison
    val_pick = evaluated_pred.get("valuePick")
    val_edge = float(evaluated_pred.get("valueEdgePct") or 0.0)
    if val_pick:
        val_verdict = "value_hit" if val_pick == rc else "value_trap"
    else:
        val_verdict = "none"

    # Compute 0-100 AI Alignment Score & Discrepancy Level
    score_pts = 0.0
    if hit_primary:
        score_pts += 46.0 if "/" not in pick_code else 38.0
    score_pts += clamp_float(assigned_prob * 0.42, 0.0, 24.0)
    if ou_hit:
        score_pts += 12.0
    if btts_hit:
        score_pts += 6.0
    if exact_rank == 1:
        score_pts += 14.0
    elif exact_rank is not None and exact_rank <= 3:
        score_pts += 10.0
    elif exact_rank is not None:
        score_pts += 6.0
    score_pts -= min(14.0, abs(xg_error) * 3.5)
    alignment_score = int(round(clamp_float(score_pts, 4.0, 99.0)))

    if not hit_primary:
        if is_banker or assigned_prob < 22.0:
            discrepancy_level = "upset"
        else:
            discrepancy_level = "major"
    else:
        if not ou_hit and abs(xg_error) >= 1.65:
            discrepancy_level = "minor"
        elif val_verdict == "value_trap":
            discrepancy_level = "minor"
        else:
            discrepancy_level = "exact"

    # Root-Cause Forensic Diagnosis using actual match events, stats, schedule & squad context
    causes: list[dict[str, Any]] = []
    fav_side = "home" if ("3" in pick_code and "0" not in pick_code) else (
        "away" if ("0" in pick_code and "3" not in pick_code) else ("home" if hw_p >= aw_p else "away")
    )
    fav_name = match["homeNameZh"] if fav_side == "home" else match["awayNameZh"]
    opp_name = match["awayNameZh"] if fav_side == "home" else match["homeNameZh"]
    fav_goals = hs if fav_side == "home" else as_
    opp_goals = as_ if fav_side == "home" else hs
    fav_rc = int(match.get("homeRedCards", 0)) if fav_side == "home" else int(match.get("awayRedCards", 0))
    opp_rc = int(match.get("awayRedCards", 0)) if fav_side == "home" else int(match.get("homeRedCards", 0))

    stats = match.get("stats") or {}
    poss = stats.get("possession") or [50.0, 50.0]
    shots = stats.get("shots") or [10, 10]
    sot = stats.get("shotsOnTarget") or [3, 3]
    fav_poss = float(poss[0] if fav_side == "home" else poss[1])
    fav_shots = int(shots[0] if fav_side == "home" else shots[1])
    opp_shots = int(shots[1] if fav_side == "home" else shots[0])
    fav_sot = int(sot[0] if fav_side == "home" else sot[1])
    opp_sot = int(sot[1] if fav_side == "home" else sot[0])

    events = match.get("events") or []

    def add_cause(code: str, evidence: str, weight: float) -> None:
        meta = ERROR_CAUSE_CATALOG[code]
        causes.append(
            {
                "code": code,
                "label": meta["label"],
                "category": meta["category"],
                "evidence": evidence,
                "weight": round(weight, 2),
            }
        )

    if not hit_primary:
        # 1. Red card disruption
        if fav_rc > 0:
            rc_evs = [e for e in events if e.get("type") == "red" and e.get("side") == fav_side]
            ev_desc = (
                f"{rc_evs[0].get('minute', '')} {rc_evs[0].get('playerName', '')}染红"
                if rc_evs
                else f"全场吃到 {fav_rc} 张红牌"
            )
            add_cause(
                "red_card_disruption",
                f"AI看好方{fav_name}遭遇红牌减员（{ev_desc}），人数劣势直接破坏赛前战术与泊松模型均衡假设。",
                0.95,
            )

        # 2. Dominance but wasteful finishing (得势不得分)
        if (fav_shots >= opp_shots + 5 or (fav_poss >= 58.0 and fav_shots >= 14)) and fav_goals <= 1:
            add_cause(
                "finishing_wastefulness",
                f"{fav_name}控球率 {fav_poss:.0f}%、射门 {fav_shots}:{opp_shots}（射正 {fav_sot}:{opp_sot}）场面占优，但仅入 {fav_goals} 球，终结转化率严重低于预期 xG。",
                0.88,
            )

        # 3. Clinical counter-attack, defensive collapse, or penalty / own-goal swing
        opp_pens = [e for e in events if e.get("type") == "penalty" and e.get("side") != fav_side]
        # Note: in ESPN details, own_goal `side` is the scoring/benefiting team!
        opp_ogs = [e for e in events if e.get("type") == "own_goal" and e.get("side") != fav_side]
        opp_xg_val = a_xg if fav_side == "home" else h_xg
        ht_fav_g = ht_h if fav_side == "home" else ht_a
        ht_opp_g = ht_a if fav_side == "home" else ht_h
        defensive_meltdown = opp_goals >= 3 and (opp_goals - opp_xg_val >= 1.6)
        second_half_reversal = ht_fav_g > ht_opp_g and fav_goals < opp_goals
        if (opp_shots <= 8 and opp_goals >= 2) or opp_pens or opp_ogs or defensive_meltdown or second_half_reversal:
            extra_bits: list[str] = []
            if second_half_reversal:
                extra_bits.append(f"半场 {ht_h}:{ht_a} 领先形势下下半场防线崩盘遭逆转")
            if defensive_meltdown:
                extra_bits.append(f"全场被射正 {opp_sot} 次狂丢 {opp_goals} 球(远超对手预期 {opp_xg_val:.2f} xG)")
            elif opp_shots <= 8 and opp_goals >= 2:
                extra_bits.append(f"{opp_name}仅 {opp_shots} 次射门({opp_sot}射正)便高效攻入 {opp_goals} 球")
            if opp_pens:
                extra_bits.append(f"{opp_pens[0].get('minute', '')}送出点球")
            if opp_ogs:
                extra_bits.append(f"{opp_ogs[0].get('minute', '')}出现乌龙球失误")
            add_cause(
                "clinical_counter_setpiece",
                f"{fav_name}防线容错失守：{'，'.join(extra_bits)}，导致实际失球远超常态防守模型。",
                0.85,
            )

        # 4. Draw underestimation on naked single pick
        if rc == "1" and pick_code in ("3", "0"):
            lg_n = max(1, int(league_mem_before.get("n", 0)))
            lg_dr_pct = round(float(league_mem_before.get("draws", 0)) / lg_n * 100.0, 1) if int(league_mem_before.get("n", 0)) >= 8 else 24.5
            add_cause(
                "draw_underestimation",
                f"AI单博【{pick_label}】(置信 {confidence}% / 平局概率仅给 {dr_p:.1f}%)，低估了{match['leagueName']}(平局率 {lg_dr_pct}%)胶着对局的平局粘性，未做双选防平。",
                0.86,
            )

        # 5. Away giant underestimated due to home advantage bonus
        h_ovr = float(home_club.get("avgSquadOvr") or 78.0)
        a_ovr = float(away_club.get("avgSquadOvr") or 78.0)
        if rc == "0" and pick_code in ("3", "3/1") and a_ovr >= h_ovr + 1.2:
            add_cause(
                "away_strength_underestimated",
                f"客队{match['awayNameZh']}阵容均评({a_ovr:.1f})高于主队({h_ovr:.1f})，模型赋予主队静态主场加成过高，低估了强队客战硬实力。",
                0.84,
            )

        # 6. Paper OVR over-reliance vs Dark-horse underestimation
        fav_ovr = h_ovr if fav_side == "home" else a_ovr
        opp_ovr = a_ovr if fav_side == "home" else h_ovr
        fav_mem = home_mem_before if fav_side == "home" else away_mem_before
        opp_mem = away_mem_before if fav_side == "home" else home_mem_before
        if fav_ovr - opp_ovr >= 2.2 and fav_rc == 0:
            add_cause(
                "paper_ovr_overreliance",
                f"{fav_name}纸面均评领先 +{fav_ovr - opp_ovr:.1f} 点（{fav_ovr:.1f} vs {opp_ovr:.1f}），模型过度依赖FIFA底盘评分而低估其临场状态波动。",
                0.78,
            )
        if int(opp_mem.get("n", 0)) >= 5 and float(opp_mem.get("pts_vs_exp", 0.0)) >= 0.18:
            add_cause(
                "dark_horse_underestimation",
                f"{opp_name}本季实际抢分效率持续跑赢纸面总评，模型对其黑马对抗韧性估计不足。",
                0.74,
            )

        # 7. Venue split divergence
        if fav_side == "away" and int(away_mem_before.get("away_n", 0)) >= 3:
            aw_win_rate = int(away_mem_before.get("away_wins", 0)) / max(1, int(away_mem_before.get("away_n", 1)))
            if aw_win_rate <= 0.34:
                add_cause(
                    "venue_split_divergence",
                    f"{fav_name}此前客场胜率仅 {aw_win_rate*100:.0f}%，主客场战力落差明显，客战攻坚稳定性不足。",
                    0.72,
                )
        elif fav_side == "home" and int(home_mem_before.get("home_n", 0)) >= 3:
            hm_win_rate = int(home_mem_before.get("home_wins", 0)) / max(1, int(home_mem_before.get("home_n", 1)))
            if hm_win_rate <= 0.35:
                add_cause(
                    "venue_split_divergence",
                    f"{fav_name}本季主场胜率偏低({hm_win_rate*100:.0f}%)，主场抢分能力未达传统主场优势预期。",
                    0.70,
                )

        # 7b. Tactical low-block frustration (possession favorite stifled by low-block counter/draw)
        if fav_poss >= 56.0 and fav_goals <= 1 and opp_shots <= 10 and fav_rc == 0:
            add_cause(
                "tactical_lowblock_counter",
                f"{fav_name}控球率达 {fav_poss:.0f}% 主导进攻，但受制于{opp_name}紧凑低位防反体系（对手仅 {opp_shots} 射门即拿分），阵地战破密防效率受限。",
                0.75,
            )
        sc = match.get("scheduleContext") or {}
        fav_rest = sc.get("homeRestDays") if fav_side == "home" else sc.get("awayRestDays")
        fav_next_gap = sc.get("homeNextGapDays") if fav_side == "home" else sc.get("awayNextGapDays")
        fav_next_opp = sc.get("homeNextOpponent") if fav_side == "home" else sc.get("awayNextOpponent")
        if (fav_rest is not None and fav_rest <= 3) or (fav_next_gap is not None and fav_next_gap <= 4):
            sched_bits: list[str] = []
            if fav_rest is not None and fav_rest <= 3:
                sched_bits.append(f"距上战仅休整 {fav_rest} 天体能承压")
            if fav_next_gap is not None and fav_next_gap <= 4:
                sched_bits.append(f"{fav_next_gap}天后即{fav_next_opp or '迎来下轮赛事'}存在分心留力")
            ht_fav = ht_h if fav_side == "home" else ht_a
            ht_opp = ht_a if fav_side == "home" else ht_h
            if ht_fav >= ht_opp and fav_goals <= opp_goals:
                sched_bits.append(f"半场 {ht_h}:{ht_a} 下半场体能下降失势")
            add_cause(
                "schedule_fatigue_lookahead",
                f"{fav_name}{'，'.join(sched_bits)}，赛程密集度对临场跑动与专注度的冲击超出模型预设。",
                0.76,
            )

        # 9. Squad injuries, suspensions, or locker-room turmoil
        # STRICT ZERO-LEAKAGE: only use pre-kickoff frozen `prematchIntel`, NEVER current-week `weeklyIntel` on old matches!
        if isinstance(prematch_intel, dict):
            if fav_side == "home":
                miss_cnt = int(prematch_intel.get("homeInjured", 0)) + int(prematch_intel.get("homeSuspended", 0))
                conf_sev = str(prematch_intel.get("homeConflict") or "none")
            else:
                miss_cnt = int(prematch_intel.get("awayInjured", 0)) + int(prematch_intel.get("awaySuspended", 0))
                conf_sev = str(prematch_intel.get("awayConflict") or "none")
            if miss_cnt >= 4 or conf_sev in ("tension", "conflict"):
                intel_bits: list[str] = []
                if miss_cnt >= 4:
                    intel_bits.append(f"赛前冻结伤停达 {miss_cnt} 人削弱轮换深度")
                if conf_sev in ("tension", "conflict"):
                    intel_bits.append("赛前存在更衣室/帅位风波预警")
                add_cause(
                    "injury_conflict_impact",
                    f"{fav_name}{'且'.join(intel_bits)}，非满血状态下实战战力打折。",
                    0.73,
                )

    # 10. Value trap / market divergence check (applies even if 1X2 hedged hit or miss)
    if val_verdict == "value_trap":
        v_lbl = evaluated_pred.get("valueLabel") or RESULT_LABELS.get(str(val_pick), "")
        add_cause(
            "market_odds_trap",
            f"模型判断【{v_lbl}】存在 +{val_edge:.1f}% 价值偏差，但实际打出【{actual_label}】，属于市场指数已提前消化不利因素的「伪价值冷门陷阱」。",
            0.68,
        )

    # 11. Goal tempo / Over-Under mismatch (applies to major misses AND minor score discrepancies!)
    if not ou_hit and abs(xg_error) >= 1.35:
        if actual_over25:
            rc_note = f"（含全场 {fav_rc + opp_rc} 张红牌导致防线失衡）" if (fav_rc + opp_rc) > 0 else ""
            add_cause(
                "goal_tempo_mismatch",
                f"模型预期总进球 {tot_xg:.2f} 球(大球率 {over25_prob:.1f}%)倾向小球，实际打出 {actual_score} 共 {total_goals} 球开放大球{rc_note}。",
                0.66,
            )
        else:
            add_cause(
                "goal_tempo_mismatch",
                f"模型预期总进球 {tot_xg:.2f} 球(大球率 {over25_prob:.1f}%)倾向大球，实际双方射正仅 {sot[0]}:{sot[1]} 打出 {actual_score} 闷战小球。",
                0.66,
            )

    # Fallback cause if it was a razor-thin statistical toss-up miss without extreme telemetry
    if not causes and discrepancy_level != "exact":
        add_cause(
            "draw_underestimation" if rc == "1" else "clinical_counter_setpiece",
            f"双方预期进球({h_xg:.2f}:{a_xg:.2f})与场面射门({shots[0]}:{shots[1]})高度接近，胜负处于泊松随机波动边界，关键机会把握决定走向。",
            0.55,
        )

    causes.sort(key=lambda c: -c["weight"])
    top_causes = causes[:3]

    # Build human-readable Chinese Root-Cause Summary & Actionable Lesson
    if discrepancy_level == "exact":
        exact_bit = f"，且精准命中 Top{exact_rank} 波胆({actual_score})" if exact_rank else ""
        ou_bit = "、大小球节奏一致" if ou_hit else ""
        root_summary = (
            f"AI 赛前推荐【{pick_label}】(置信 {confidence}%) 与当天实况 {actual_score}（{actual_label}）完全吻合"
            f"{ou_bit}{exact_bit}，场面射门 {shots[0]}:{shots[1]} 符合战力推演。"
        )
        extracted_lesson = (
            f"正向验证：{match['homeNameZh']} vs {match['awayNameZh']} 战力差与泊松进球预期校准有效，维持当前特征权重。"
        )
    elif discrepancy_level == "minor":
        cause_text = "；".join(f"({i+1}) {c['evidence']}" for i, c in enumerate(top_causes))
        root_summary = (
            f"AI 胜平负主推【{pick_label}】命中实况 {actual_score}（{actual_label}），但细分维度存在局部出入：{cause_text}"
        )
        primary_rule = ERROR_CAUSE_CATALOG[top_causes[0]["code"]]["ruleTemplate"] if top_causes else ""
        extracted_lesson = f"局部修正经验：{primary_rule}"
    else:
        cause_text = "；".join(f"({i+1}) {c['evidence']}" for i, c in enumerate(top_causes))
        banker_tag = "【稳胆翻车预警】" if is_banker else ""
        root_summary = (
            f"{banker_tag}AI 赛前推荐【{pick_label}】(置信 {confidence}%，预期 {h_xg:.2f}:{a_xg:.2f})，"
            f"实际完场 {actual_score}（{actual_label}，半场 {ht_h}:{ht_a}）。错因总结：{cause_text}"
        )
        rule_texts = [ERROR_CAUSE_CATALOG[c["code"]]["ruleTemplate"] for c in top_causes[:2]]
        extracted_lesson = f"后续纠偏经验 ({match['leagueName']} / {fav_name})：{' '.join(rule_texts)}"

    return {
        "matchId": match["id"],
        "issueCode": match["issueCode"],
        "dateBj": match["dateBj"],
        "timeBj": match["timeBj"],
        "leagueId": match["leagueId"],
        "leagueName": match["leagueName"],
        "roundLabel": match["roundLabel"],
        "homeClubId": match["homeClubId"],
        "homeNameZh": match["homeNameZh"],
        "awayClubId": match["awayClubId"],
        "awayNameZh": match["awayNameZh"],
        "snapshotSource": snapshot_source,
        "actual": {
            "homeScore": hs,
            "awayScore": as_,
            "htHomeScore": ht_h,
            "htAwayScore": ht_a,
            "scoreText": actual_score,
            "resultCode": rc,
            "resultLabel": actual_label,
            "totalGoals": total_goals,
            "over25": actual_over25,
            "btts": actual_btts,
            "asianResult": ah_res,
            "ouResult": settlement.get("ouResult") or "push",
            "homeRedCards": int(match.get("homeRedCards", 0)),
            "awayRedCards": int(match.get("awayRedCards", 0)),
            "shots": [int(shots[0]), int(shots[1])],
            "shotsOnTarget": [int(sot[0]), int(sot[1])],
            "possession": [round(float(poss[0]), 1), round(float(poss[1]), 1)],
        },
        "predicted": {
            "pickCode": pick_code,
            "pickLabel": pick_label,
            "confidence": confidence,
            "isBanker": is_banker,
            "homeXg": h_xg,
            "awayXg": a_xg,
            "totalXg": tot_xg,
            "homeWinProb": hw_p,
            "drawProb": dr_p,
            "awayWinProb": aw_p,
            "over25Prob": over25_prob,
            "bttsProb": btts_prob,
            "asianLine": ah_line,
            "asianLineZh": ah_line_zh,
            "valuePick": val_pick,
            "valueLabel": evaluated_pred.get("valueLabel"),
            "valueEdgePct": val_edge,
            "topScore": top_scores[0]["score"] if top_scores else "1-1",
            "baselinePickCode": baseline_pred["pickCode"],
            "baselinePickLabel": baseline_pred["pickLabel"],
            "predictedAt": evaluated_pred.get("predictedAt"),
            **(
                {"correctionReason": evaluated_pred["correctionReason"]}
                if evaluated_pred.get("correctionReason")
                else {}
            ),
        },
        "comparison": {
            "primaryHit": hit_primary,
            "baselinePrimaryHit": base_hit_primary,
            "fixedBaselineError": (not base_hit_primary) and hit_primary,
            "primaryVerdict": primary_verdict,
            "assignedProbPct": round(assigned_prob, 1),
            "brierScore": brier,
            "baselineBrierScore": base_brier,
            "xgDiff": xg_error,
            "ouHit": ou_hit,
            "bttsHit": btts_hit,
            "ahHit": ah_hit,
            "exactScoreRank": exact_rank,
            "valueVerdict": val_verdict,
            "alignmentScore": alignment_score,
            "discrepancyLevel": discrepancy_level,
        },
        "errorCauses": top_causes,
        "rootCauseSummary": root_summary,
        "extractedLesson": extracted_lesson,
    }


def run_closed_loop_review_and_calibration(
    final_matches: list[dict[str, Any]],
    club_map: dict[str, Any],
    cards_by_club: dict[str, list[dict[str, Any]]],
    leagues_meta: list[dict[str, Any]],
    output_dir: Path,
    historical_club_maps: dict[str, dict[str, Any]] | None = None,
    weather_cache_dir: Path | None = None,
    allow_weather_network: bool = False,
) -> dict[str, Any]:
    """
    Executes the full closed-loop AI evaluation & calibration pipeline:
    1. Restores any frozen pre-match snapshots (preserving pre-kickoff sportsbook odds & AI predictions).
    2. Walks chronologically matchday-by-matchday across all completed (`post`) matches:
       - Evaluates & compares AI analysis vs actual matchday reality,
       - Summarizes root causes for every discrepancy,
       - Updates online league & club experience memory ONLY after each matchday concludes.
    3. Applies the accumulated experience bank + live weeklyIntel + sportsbook calibration to all
       upcoming (`pre` / `in`) matches and freezes their pre-match snapshots.
    4. Writes `public/data/ai_review_ledger.json` and returns summary metadata.
    """
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    existing_ledger = load_existing_review_ledger(output_dir)
    saved_snapshots: dict[str, Any] = dict(existing_ledger.get("prematchSnapshots") or {})

    # Separate completed vs upcoming/in-progress matches
    post_matches = sorted(
        [m for m in final_matches if m["status"] == "post" and m.get("settlement")],
        key=lambda m: (m["dateBj"], m["kickoffUtc"], m["id"]),
    )
    active_matches = [m for m in final_matches if m["status"] in ("pre", "in")]

    by_date: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for m in post_matches:
        by_date[m["dateBj"]].append(m)

    # Online Experience Memory Bank (strictly chronological!)
    league_mem: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "n": 0,
            "tot_g": 0.0,
            "tot_xg": 0.0,
            "tot_hg": 0.0,
            "tot_hxg": 0.0,
            "tot_ag": 0.0,
            "tot_axg": 0.0,
            "draws": 0,
            "pred_dr": 0.0,
            "base_err": 0,
            "cal_err": 0,
            "base_ou_hit": 0,
            "cal_ou_hit": 0,
        }
    )

    club_mem: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "n": 0,
            "hits": 0,
            "misses": 0,
            "draw_cnt": 0,
            "wasteful_cnt": 0,
            "banker_fail_cnt": 0,
            "red_cards": 0,
            "yellow_cards": 0,
            "goal_pace_res": 0.0,
            "pts_vs_exp": 0.0,
            "home_n": 0,
            "home_wins": 0,
            "home_draws": 0,
            "home_pts_res": 0.0,
            "away_n": 0,
            "away_wins": 0,
            "away_draws": 0,
            "away_pts_res": 0.0,
            "sot_dom_ewma": 0.0,
            "sot_luck_ewma": 0.0,
            "formation_counter": Counter(),
            "cause_counter": Counter(),
        }
    )

    # Strictly causal chronological league tables & H2H records (updated ONLY after each matchday!)
    causal_tables: dict[str, dict[str, dict[str, int]]] = defaultdict(
        lambda: defaultdict(lambda: {"played": 0, "pts": 0, "gd": 0, "gf": 0})
    )
    h2h_mem: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    hist_formations = load_historical_match_formations(output_dir)
    coach_style_map = load_coach_style_map(output_dir.parent.parent)

    all_reviews: list[dict[str, Any]] = []
    daily_summaries: list[dict[str, Any]] = []

    # Walk-forward validation accumulators (overall evaluated predictions)
    wf = {
        "total": 0,
        "base_err": 0,
        "cal_err": 0,
        "base_single_n": 0,
        "base_single_hit": 0,
        "cal_single_n": 0,
        "cal_single_hit": 0,
        "base_brier": 0.0,
        "cal_brier": 0.0,
        "base_ou_hit": 0,
        "cal_ou_hit": 0,
        "base_banker_n": 0,
        "base_banker_err": 0,
        "cal_banker_n": 0,
        "cal_banker_err": 0,
        "exact_top6_hit": 0,
        "fixed_errors_count": 0,
    }

    # Dedicated strictly-pre-kickoff LIVE FROZEN validation accumulators (zero backtest mixing!)
    fl = {
        "total": 0,
        "hits": 0,
        "misses": 0,
        "single_n": 0,
        "single_hit": 0,
        "brier": 0.0,
        "ou_hit": 0,
        "banker_n": 0,
        "banker_err": 0,
        "exact_top6_hit": 0,
        "first_date": None,
        "last_date": None,
    }
    bt_total = 0
    bt_err = 0

    hist_month_keys = sorted(
        k for k in (historical_club_maps or {}).keys() if k != "__base__"
    )

    def get_prematch_club(cid: str, match_month: str, fallback_name: str) -> dict[str, Any]:
        if historical_club_maps:
            prior = [mk for mk in hist_month_keys if mk < match_month]
            mkey = prior[-1] if prior else "__base__"
            cmap = historical_club_maps.get(mkey) or historical_club_maps.get("__base__") or {}
            if cid in cmap:
                return cmap[cid]
        return club_map.get(cid) or {"id": cid, "nameZh": fallback_name, "avgSquadOvr": 78}

    rolling_buckets: list[dict[str, Any]] = []
    bucket_buf: list[tuple[str, bool, bool]] = []

    for date_bj in sorted(by_date.keys()):
        day_list = by_date[date_bj]
        day_pending: list[tuple[dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any]]] = []
        day_reviews: list[dict[str, Any]] = []

        for m in day_list:
            mid = m["id"]
            lid = m["leagueId"]
            h_cid = m["homeClubId"]
            a_cid = m["awayClubId"]
            h_club = get_prematch_club(h_cid, m["month"], m["homeNameZh"])
            a_club = get_prematch_club(a_cid, m["month"], m["awayNameZh"])

            baseline_pred = dict(m["prediction"])
            snap = saved_snapshots.get(mid)

            # Restore frozen pre-match sportsbook odds if ESPN stripped them after match completion!
            if snap and isinstance(snap.get("odds"), dict):
                snap_ts_check = (snap.get("prediction") or {}).get("predictedAt") or snap.get("capturedAt")
                if is_strictly_pre_kickoff(snap_ts_check, m.get("kickoffUtc")):
                    if m["odds"].get("source") != "espn_sportsbook" and snap["odds"].get("source") == "espn_sportsbook":
                        m["odds"] = snap["odds"]

            # Compute walk-forward experience-calibrated pre-match prediction using ONLY prior matchdays & prior month OVR
            pair_key = (min(h_cid, a_cid), max(h_cid, a_cid))
            cal_pred = calibrate_prediction_with_experience(
                match=m,
                baseline_pred=baseline_pred,
                odds=m["odds"],
                league_mem=league_mem[lid],
                home_mem=club_mem[h_cid],
                away_mem=club_mem[a_cid],
                home_club=h_club,
                away_club=a_club,
                home_players=cards_by_club.get(h_cid, []),
                away_players=cards_by_club.get(a_cid, []),
                use_live_context=False,
                causal_league_table=causal_tables[lid],
                coach_style_map=coach_style_map,
                h2h_records=h2h_mem.get(pair_key),
            )

            snap_pred = snap.get("prediction") if isinstance(snap, dict) else None
            snap_ts = (
                (snap_pred.get("predictedAt") if isinstance(snap_pred, dict) else None)
                or (snap.get("capturedAt") if isinstance(snap, dict) else None)
            )
            snap_prematch_intel: dict[str, Any] | None = None
            if isinstance(snap_pred, dict) and is_strictly_pre_kickoff(snap_ts, m.get("kickoffUtc")):
                eval_pred = dict(snap_pred)
                eval_pred["predictedAt"] = snap_ts
                eval_pred["predictionStage"] = (
                    "official_lineup" if eval_pred.get("lineupAdjusted") else "frozen_prematch"
                )
                snap_src = "frozen_prematch"
                if isinstance(snap.get("prematchIntel"), dict):
                    snap_prematch_intel = snap["prematchIntel"]
            else:
                eval_pred = dict(cal_pred)
                # Walk-forward historical replay has NO authentic pre-kickoff timestamp;
                # never stamp a post-match run time onto an already-finished match!
                eval_pred["predictedAt"] = None
                eval_pred["predictionStage"] = "walk_forward"
                snap_src = "walk_forward"

            # Attach the authentic pre-match evaluated prediction onto the match item
            m["prediction"] = eval_pred

            review = evaluate_completed_match_vs_ai(
                match=m,
                evaluated_pred=eval_pred,
                baseline_pred=baseline_pred,
                home_club=h_club,
                away_club=a_club,
                league_mem_before=league_mem[lid],
                home_mem_before=club_mem[h_cid],
                away_mem_before=club_mem[a_cid],
                snapshot_source=snap_src,
                prematch_intel=snap_prematch_intel,
            )
            all_reviews.append(review)
            day_reviews.append(review)

            # Honest accounting: score `eval_pred` (real frozen prediction when available, leak-free walk_forward otherwise)
            rc = review["actual"]["resultCode"]
            hs = review["actual"]["homeScore"]
            as_ = review["actual"]["awayScore"]
            wf["total"] += 1

            b_hit = is_pick_hit(baseline_pred["pickCode"], rc)
            e_hit = is_pick_hit(eval_pred["pickCode"], rc)
            if not b_hit:
                wf["base_err"] += 1
                league_mem[lid]["base_err"] += 1
            if not e_hit:
                wf["cal_err"] += 1
                league_mem[lid]["cal_err"] += 1
            if (not b_hit) and e_hit:
                wf["fixed_errors_count"] += 1

            if "/" not in baseline_pred["pickCode"]:
                wf["base_single_n"] += 1
                if b_hit:
                    wf["base_single_hit"] += 1
            if "/" not in eval_pred["pickCode"]:
                wf["cal_single_n"] += 1
                if e_hit:
                    wf["cal_single_hit"] += 1

            wf["base_brier"] += compute_brier_3way(baseline_pred, rc)
            e_brier = compute_brier_3way(eval_pred, rc)
            wf["cal_brier"] += e_brier

            b_ou = (float(baseline_pred["over25Prob"]) >= 50.0) == (hs + as_ >= 3)
            e_ou = (float(eval_pred["over25Prob"]) >= 50.0) == (hs + as_ >= 3)
            if b_ou:
                wf["base_ou_hit"] += 1
                league_mem[lid]["base_ou_hit"] += 1
            if e_ou:
                wf["cal_ou_hit"] += 1
                league_mem[lid]["cal_ou_hit"] += 1

            if baseline_pred.get("isBanker"):
                wf["base_banker_n"] += 1
                if not b_hit:
                    wf["base_banker_err"] += 1
            if eval_pred.get("isBanker"):
                wf["cal_banker_n"] += 1
                if not e_hit:
                    wf["cal_banker_err"] += 1

            if review["comparison"]["exactScoreRank"] is not None:
                wf["exact_top6_hit"] += 1

            if snap_src == "frozen_prematch":
                fl["total"] += 1
                if e_hit:
                    fl["hits"] += 1
                else:
                    fl["misses"] += 1
                if "/" not in eval_pred["pickCode"]:
                    fl["single_n"] += 1
                    if e_hit:
                        fl["single_hit"] += 1
                fl["brier"] += e_brier
                if e_ou:
                    fl["ou_hit"] += 1
                if eval_pred.get("isBanker"):
                    fl["banker_n"] += 1
                    if not e_hit:
                        fl["banker_err"] += 1
                if review["comparison"]["exactScoreRank"] is not None:
                    fl["exact_top6_hit"] += 1
                if fl["first_date"] is None:
                    fl["first_date"] = date_bj
                fl["last_date"] = date_bj
            else:
                bt_total += 1
                if not e_hit:
                    bt_err += 1

            bucket_buf.append((date_bj, not b_hit, not e_hit))
            if len(bucket_buf) >= 65:
                bn = len(bucket_buf)
                b_e = sum(1 for _, be, _ in bucket_buf if be)
                c_e = sum(1 for _, _, ce in bucket_buf if ce)
                rolling_buckets.append(
                    {
                        "periodLabel": f"{bucket_buf[0][0][5:]}~{bucket_buf[-1][0][5:]}",
                        "matches": bn,
                        "baselineErrorPct": round(b_e / bn * 100.0, 1),
                        "calibratedErrorPct": round(c_e / bn * 100.0, 1),
                    }
                )
                bucket_buf = []

            day_pending.append((m, baseline_pred, eval_pred, review))

        # Build Daily Matchday Comparison Summary
        dn = len(day_reviews)
        d_hits = sum(1 for r in day_reviews if r["comparison"]["primaryHit"])
        d_base_hits = sum(1 for r in day_reviews if r["comparison"]["baselinePrimaryHit"])
        d_exact = sum(1 for r in day_reviews if r["comparison"]["discrepancyLevel"] == "exact")
        d_minor = sum(1 for r in day_reviews if r["comparison"]["discrepancyLevel"] == "minor")
        d_major = sum(1 for r in day_reviews if r["comparison"]["discrepancyLevel"] == "major")
        d_upset = sum(1 for r in day_reviews if r["comparison"]["discrepancyLevel"] == "upset")
        d_ou_hits = sum(1 for r in day_reviews if r["comparison"]["ouHit"])
        d_top6 = sum(1 for r in day_reviews if r["comparison"]["exactScoreRank"] is not None)

        day_cause_cnt: Counter[str] = Counter()
        for r in day_reviews:
            if not r["comparison"]["primaryHit"] or r["comparison"]["discrepancyLevel"] != "exact":
                for c in r["errorCauses"]:
                    day_cause_cnt[c["code"]] += 1

        top_day_causes = [
            {
                "code": code,
                "label": ERROR_CAUSE_CATALOG[code]["label"],
                "count": cnt,
            }
            for code, cnt in day_cause_cnt.most_common(3)
        ]

        if d_hits == dn:
            if d_minor > 0:
                day_takeaway = (
                    f"当日 {dn} 场赛事 AI 胜平负主推全部命中（100%），其中 {d_minor} 场存在大小球/价值局部出入，已同步校准进球节奏。"
                )
            else:
                day_takeaway = f"当日 {dn} 场赛事 AI 胜平负与进球节奏全部吻合（100%），模型推演精准。"
        else:
            main_reason = top_day_causes[0]["label"] if top_day_causes else "临场冷门波动"
            fixed_today = sum(1 for r in day_reviews if r["comparison"]["fixedBaselineError"])
            fix_note = f"（历史经验库成功规避 {fixed_today} 场原基线失误）" if fixed_today > 0 else ""
            day_takeaway = (
                f"当日完场 {dn} 场，AI 命中 {d_hits} 场（错误率 {round((dn - d_hits)/dn*100, 1)}%），"
                f"出现 {dn - d_hits} 场方向出入，首要偏差原因：【{main_reason}】{fix_note}。"
            )

        d_frozen = sum(1 for r in day_reviews if r["snapshotSource"] == "frozen_prematch")
        d_wf = dn - d_frozen

        daily_summaries.append(
            {
                "dateBj": date_bj,
                "totalMatches": dn,
                "frozenCount": d_frozen,
                "walkForwardCount": d_wf,
                "hitCount": d_hits,
                "missCount": dn - d_hits,
                "errorRatePct": round((dn - d_hits) / max(1, dn) * 100.0, 1),
                "baselineErrorRatePct": round((dn - d_base_hits) / max(1, dn) * 100.0, 1),
                "ouHitRatePct": round(d_ou_hits / max(1, dn) * 100.0, 1),
                "exactScoreTop6Pct": round(d_top6 / max(1, dn) * 100.0, 1),
                "exactCount": d_exact,
                "minorCount": d_minor,
                "majorCount": d_major,
                "upsetCount": d_upset,
                "topErrorCauses": top_day_causes,
                "dayTakeaway": day_takeaway,
            }
        )

        # End-of-Matchday Experience Consolidation (updates memory strictly AFTER today's matches!)
        for m, bp, ep, rev in day_pending:
            rc = rev["actual"]["resultCode"]
            hs = rev["actual"]["homeScore"]
            as_ = rev["actual"]["awayScore"]
            lid = m["leagueId"]
            h_cid = m["homeClubId"]
            a_cid = m["awayClubId"]

            lm = league_mem[lid]
            lm["n"] += 1
            lm["tot_g"] += hs + as_
            lm["tot_xg"] += float(bp["homeXg"]) + float(bp["awayXg"])
            lm["tot_hg"] += hs
            lm["tot_hxg"] += float(bp["homeXg"])
            lm["tot_ag"] += as_
            lm["tot_axg"] += float(bp["awayXg"])
            if rc == "1":
                lm["draws"] += 1
            lm["pred_dr"] += float(bp["drawProb"]) / 100.0

            hm = club_mem[h_cid]
            am = club_mem[a_cid]
            hm["n"] += 1
            am["n"] += 1
            hm["home_n"] += 1
            am["away_n"] += 1
            if rc == "3":
                hm["home_wins"] += 1
            elif rc == "0":
                am["away_wins"] += 1
            elif rc == "1":
                hm["draw_cnt"] += 1
                am["draw_cnt"] += 1
                hm["home_draws"] += 1
                am["away_draws"] += 1

            if rev["comparison"]["primaryHit"]:
                hm["hits"] += 1
                am["hits"] += 1
            else:
                hm["misses"] += 1
                am["misses"] += 1
                for c in rev["errorCauses"]:
                    hm["cause_counter"][c["code"]] += 1
                    am["cause_counter"][c["code"]] += 1

            hm["red_cards"] += int(m.get("homeRedCards", 0))
            am["red_cards"] += int(m.get("awayRedCards", 0))
            hm["yellow_cards"] += int(m.get("homeYellowCards", 0))
            am["yellow_cards"] += int(m.get("awayYellowCards", 0))

            tot_res = clamp_float((hs + as_) - (float(bp["homeXg"]) + float(bp["awayXg"])), -2.0, 2.5)
            hm["goal_pace_res"] = 0.88 * hm["goal_pace_res"] + 0.12 * tot_res
            am["goal_pace_res"] = 0.88 * am["goal_pace_res"] + 0.12 * tot_res

            # Downweight red-card freak games so a 10-man loss does not distort true team tactical rating
            has_rc = (int(m.get("homeRedCards", 0)) + int(m.get("awayRedCards", 0))) > 0
            lr = 0.04 if has_rc else 0.10
            h_s = 1.0 if hs > as_ else (0.5 if hs == as_ else 0.0)
            h_e = (float(bp["homeWinProb"]) + 0.5 * float(bp["drawProb"])) / 100.0
            hm["pts_vs_exp"] = (1.0 - lr) * hm["pts_vs_exp"] + lr * (h_s - h_e)
            am["pts_vs_exp"] = (1.0 - lr) * am["pts_vs_exp"] + lr * ((1.0 - h_s) - (1.0 - h_e))

            # Venue-specific Home vs Away residual EWMA
            v_lr = 0.06 if has_rc else 0.14
            hm["home_pts_res"] = (1.0 - v_lr) * hm["home_pts_res"] + v_lr * (h_s - h_e)
            am["away_pts_res"] = (1.0 - v_lr) * am["away_pts_res"] + v_lr * ((1.0 - h_s) - (1.0 - h_e))

            # Rolling Shot-on-Target (xSOT) dominance & finishing luck EWMA
            sot_pair = rev["actual"].get("shotsOnTarget") or [3, 3]
            h_sot_v = float(sot_pair[0])
            a_sot_v = float(sot_pair[1])
            sot_lr = 0.05 if has_rc else 0.14
            net_sot = clamp_float((h_sot_v - a_sot_v) / 5.0, -1.0, 1.0)
            hm["sot_dom_ewma"] = (1.0 - sot_lr) * hm["sot_dom_ewma"] + sot_lr * net_sot
            am["sot_dom_ewma"] = (1.0 - sot_lr) * am["sot_dom_ewma"] - sot_lr * net_sot
            hm["sot_luck_ewma"] = 0.88 * hm["sot_luck_ewma"] + 0.12 * clamp_float(hs - (0.31 * h_sot_v + 0.20), -1.8, 2.2)
            am["sot_luck_ewma"] = 0.88 * am["sot_luck_ewma"] + 0.12 * clamp_float(as_ - (0.31 * a_sot_v + 0.15), -1.8, 2.2)

            # Causal formation archive, league table & H2H memory updates (strictly AFTER matchday!)
            fm_entry = hist_formations.get(m["id"])
            if fm_entry:
                if fm_entry.get("home"):
                    hm["formation_counter"][fm_entry["home"]] += 1
                if fm_entry.get("away"):
                    am["formation_counter"][fm_entry["away"]] += 1

            ct_h = causal_tables[lid][h_cid]
            ct_a = causal_tables[lid][a_cid]
            ct_h["played"] += 1
            ct_a["played"] += 1
            ct_h["gf"] += hs
            ct_a["gf"] += as_
            ct_h["gd"] += hs - as_
            ct_a["gd"] += as_ - hs
            if hs > as_:
                ct_h["pts"] += 3
            elif hs < as_:
                ct_a["pts"] += 3
            else:
                ct_h["pts"] += 1
                ct_a["pts"] += 1

            pair_key_upd = (min(h_cid, a_cid), max(h_cid, a_cid))
            h2h_mem[pair_key_upd].append(
                {
                    "winnerCid": h_cid if hs > as_ else (a_cid if as_ > hs else None),
                    "dateBj": m["dateBj"],
                }
            )

            shots = rev["actual"]["shots"]
            if shots[0] >= shots[1] + 5 and hs <= 1 and rc != "3":
                hm["wasteful_cnt"] += 1
            if shots[1] >= shots[0] + 5 and as_ <= 1 and rc != "0":
                am["wasteful_cnt"] += 1

            if bp.get("isBanker") and not is_pick_hit(bp["pickCode"], rc):
                if "3" in bp["pickCode"] and int(m.get("homeRedCards", 0)) == 0:
                    hm["banker_fail_cnt"] += 1
                elif "0" in bp["pickCode"] and int(m.get("awayRedCards", 0)) == 0:
                    am["banker_fail_cnt"] += 1

    if bucket_buf:
        bn = len(bucket_buf)
        b_e = sum(1 for _, be, _ in bucket_buf if be)
        c_e = sum(1 for _, _, ce in bucket_buf if ce)
        rolling_buckets.append(
            {
                "periodLabel": f"{bucket_buf[0][0][5:]}~{bucket_buf[-1][0][5:]}",
                "matches": bn,
                "baselineErrorPct": round(b_e / bn * 100.0, 1),
                "calibratedErrorPct": round(c_e / bn * 100.0, 1),
            }
        )

    # Now inject ALL accumulated experience + live weeklyIntel + sportsbook calibration into upcoming/in matches!
    active_snapshots: dict[str, Any] = {}
    upcoming_calibrated_count = 0
    upcoming_modified_picks = 0

    # Permanently retain ALL authentic strictly-pre-kickoff snapshots for completed matches (never evict!)
    for pm in post_matches:
        mid = pm["id"]
        snap_item = saved_snapshots.get(mid)
        if not isinstance(snap_item, dict):
            continue
        snap_ts = (snap_item.get("prediction") or {}).get("predictedAt") or snap_item.get("capturedAt")
        if is_strictly_pre_kickoff(snap_ts, pm.get("kickoffUtc")):
            active_snapshots[mid] = snap_item

    for m in active_matches:
        mid = m["id"]
        lid = m["leagueId"]
        h_cid = m["homeClubId"]
        a_cid = m["awayClubId"]
        h_club = club_map.get(h_cid) or {"id": h_cid, "nameZh": m["homeNameZh"], "avgSquadOvr": 78}
        a_club = club_map.get(a_cid) or {"id": a_cid, "nameZh": m["awayNameZh"], "avgSquadOvr": 78}

        baseline_pred = dict(m["prediction"])
        pair_key = (min(h_cid, a_cid), max(h_cid, a_cid))
        dt_ko = parse_iso_utc(m.get("kickoffUtc"))
        is_before_kickoff = dt_ko is not None and now_utc < dt_ko

        cal_pred = calibrate_prediction_with_experience(
            match=m,
            baseline_pred=baseline_pred,
            odds=m["odds"],
            league_mem=league_mem[lid],
            home_mem=club_mem[h_cid],
            away_mem=club_mem[a_cid],
            home_club=h_club,
            away_club=a_club,
            home_players=cards_by_club.get(h_cid, []),
            away_players=cards_by_club.get(a_cid, []),
            use_live_context=True,
            causal_league_table=causal_tables[lid],
            coach_style_map=coach_style_map,
            h2h_records=h2h_mem.get(pair_key),
            weather_cache_dir=weather_cache_dir if (m["status"] == "pre" and is_before_kickoff) else None,
            allow_weather_network=bool(allow_weather_network and m["status"] == "pre" and is_before_kickoff),
        )

        # Hard Pre-Kickoff Time Gate: NEVER create or overwrite a prematch snapshot after kickoff,
        # even if local cached scoreboard files still report status == 'pre'!

        existing_snap = saved_snapshots.get(mid)
        existing_snap_pred = existing_snap.get("prediction") if isinstance(existing_snap, dict) else None
        existing_snap_ts = (
            (existing_snap_pred.get("predictedAt") if isinstance(existing_snap_pred, dict) else None)
            or (existing_snap.get("capturedAt") if isinstance(existing_snap, dict) else None)
        )
        has_valid_prematch_snap = isinstance(existing_snap_pred, dict) and is_strictly_pre_kickoff(
            existing_snap_ts, m.get("kickoffUtc")
        )

        existing_was_lineup = bool(
            has_valid_prematch_snap
            and isinstance(existing_snap_pred, dict)
            and existing_snap_pred.get("lineupAdjusted")
        )

        if m["status"] == "pre" and is_before_kickoff:
            if existing_was_lineup and not cal_pred.get("lineupAdjusted"):
                # Never downgrade an already-confirmed pre-kickoff official lineup prediction due to a transient fetch blip
                preserved_pred = dict(existing_snap_pred)
                preserved_pred["predictedAt"] = existing_snap_ts
                preserved_pred["predictionStage"] = "official_lineup"
                m["prediction"] = preserved_pred
                if isinstance(existing_snap, dict) and existing_snap.get("officialLineups") and not m.get("officialLineups"):
                    m["officialLineups"] = existing_snap["officialLineups"]
                active_snapshots[mid] = existing_snap
            else:
                cal_pred["predictedAt"] = now_iso
                cal_pred["predictionStage"] = "official_lineup" if cal_pred.get("lineupAdjusted") else "pipeline"
                m["prediction"] = cal_pred
                h_wi = h_club.get("weeklyIntel") or {}
                a_wi = a_club.get("weeklyIntel") or {}
                snap_entry: dict[str, Any] = {
                    "capturedAt": now_iso,
                    "dateBj": m["dateBj"],
                    "odds": m["odds"],
                    "prediction": cal_pred,
                    "baselinePrediction": baseline_pred,
                    "prematchIntel": {
                        "homeInjured": int(h_wi.get("injuredCount", 0)),
                        "homeSuspended": int(h_wi.get("suspendedCount", 0)),
                        "homeConflict": str(h_wi.get("conflictSeverity") or "none"),
                        "awayInjured": int(a_wi.get("injuredCount", 0)),
                        "awaySuspended": int(a_wi.get("suspendedCount", 0)),
                        "awayConflict": str(a_wi.get("conflictSeverity") or "none"),
                    },
                }
                if m.get("officialLineups"):
                    snap_entry["officialLineups"] = m["officialLineups"]
                active_snapshots[mid] = snap_entry
        elif has_valid_prematch_snap:
            frozen_pred = dict(existing_snap_pred)
            frozen_pred["predictedAt"] = existing_snap_ts
            frozen_pred["predictionStage"] = (
                "official_lineup" if frozen_pred.get("lineupAdjusted") else "frozen_prematch"
            )
            if isinstance(existing_snap, dict):
                if existing_snap.get("officialLineups") and not m.get("officialLineups"):
                    m["officialLineups"] = existing_snap["officialLineups"]
                snap_odds_dict = existing_snap.get("odds")
                if isinstance(snap_odds_dict, dict) and snap_odds_dict.get("source") == "espn_sportsbook":
                    m["odds"] = snap_odds_dict
            if (
                frozen_pred.get("baselinePickCode")
                and frozen_pred.get("baselinePickCode") != frozen_pred.get("pickCode")
                and not frozen_pred.get("correctionReason")
            ):
                snap_base_pred = (
                    existing_snap.get("baselinePrediction")
                    if isinstance(existing_snap, dict) and isinstance(existing_snap.get("baselinePrediction"), dict)
                    else baseline_pred
                )
                snap_odds = (
                    existing_snap.get("odds")
                    if isinstance(existing_snap, dict) and isinstance(existing_snap.get("odds"), dict)
                    else m["odds"]
                )
                explained_frozen = calibrate_prediction_with_experience(
                    match=m,
                    baseline_pred=snap_base_pred,
                    odds=snap_odds,
                    league_mem=league_mem[lid],
                    home_mem=club_mem[h_cid],
                    away_mem=club_mem[a_cid],
                    home_club=h_club,
                    away_club=a_club,
                    home_players=cards_by_club.get(h_cid, []),
                    away_players=cards_by_club.get(a_cid, []),
                    use_live_context=True,
                    frozen_pred_override=frozen_pred,
                )
                if explained_frozen.get("correctionReason"):
                    frozen_pred["correctionReason"] = explained_frozen["correctionReason"]
                if explained_frozen.get("baselineProbs") and not frozen_pred.get("baselineProbs"):
                    frozen_pred["baselineProbs"] = explained_frozen["baselineProbs"]
            m["prediction"] = frozen_pred
            active_snapshots[mid] = existing_snap
        else:
            # Kickoff has already passed (or live match without prior pre-kickoff snapshot):
            # do NOT fabricate a post-kickoff prematch snapshot!
            cal_pred["predictedAt"] = None
            cal_pred["predictionStage"] = "walk_forward"
            m["prediction"] = cal_pred

        upcoming_calibrated_count += 1
        if m["prediction"]["pickCode"] != baseline_pred["pickCode"]:
            upcoming_modified_picks += 1

    # Aggregate Global Error Cause Breakdown across all miss / discrepancy matches
    cause_totals: Counter[str] = Counter()
    cause_miss_only: Counter[str] = Counter()
    cause_examples: dict[str, list[dict[str, str]]] = defaultdict(list)

    for rev in reversed(all_reviews):
        is_miss = not rev["comparison"]["primaryHit"]
        for c in rev["errorCauses"]:
            code = c["code"]
            cause_totals[code] += 1
            if is_miss:
                cause_miss_only[code] += 1
            if len(cause_examples[code]) < 4:
                cause_examples[code].append(
                    {
                        "matchId": rev["matchId"],
                        "dateBj": rev["dateBj"],
                        "leagueName": rev["leagueName"],
                        "title": f"{rev['homeNameZh']} {rev['actual']['scoreText']} {rev['awayNameZh']}",
                        "pickLabel": rev["predicted"]["pickLabel"],
                        "evidence": c["evidence"],
                    }
                )

    total_miss_matches = max(1, sum(1 for r in all_reviews if not r["comparison"]["primaryHit"]))
    error_taxonomy = []
    for code, meta in ERROR_CAUSE_CATALOG.items():
        cnt = cause_totals[code]
        if cnt == 0:
            continue
        miss_cnt = cause_miss_only[code]
        error_taxonomy.append(
            {
                "code": code,
                "label": meta["label"],
                "category": meta["category"],
                "totalOccurrences": cnt,
                "primaryMissCount": miss_cnt,
                "shareOfMissesPct": round(miss_cnt / total_miss_matches * 100.0, 1),
                "countermeasureRule": meta["ruleTemplate"],
                "recentExamples": cause_examples[code],
            }
        )
    error_taxonomy.sort(key=lambda x: (-x["primaryMissCount"], -x["totalOccurrences"]))

    # Build Per-League Experience Profiles
    league_profiles = []
    for lg in leagues_meta:
        lid = lg["id"]
        lm = league_mem[lid]
        ln = max(1, int(lm["n"]))
        prior_g = 50.0
        pace_m = round(
            clamp_float(
                (float(lm["tot_g"]) + prior_g * 2.86) / (float(lm["tot_xg"]) + prior_g * 2.86),
                0.92,
                1.14,
            ),
            3,
        )
        obs_dr = (float(lm["draws"]) + 35.0 * 0.24) / (ln + 35.0)
        prd_dr = (float(lm["pred_dr"]) + 35.0 * 0.245) / (ln + 35.0)
        dr_m = round(clamp_float(obs_dr / max(0.18, prd_dr), 0.91, 1.16), 3)
        act_dr_pct = round(float(lm["draws"]) / ln * 100.0, 1)
        act_avg_g = round(float(lm["tot_g"]) / ln, 2)
        base_avg_xg = round(float(lm["tot_xg"]) / ln, 2)
        b_err_pct = round(int(lm["base_err"]) / ln * 100.0, 1)
        c_err_pct = round(int(lm["cal_err"]) / ln * 100.0, 1)

        if act_dr_pct >= 27.5:
            lg_lesson = f"{lg['name']}平局率高达 {act_dr_pct}%，主胜未满 55% 区间冷平频发，已自动上调平局权重与双选防平阈值。"
        elif act_avg_g - base_avg_xg >= 0.30:
            lg_lesson = f"{lg['name']}实战场均 {act_avg_g} 球显著高于静态预期({base_avg_xg})，已上调泊松总进球节奏系数 x{pace_m}。"
        elif act_dr_pct <= 20.0:
            lg_lesson = f"{lg['name']}分胜负倾向鲜明(平局率仅 {act_dr_pct}%)，强弱对话与客胜穿透力强，适度收敛无效平局分流。"
        else:
            lg_lesson = f"{lg['name']}场均 {act_avg_g} 球、平局率 {act_dr_pct}%，重点防范强队客战被静态主场优势误导。"

        league_profiles.append(
            {
                "leagueId": lid,
                "leagueName": lg["name"],
                "matchesReviewed": int(lm["n"]),
                "actualAvgGoals": act_avg_g,
                "baselineAvgXg": base_avg_xg,
                "actualDrawPct": act_dr_pct,
                "goalPaceMultiplier": pace_m,
                "drawScaleMultiplier": dr_m,
                "baselineErrorPct": b_err_pct,
                "calibratedErrorPct": c_err_pct,
                "errorDeltaPct": round(c_err_pct - b_err_pct, 1),
                "keyLesson": lg_lesson,
            }
        )

    # Build Per-Club Experience & Pitfall Profiles (all 96 clubs)
    club_profiles = []
    for cid, cl in club_map.items():
        cm = club_mem[cid]
        cn = int(cm["n"])
        if cn == 0:
            continue
        err_pct = round(int(cm["misses"]) / cn * 100.0, 1)
        hit_pct = round(int(cm["hits"]) / cn * 100.0, 1)
        dr_pct = round(int(cm["draw_cnt"]) / cn * 100.0, 1)
        perf_res = round(float(cm["pts_vs_exp"]), 3)
        pace_res = round(float(cm["goal_pace_res"]), 2)

        tags: list[str] = []
        if dr_pct >= 33.0:
            tags.append("平局高发户")
        if int(cm["wasteful_cnt"]) >= 2:
            tags.append("得势不得分预警")
        if int(cm["banker_fail_cnt"]) >= 1:
            tags.append("稳胆翻车前科")
        if perf_res <= -0.20:
            tags.append("纸面OVR高估")
        elif perf_res >= 0.20:
            tags.append("黑马跑赢预期")
        if pace_res >= 0.45:
            tags.append("开放大球体质")
        elif pace_res <= -0.45:
            tags.append("保守小球体质")
        if int(cm["red_cards"]) >= 3:
            tags.append("吃牌红牌高危")

        top_c = cm["cause_counter"].most_common(1)
        top_c_label = ERROR_CAUSE_CATALOG[top_c[0][0]]["label"] if top_c else "常态波动"

        if not tags:
            club_lesson = f"本季已复盘 {cn} 场（命中率 {hit_pct}%），实战表现与 FIFA 战力模型拟合稳健。"
        else:
            club_lesson = (
                f"已复盘 {cn} 场（AI失误 {cm['misses']} 次，首要错因：{top_c_label}）；"
                f"后续对阵启用【{' / '.join(tags[:2])}】专项修正。"
            )

        club_profiles.append(
            {
                "clubId": cid,
                "clubNameZh": cl["nameZh"],
                "leagueId": cl["leagueId"],
                "leagueName": cl["leagueName"],
                "logo": cl["logo"],
                "matchesReviewed": cn,
                "aiHitCount": int(cm["hits"]),
                "aiMissCount": int(cm["misses"]),
                "aiErrorPct": err_pct,
                "drawRatePct": dr_pct,
                "wastefulCount": int(cm["wasteful_cnt"]),
                "bankerFailCount": int(cm["banker_fail_cnt"]),
                "redCardCount": int(cm["red_cards"]),
                "perfResidual": perf_res,
                "goalTempoResidual": pace_res,
                "topErrorCause": top_c_label,
                "tags": tags,
                "clubLesson": club_lesson,
            }
        )

    club_profiles.sort(key=lambda x: (-x["aiMissCount"], -x["aiErrorPct"], x["clubNameZh"]))

    tot_n = max(1, wf["total"])
    base_err_rate = round(wf["base_err"] / tot_n * 100.0, 2)
    cal_err_rate = round(wf["cal_err"] / tot_n * 100.0, 2)
    base_single_prec = round(wf["base_single_hit"] / max(1, wf["base_single_n"]) * 100.0, 2)
    cal_single_prec = round(wf["cal_single_hit"] / max(1, wf["cal_single_n"]) * 100.0, 2)
    base_ou_acc = round(wf["base_ou_hit"] / tot_n * 100.0, 2)
    cal_ou_acc = round(wf["cal_ou_hit"] / tot_n * 100.0, 2)
    base_bk_err = round(wf["base_banker_err"] / max(1, wf["base_banker_n"]) * 100.0, 2)
    cal_bk_err = round(wf["cal_banker_err"] / max(1, wf["cal_banker_n"]) * 100.0, 2)
    bt_err_rate = round(bt_err / max(1, bt_total) * 100.0, 2) if bt_total > 0 else cal_err_rate

    global_rules = [
        {
            "id": "rule_fragile_home_draw_guard",
            "title": "脆弱主胜区间（46%~54%）防平双选护栏",
            "triggerCondition": "主胜概率未达动态安全阈值(52%~58%)或处于高平局率联赛/得势不得分球队",
            "action": "禁止盲目裸博单主胜(3)，自动加固为【主不败(3/1)】，提升单选推荐纯度",
            "impactSummary": f"单选直推命中率由 {base_single_prec}% 提升至 {cal_single_prec}% (+{round(cal_single_prec - base_single_prec, 2)}%)",
        },
        {
            "id": "rule_away_giant_defoam",
            "title": "强队客战去主场泡沫校准",
            "triggerCondition": "客队 FIFA 动态阵容均评领先主队 > 2.0 点",
            "action": "削减主队静态主场 xG 虚高加成，纠偏「弱主不败(3/1)」误判为「客不败/客胜」",
            "impactSummary": "针对性修复原模型 35 场强队客胜却误推主不败的结构性盲区",
        },
        {
            "id": "rule_league_goal_tempo",
            "title": "分联赛与球队真实进球节奏自适应倍率",
            "triggerCondition": "联赛累计完场 ≥ 15 场且真实场均进球偏离静态泊松预期 ≥ 3.5%",
            "action": "对称缩放双方泊松预期进球(如德甲开放进攻上调、防守胶着场次收敛)",
            "impactSummary": f"大小 2.5 球预测准确率由 {base_ou_acc}% 提升至 {cal_ou_acc}% (+{round(cal_ou_acc - base_ou_acc, 2)}%)",
        },
        {
            "id": "rule_banker_strict_filter",
            "title": "稳胆锦囊防翻车前科与伤停一票否决",
            "triggerCondition": "球队存在无红牌稳胆翻车前科，或当周核心首发伤停折损超标",
            "action": "稳胆胜率门槛上浮 +2.5% 并剔除高风险伪稳胆，保障 2串1 胆码稳定性",
            "impactSummary": f"稳胆翻车错误率由 {base_bk_err}% 降至 {cal_bk_err}% ({round(cal_bk_err - base_bk_err, 2)}%)",
        },
        {
            "id": "rule_redcard_outlier_damping",
            "title": "红牌异常赛果降权防过拟合机制",
            "triggerCondition": "完场比赛出现红牌减员导致比分失真",
            "action": "更新球队真实战力残差时将学习率由 0.10 降至 0.04，区分突发意外与真实实力滑坡",
            "impactSummary": f"全量三项概率 Brier 误差由 {round(wf['base_brier']/tot_n, 4)} 降至 {round(wf['cal_brier']/tot_n, 4)}",
        },
        {
            "id": "rule_live_injury_market_anchor",
            "title": "赛前实时主力伤停、更衣室风波与市场指数融合",
            "triggerCondition": "待赛场次存在核心主力伤停、将帅失和情报，或临场欧指赔率显著异动",
            "action": "按健康首发11人重算有效xG，融合国际体育指数先验并拦截逆势伪价值冷门",
            "impactSummary": f"已对当前 {upcoming_calibrated_count} 场待赛完成经验注入（主动纠偏 {upcoming_modified_picks} 场高危方向）",
        },
        {
            "id": "rule_deep_tactical_xsot_stakes",
            "title": "五维深层因子校准（阵型相克 / 主客分项 / 底层xSOT / 积分战意 / 球场天气）",
            "triggerCondition": "传控遇5后卫低位铁桶、主客场龙虫反差明显、近期射正支配率(xSOT)与比分背离、争冠保级战意剪刀差或雨雪强风天气",
            "action": "因果滚动注入阵型冷平摩擦、底层射正质量回归与战意修正（开赛前严格锁定快照，开赛后零触碰）",
            "impactSummary": f"滚动回测错误率压降至 {bt_err_rate}%，稳胆翻车率降至 {cal_bk_err}%",
        },
    ]

    # Sort reviews & daily summaries newest-first for instant UI rendering
    reviews_sorted = sorted(
        all_reviews,
        key=lambda r: (r["dateBj"], r["timeBj"], r["matchId"]),
        reverse=True,
    )
    daily_sorted = sorted(daily_summaries, key=lambda d: d["dateBj"], reverse=True)

    fl_n = max(1, fl["total"])
    fl_err_rate = round(fl["misses"] / fl_n * 100.0, 2) if fl["total"] > 0 else 0.0
    fl_hit_rate = round(fl["hits"] / fl_n * 100.0, 2) if fl["total"] > 0 else 0.0
    bt_err_rate = round(bt_err / max(1, bt_total) * 100.0, 2) if bt_total > 0 else 0.0

    frozen_live_validation = {
        "totalMatches": fl["total"],
        "hitCount": fl["hits"],
        "missCount": fl["misses"],
        "hitRatePct": fl_hit_rate,
        "errorRatePct": fl_err_rate,
        "singlePickCount": fl["single_n"],
        "singlePrecisionPct": round(fl["single_hit"] / max(1, fl["single_n"]) * 100.0, 2) if fl["single_n"] > 0 else 0.0,
        "brierScore": round(fl["brier"] / fl_n, 4) if fl["total"] > 0 else 0.0,
        "ouAccuracyPct": round(fl["ou_hit"] / fl_n * 100.0, 2) if fl["total"] > 0 else 0.0,
        "bankerCount": fl["banker_n"],
        "bankerErrorPct": round(fl["banker_err"] / max(1, fl["banker_n"]) * 100.0, 2) if fl["banker_n"] > 0 else 0.0,
        "exactScoreTop6CoveragePct": round(fl["exact_top6_hit"] / fl_n * 100.0, 1) if fl["total"] > 0 else 0.0,
        "firstDateBj": fl["first_date"],
        "lastDateBj": fl["last_date"],
    }

    ledger_payload = {
        "generatedAt": now_iso,
        "totalReviewed": wf["total"],
        "frozenPrematchCount": fl["total"],
        "walkForwardCount": bt_total,
        "matchdaysReviewed": len(daily_sorted),
        "upcomingCalibratedCount": upcoming_calibrated_count,
        "upcomingModifiedPicksCount": upcoming_modified_picks,
        "frozenLiveValidation": frozen_live_validation,
        "walkForwardValidation": {
            "totalMatches": wf["total"],
            "baselineErrorRatePct": base_err_rate,
            "calibratedErrorRatePct": cal_err_rate,
            "errorRateReductionPct": round(base_err_rate - cal_err_rate, 2),
            "relativeErrorReductionPct": round((base_err_rate - cal_err_rate) / max(0.01, base_err_rate) * 100.0, 1),
            "fixedMatchesCount": wf["fixed_errors_count"],
            "baselineSinglePrecisionPct": base_single_prec,
            "calibratedSinglePrecisionPct": cal_single_prec,
            "baselineBrierScore": round(wf["base_brier"] / tot_n, 4),
            "calibratedBrierScore": round(wf["cal_brier"] / tot_n, 4),
            "baselineOuAccuracyPct": base_ou_acc,
            "calibratedOuAccuracyPct": cal_ou_acc,
            "baselineBankerErrorPct": base_bk_err,
            "calibratedBankerErrorPct": cal_bk_err,
            "exactScoreTop6CoveragePct": round(wf["exact_top6_hit"] / tot_n * 100.0, 1),
            "rollingTrend": rolling_buckets,
        },
        "errorTaxonomy": error_taxonomy,
        "experienceStore": {
            "globalRules": global_rules,
            "leagueProfiles": league_profiles,
            "clubProfiles": club_profiles,
        },
        "dailySummaries": daily_sorted,
        "reviews": reviews_sorted,
        "prematchSnapshots": active_snapshots,
    }

    ledger_file = output_dir / "ai_review_ledger.json"
    ledger_file.parent.mkdir(parents=True, exist_ok=True)
    ledger_file.write_text(
        json.dumps(ledger_payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    size_kb = ledger_file.stat().st_size / 1024.0
    print(
        f"[AIReview] Wrote {ledger_file} ({size_kb:.1f} KB) | "
        f"Reviewed: {wf['total']} (Real Frozen: {fl['total']} @ {fl_err_rate:.1f}% err | Backtest: {bt_total} @ {bt_err_rate:.1f}% err) | "
        f"Overall Error Rate: {base_err_rate:.2f}% -> {cal_err_rate:.2f}% (-{base_err_rate - cal_err_rate:.2f}%) | "
        f"Upcoming calibrated: {upcoming_calibrated_count} (corrected: {upcoming_modified_picks})"
    )

    return {
        "totalReviewed": wf["total"],
        "frozenReviewed": fl["total"],
        "frozenErrorRatePct": fl_err_rate,
        "frozenHitRatePct": fl_hit_rate,
        "backtestReviewed": bt_total,
        "backtestErrorRatePct": bt_err_rate,
        "baselineErrorRatePct": base_err_rate,
        "calibratedErrorRatePct": cal_err_rate,
        "errorRateReductionPct": round(base_err_rate - cal_err_rate, 2),
        "upcomingCalibratedCount": upcoming_calibrated_count,
        "upcomingModifiedPicksCount": upcoming_modified_picks,
        "topLessonSummary": global_rules[0]["title"],
    }
