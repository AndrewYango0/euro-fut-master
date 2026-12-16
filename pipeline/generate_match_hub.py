#!/usr/bin/env python3
"""
EURO FUT MASTER - Match Portal, Odds, League Database & AI Prediction Pipeline
Builds `public/data/match_hub.json` by combining ESPN Top-5 European League scoreboards
(historical completed matches + upcoming fixtures), official standings/zones, and the
latest monthly FIFA dynamic player/coach ratings.

Usage:
  python pipeline/generate_match_hub.py             # Build from cached ESPN scoreboards + latest cards
  python pipeline/generate_match_hub.py --refresh   # Refresh current & next month scoreboards from ESPN
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from generate_monthly_cards import (
    CACHE_DIR,
    COACHES_FILE,
    LEAGUES,
    MONTHS_DIR,
    OUTPUT_DIR,
    fetch_cached,
    norm_text,
    stable_int,
)
from star_names_zh import STAR_NAMES_ZH
from ai_review_learning import run_closed_loop_review_and_calibration
from system_logger import (
    append_system_logs,
    make_log_entry,
    make_pipeline_run,
    now_utc_iso,
    stable_log_id,
)

BJ_TZ = timezone(timedelta(hours=8))
WEEKDAY_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

# Cross-competition European & Domestic Cups tracked for true multi-front fatigue & lookahead rotation
EXTRA_CUPS: list[dict[str, Any]] = [
    {"slug": "uefa.champions", "name": "欧冠", "isEuropean": True},
    {"slug": "uefa.europa", "name": "欧联", "isEuropean": True},
    {"slug": "uefa.europa.conf", "name": "欧协联", "isEuropean": True},
    {"slug": "eng.fa", "name": "足总杯", "isEuropean": False},
    {"slug": "eng.league_cup", "name": "英联杯", "isEuropean": False},
    {"slug": "esp.copa_del_rey", "name": "国王杯", "isEuropean": False},
    {"slug": "ita.coppa_italia", "name": "意大利杯", "isEuropean": False},
    {"slug": "ger.dfb_pokal", "name": "德国杯", "isEuropean": False},
    {"slug": "fra.coupe_de_france", "name": "法国杯", "isEuropean": False},
]

ZONE_TRANSLATIONS = {
    "Champions League": ("欧冠正赛", "#10b981"),
    "Champions League qualifying": ("欧冠资格赛", "#34d399"),
    "Europa League": ("欧联杯", "#38bdf8"),
    " Europa League": ("欧联杯", "#38bdf8"),
    "Europa League qualifying": ("欧联资格赛", "#60a5fa"),
    "Conference League": ("欧协联", "#a78bfa"),
    "Conference League qualifying": ("欧协联资格赛", "#a78bfa"),
    "Relegation playoff": ("保级附加赛", "#f59e0b"),
    "Relegation": ("降级区", "#f43f5e"),
    "Relegated": ("降级区", "#f43f5e"),
}

HANDICAP_LABELS_HOME_GIVES = {
    0.0: "平手",
    -0.25: "平/半",
    -0.5: "半球",
    -0.75: "半/一",
    -1.0: "一球",
    -1.25: "一球/球半",
    -1.5: "球半",
    -1.75: "球半/两球",
    -2.0: "两球",
    -2.25: "两球/两球半",
    -2.5: "两球半",
    0.25: "受平/半",
    0.5: "受半球",
    0.75: "受半/一",
    1.0: "受一球",
    1.25: "受一球/球半",
    1.5: "受球半",
    1.75: "受球半/两球",
    2.0: "受两球",
}


def clamp_float(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def american_to_decimal(raw: Any) -> float | None:
    if raw is None:
        return None
    s = str(raw).strip().upper()
    if not s or s == "NONE":
        return None
    if s in ("EVEN", "EV"):
        return 2.0
    try:
        v = float(s)
    except ValueError:
        return None
    if v == 0:
        return None
    if v > 0:
        return round(1.0 + v / 100.0, 2)
    return round(1.0 + 100.0 / abs(v), 2)


def snap_quarter_line(val: float) -> float:
    snapped = round(val * 4.0) / 4.0
    return clamp_float(snapped, -2.5, 2.0)


def handicap_line_to_zh(line: float) -> str:
    snapped = snap_quarter_line(line)
    if snapped in HANDICAP_LABELS_HOME_GIVES:
        return HANDICAP_LABELS_HOME_GIVES[snapped]
    if snapped < 0:
        return f"让{abs(snapped):g}球"
    return f"受让{snapped:g}球"


def ou_line_to_zh(line: float) -> str:
    snapped = round(line * 4.0) / 4.0
    frac = round(snapped % 1.0, 2)
    whole = int(math.floor(snapped))
    if frac == 0.25:
        return f"{whole}/{whole + 0.5:g}球"
    if frac == 0.75:
        return f"{whole + 0.5:g}/{whole + 1}球"
    return f"{snapped:g}球"


def parse_minute_info(clock_display: str) -> tuple[str, int, bool]:
    """Returns (clean_display, sort_minute, is_first_half)."""
    disp = (clock_display or "").strip()
    if not disp:
        return ("45'", 45, True)
    m = re.match(r"^(\d+)'(?:\+(\d+)'?)?", disp)
    if m:
        base = int(m.group(1))
        extra = int(m.group(2) or 0)
        is_ht = base <= 45
        return (disp, base * 10 + extra, is_ht)
    nums = re.findall(r"\d+", disp)
    base = int(nums[0]) if nums else 45
    return (disp, base * 10, base <= 45)


def poisson_pmf(k: int, lam: float) -> float:
    return (lam ** k) * math.exp(-lam) / math.factorial(k)


def compute_bivariate_probs(home_xg: float, away_xg: float) -> dict[str, Any]:
    """Dixon-Coles style low-score correlation adjusted 0..6 goal matrix."""
    max_g = 6
    rho = -0.06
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


def compute_market_odds_signals(
    euro_open: list[float],
    euro_close: list[float],
    asian_open_line: float,
    asian_close_line: float,
    source: str,
) -> dict[str, Any]:
    """Analyzes opening -> closing Euro & Asian Handicap market movement for sharp steam / fade signals."""
    oh, od, oa = (max(1.02, float(x)) for x in euro_open)
    ch, cd, ca = (max(1.02, float(x)) for x in euro_close)

    inv_o = (1.0 / oh) + (1.0 / od) + (1.0 / oa)
    inv_c = (1.0 / ch) + (1.0 / cd) + (1.0 / ca)

    open_imp = [
        round((1.0 / oh) / inv_o * 100.0, 1),
        round((1.0 / od) / inv_o * 100.0, 1),
        round((1.0 / oa) / inv_o * 100.0, 1),
    ]
    close_imp = [
        round((1.0 / ch) / inv_c * 100.0, 1),
        round((1.0 / cd) / inv_c * 100.0, 1),
        round((1.0 / ca) / inv_c * 100.0, 1),
    ]
    shift = [
        round(close_imp[0] - open_imp[0], 1),
        round(close_imp[1] - open_imp[1], 1),
        round(close_imp[2] - open_imp[2], 1),
    ]
    ah_shift = round(float(asian_close_line) - float(asian_open_line), 2)

    sides = ("home", "draw", "away")
    side_zh = {"home": "主胜", "draw": "平局", "away": "客胜"}

    max_idx = max(range(3), key=lambda i: shift[i])
    min_idx = min(range(3), key=lambda i: shift[i])

    steam_side: str | None = None
    fade_side: str | None = None
    if shift[max_idx] >= 1.8 or (max_idx == 0 and ah_shift <= -0.25) or (max_idx == 2 and ah_shift >= 0.25):
        steam_side = sides[max_idx]
    if shift[min_idx] <= -1.8 or (euro_close[min_idx] - euro_open[min_idx] >= 0.18):
        fade_side = sides[min_idx]

    abs_max = max(abs(shift[0]), abs(shift[1]), abs(shift[2]))
    if abs_max >= 3.5 or abs(ah_shift) >= 0.5:
        level = "sharp"
    elif abs_max >= 1.8 or abs(ah_shift) >= 0.25:
        level = "moderate"
    else:
        level = "stable"

    if source != "espn_sportsbook":
        summary = "模型合成参考指数（无真实初/即盘异动）"
        level = "stable"
        steam_side = None
        fade_side = None
    elif level == "stable":
        summary = "初盘至即盘指数走势平稳，市场共识未见剧烈分歧"
    else:
        parts: list[str] = []
        if steam_side:
            idx = sides.index(steam_side)
            parts.append(f"{side_zh[steam_side]}临场受捧(隐含概率{shift[idx]:+.1f}%)")
        if fade_side and fade_side != steam_side:
            idx = sides.index(fade_side)
            parts.append(f"{side_zh[fade_side]}逆势升赔退热({shift[idx]:+.1f}%)")
        if ah_shift <= -0.25:
            parts.append(f"亚盘主队升盘({handicap_line_to_zh(asian_open_line)}→{handicap_line_to_zh(asian_close_line)})")
        elif ah_shift >= 0.25:
            parts.append(f"亚盘主队退盘({handicap_line_to_zh(asian_open_line)}→{handicap_line_to_zh(asian_close_line)})")
        summary = "；".join(parts) if parts else "临场盘口小幅震荡"

    return {
        "openImpliedProb": open_imp,
        "probShift": shift,
        "asianLineShift": ah_shift,
        "steamSide": steam_side,
        "fadeSide": fade_side,
        "movementLevel": level,
        "summaryZh": summary,
    }


def synthesize_calibrated_odds(
    match_id: str,
    probs: dict[str, Any],
    home_xg: float,
    away_xg: float,
) -> dict[str, Any]:
    """Generates realistic opening & closing Euro, Asian Handicap, and O/U lines (~94.5% payout)."""
    margin = 1.058  # ~94.5% return rate
    hw = max(0.06, probs["homeWinProb"] / 100.0)
    dr = max(0.12, probs["drawProb"] / 100.0)
    aw = max(0.06, probs["awayWinProb"] / 100.0)

    # Slight deterministic pre-match market movement between opening and closing
    drift = ((stable_int(match_id + ":drift", 11) - 5) / 100.0) * 0.45
    hw_open = clamp_float(hw - drift, 0.06, 0.86)
    aw_open = clamp_float(aw + drift, 0.06, 0.86)
    dr_open = clamp_float(1.0 - hw_open - aw_open, 0.13, 0.36)
    norm_open = hw_open + dr_open + aw_open
    hw_open, dr_open, aw_open = hw_open / norm_open, dr_open / norm_open, aw_open / norm_open

    close_h = round(clamp_float(1.0 / (hw * margin), 1.12, 19.0), 2)
    close_d = round(clamp_float(1.0 / (dr * margin), 2.75, 11.5), 2)
    close_a = round(clamp_float(1.0 / (aw * margin), 1.14, 21.0), 2)

    open_h = round(clamp_float(1.0 / (hw_open * margin), 1.12, 19.0), 2)
    open_d = round(clamp_float(1.0 / (dr_open * margin), 2.75, 11.5), 2)
    open_a = round(clamp_float(1.0 / (aw_open * margin), 1.14, 21.0), 2)

    inv_sum = (1.0 / close_h) + (1.0 / close_d) + (1.0 / close_a)
    payout = round((1.0 / inv_sum) * 100.0, 1)

    # Asian handicap line from expected goal diff (from Home giving perspective: negative = Home favored)
    xg_diff = home_xg - away_xg
    ah_line = snap_quarter_line(-xg_diff)
    residual = clamp_float(xg_diff + ah_line, -0.35, 0.35)
    ah_home_close = round(clamp_float(1.90 - residual * 0.38, 1.72, 2.12), 2)
    ah_away_close = round(clamp_float(3.80 - ah_home_close, 1.72, 2.12), 2)
    ah_open_line = snap_quarter_line(ah_line + (0.25 if drift > 0.015 else (-0.25 if drift < -0.015 else 0.0)))
    ah_home_open = round(clamp_float(ah_home_close + (0.04 if ah_open_line == ah_line and drift > 0 else -0.03), 1.74, 2.10), 2)
    ah_away_open = round(clamp_float(3.80 - ah_home_open, 1.74, 2.10), 2)

    # Over/Under line
    tot_xg = home_xg + away_xg
    if tot_xg >= 3.05:
        ou_line = 3.0
    elif tot_xg >= 2.80:
        ou_line = 2.75
    elif tot_xg >= 2.32:
        ou_line = 2.5
    else:
        ou_line = 2.25

    ou_res = clamp_float(tot_xg - ou_line, -0.4, 0.4)
    over_close = round(clamp_float(1.90 - ou_res * 0.32, 1.72, 2.12), 2)
    under_close = round(clamp_float(3.80 - over_close, 1.72, 2.12), 2)
    over_open = round(clamp_float(over_close + ((stable_int(match_id + ":ou", 7) - 3) * 0.02), 1.74, 2.10), 2)
    under_open = round(clamp_float(3.80 - over_open, 1.74, 2.10), 2)

    return {
        "source": "model_calibrated",
        "provider": "EuroMaster 综合指数",
        "euro": {
            "open": [open_h, open_d, open_a],
            "close": [close_h, close_d, close_a],
            "impliedProb": [
                round((1.0 / close_h) / inv_sum * 100.0, 1),
                round((1.0 / close_d) / inv_sum * 100.0, 1),
                round((1.0 / close_a) / inv_sum * 100.0, 1),
            ],
            "returnRate": payout,
        },
        "asian": {
            "openLine": ah_open_line,
            "openLineZh": handicap_line_to_zh(ah_open_line),
            "openOdds": [ah_home_open, ah_away_open],
            "closeLine": ah_line,
            "closeLineZh": handicap_line_to_zh(ah_line),
            "closeOdds": [ah_home_close, ah_away_close],
        },
        "overUnder": {
            "line": ou_line,
            "lineZh": ou_line_to_zh(ou_line),
            "openOdds": [over_open, under_open],
            "closeOdds": [over_close, under_close],
        },
        "marketSignals": compute_market_odds_signals(
            [open_h, open_d, open_a],
            [close_h, close_d, close_a],
            ah_open_line,
            ah_line,
            "model_calibrated",
        ),
    }


def parse_espn_odds(raw_odds_list: Any, fallback: dict[str, Any]) -> dict[str, Any]:
    if not raw_odds_list or not isinstance(raw_odds_list, list) or not raw_odds_list[0]:
        return fallback
    o = raw_odds_list[0]
    if not isinstance(o, dict):
        return fallback

    ml = o.get("moneyline") or {}
    h_close = american_to_decimal(((ml.get("home") or {}).get("close") or {}).get("odds"))
    d_close = american_to_decimal(((ml.get("draw") or {}).get("close") or {}).get("odds")) or american_to_decimal((o.get("drawOdds") or {}).get("moneyLine"))
    a_close = american_to_decimal(((ml.get("away") or {}).get("close") or {}).get("odds"))

    h_open = american_to_decimal(((ml.get("home") or {}).get("open") or {}).get("odds")) or h_close
    d_open = american_to_decimal(((ml.get("draw") or {}).get("open") or {}).get("odds")) or d_close
    a_open = american_to_decimal(((ml.get("away") or {}).get("open") or {}).get("odds")) or a_close

    if not (h_close and d_close and a_close):
        return fallback

    inv_sum = (1.0 / h_close) + (1.0 / d_close) + (1.0 / a_close)
    payout = round((1.0 / inv_sum) * 100.0, 1)

    # Spread / Asian handicap
    ps = o.get("pointSpread") or {}
    ps_h_close = (ps.get("home") or {}).get("close") or {}
    ps_a_close = (ps.get("away") or {}).get("close") or {}
    ps_h_open = (ps.get("home") or {}).get("open") or {}
    ps_a_open = (ps.get("away") or {}).get("open") or {}

    try:
        ah_close_line = snap_quarter_line(float(ps_h_close.get("line", fallback["asian"]["closeLine"])))
    except (TypeError, ValueError):
        ah_close_line = fallback["asian"]["closeLine"]

    try:
        ah_open_line = snap_quarter_line(float(ps_h_open.get("line", ah_close_line)))
    except (TypeError, ValueError):
        ah_open_line = ah_close_line

    ah_h_c = american_to_decimal(ps_h_close.get("odds")) or fallback["asian"]["closeOdds"][0]
    ah_a_c = american_to_decimal(ps_a_close.get("odds")) or fallback["asian"]["closeOdds"][1]
    ah_h_o = american_to_decimal(ps_h_open.get("odds")) or ah_h_c
    ah_a_o = american_to_decimal(ps_a_open.get("odds")) or ah_a_c

    # Total / Over-Under
    tot = o.get("total") or {}
    ov_c_node = (tot.get("over") or {}).get("close") or {}
    un_c_node = (tot.get("under") or {}).get("close") or {}
    ov_o_node = (tot.get("over") or {}).get("open") or {}
    un_o_node = (tot.get("under") or {}).get("open") or {}

    raw_ou = o.get("overUnder")
    if raw_ou is None:
        line_str = str(ov_c_node.get("line") or "").lstrip("oOuU")
        try:
            ou_line = float(line_str)
        except ValueError:
            ou_line = fallback["overUnder"]["line"]
    else:
        try:
            ou_line = float(raw_ou)
        except (TypeError, ValueError):
            ou_line = fallback["overUnder"]["line"]

    ov_c = american_to_decimal(ov_c_node.get("odds")) or fallback["overUnder"]["closeOdds"][0]
    un_c = american_to_decimal(un_c_node.get("odds")) or fallback["overUnder"]["closeOdds"][1]
    ov_o = american_to_decimal(ov_o_node.get("odds")) or ov_c
    un_o = american_to_decimal(un_o_node.get("odds")) or un_c

    provider_name = ((o.get("provider") or {}).get("displayName")) or "DraftKings 国际指数"

    return {
        "source": "espn_sportsbook",
        "provider": provider_name,
        "euro": {
            "open": [h_open, d_open, a_open],
            "close": [h_close, d_close, a_close],
            "impliedProb": [
                round((1.0 / h_close) / inv_sum * 100.0, 1),
                round((1.0 / d_close) / inv_sum * 100.0, 1),
                round((1.0 / a_close) / inv_sum * 100.0, 1),
            ],
            "returnRate": payout,
        },
        "asian": {
            "openLine": ah_open_line,
            "openLineZh": handicap_line_to_zh(ah_open_line),
            "openOdds": [ah_h_o, ah_a_o],
            "closeLine": ah_close_line,
            "closeLineZh": handicap_line_to_zh(ah_close_line),
            "closeOdds": [ah_h_c, ah_a_c],
        },
        "overUnder": {
            "line": ou_line,
            "lineZh": ou_line_to_zh(ou_line),
            "openOdds": [ov_o, un_o],
            "closeOdds": [ov_c, un_c],
        },
        "marketSignals": compute_market_odds_signals(
            [h_open, d_open, a_open],
            [h_close, d_close, a_close],
            ah_open_line,
            ah_close_line,
            "espn_sportsbook",
        ),
    }


def settle_handicap(home_score: int, away_score: int, home_line: float) -> str:
    """Returns 'win' | 'push' | 'loss' from Home team perspective."""
    diff = (home_score - away_score) + home_line
    if diff >= 0.2:
        return "win"
    if diff <= -0.2:
        return "loss"
    return "push"


def settle_over_under(home_score: int, away_score: int, ou_line: float) -> str:
    """Returns 'over' | 'push' | 'under'."""
    diff = (home_score + away_score) - ou_line
    if diff >= 0.2:
        return "over"
    if diff <= -0.2:
        return "under"
    return "push"


def ht_ft_code(ht_h: int, ht_a: int, ft_h: int, ft_a: int) -> str:
    ht = "胜" if ht_h > ht_a else ("平" if ht_h == ht_a else "负")
    ft = "胜" if ft_h > ft_a else ("平" if ft_h == ft_a else "负")
    return f"{ht}{ft}"


def load_latest_cards_context() -> tuple[str, dict[str, Any], dict[str, Any], dict[str, Any], dict[tuple[str, str], Any]]:
    idx_path = OUTPUT_DIR / "index.json"
    if not idx_path.exists():
        raise FileNotFoundError("public/data/index.json not found. Run generate_monthly_cards.py first.")
    idx = json.loads(idx_path.read_text(encoding="utf-8"))
    latest_month = idx.get("latestMonth") or idx["availableMonths"][0]["month"]
    ds_path = MONTHS_DIR / f"{latest_month}.json"
    ds = json.loads(ds_path.read_text(encoding="utf-8"))

    club_map = {c["id"]: c for c in ds.get("clubs", [])}
    card_by_id: dict[str, Any] = {}
    coach_by_club: dict[str, Any] = {}
    card_by_league_name: dict[tuple[str, str], Any] = {}

    for card in ds.get("cards", []):
        card_by_id[card["id"]] = card
        if card["role"] == "coach":
            coach_by_club[card["clubId"]] = card
        else:
            lid = card["leagueId"]
            for nm in (card.get("name"), card.get("shortName")):
                nk = norm_text(nm)
                if nk:
                    card_by_league_name[(lid, nk)] = card

    return latest_month, club_map, card_by_id, coach_by_club, card_by_league_name


def load_historical_monthly_ratings(
    latest_club_map: dict[str, Any],
    latest_card_by_id: dict[str, Any],
    latest_coach_by_club: dict[str, Any],
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """
    Loads per-month club & coach rating snapshots plus a pure pre-season EA FC `baseOvr` snapshot
    (`'__base__'`). Used so historical walk-forward evaluation NEVER peeks at future monthly OVR updates!
    """
    monthly_clubs: dict[str, dict[str, Any]] = {}
    monthly_coaches: dict[str, dict[str, Any]] = {}

    # 1. Build pure pre-season baseline from EA FC `baseOvr` (strictly before any 2026-27 match)
    players_by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for card in latest_card_by_id.values():
        if card.get("role") == "player":
            players_by_club[card["clubId"]].append(card)

    base_clubs: dict[str, Any] = {}
    for cid, cl in latest_club_map.items():
        c_players = players_by_club.get(cid, [])
        fwds = sorted([float(x.get("baseOvr") or x.get("ovr") or 75) for x in c_players if x.get("positionGroup") == "FWD"], reverse=True)[:3]
        mids = sorted([float(x.get("baseOvr") or x.get("ovr") or 75) for x in c_players if x.get("positionGroup") == "MID"], reverse=True)[:4]
        defs = sorted([float(x.get("baseOvr") or x.get("ovr") or 75) for x in c_players if x.get("positionGroup") in ("DEF", "GK")], reverse=True)[:5]
        top11 = sorted([float(x.get("baseOvr") or x.get("ovr") or 75) for x in c_players], reverse=True)[:11]
        base_avg = round(sum(top11) / max(1, len(top11)), 1) if top11 else float(cl.get("avgSquadOvr") or 78)
        base_clubs[cid] = {
            **cl,
            "avgSquadOvr": base_avg,
            "attRating": round(sum(fwds) / max(1, len(fwds))) if fwds else round(base_avg),
            "midRating": round(sum(mids) / max(1, len(mids))) if mids else round(base_avg),
            "defRating": round(sum(defs) / max(1, len(defs))) if defs else round(base_avg),
            "weeklyIntel": None,
        }

    base_coaches: dict[str, Any] = {}
    for cid, coach in latest_coach_by_club.items():
        base_coaches[cid] = {
            **coach,
            "ovr": float(coach.get("baseOvr") or coach.get("ovr") or 79),
        }

    monthly_clubs["__base__"] = base_clubs
    monthly_coaches["__base__"] = base_coaches

    # 2. Load each archived monthly snapshot (strip current weeklyIntel so old months never leak Dec injuries)
    for mf in sorted(MONTHS_DIR.glob("????-??.json")):
        m_key = mf.stem
        try:
            mds = json.loads(mf.read_text(encoding="utf-8"))
        except Exception:
            continue
        monthly_clubs[m_key] = {
            c["id"]: {**c, "weeklyIntel": None}
            for c in mds.get("clubs", [])
        }
        monthly_coaches[m_key] = {
            card["clubId"]: card
            for card in mds.get("cards", [])
            if card.get("role") == "coach"
        }

    return monthly_clubs, monthly_coaches


def resolve_prior_month_key(match_month: str, available_months: list[str]) -> str:
    """Returns the latest monthly snapshot key strictly earlier than `match_month`, or `'__base__'`."""
    prior = [mk for mk in available_months if mk != "__base__" and mk < match_month]
    return prior[-1] if prior else "__base__"


def load_standings_zones() -> dict[str, dict[str, Any]]:
    """Returns clubId -> { zoneLabel, zoneColor, rank, points, played, wins, draws, losses, gf, ga }."""
    info: dict[str, dict[str, Any]] = {}
    for lg in LEAGUES:
        lid = lg["id"]
        st_path = CACHE_DIR / "espn" / f"{lid}_standings.json"
        if not st_path.exists():
            continue
        st_data = json.loads(st_path.read_text(encoding="utf-8"))
        entries = (st_data.get("children") or [{}])[0].get("standings", {}).get("entries", [])
        for idx, ent in enumerate(entries, start=1):
            tid = str(ent.get("team", {}).get("id", ""))
            cid = f"{lid}_{tid}"
            note = ent.get("note") or {}
            raw_desc = (note.get("description") or "").strip()
            zone_zh, zone_color = ZONE_TRANSLATIONS.get(raw_desc, ("", ""))
            sdict = {s["name"]: int(round(float(s.get("value", 0)))) for s in ent.get("stats", []) if "name" in s}
            info[cid] = {
                "zone": zone_zh,
                "zoneColor": zone_color,
                "rank": int(sdict.get("rank") or idx),
                "points": sdict.get("points", 0),
                "played": sdict.get("gamesPlayed", 0),
                "wins": sdict.get("wins", 0),
                "draws": sdict.get("ties", 0),
                "losses": sdict.get("losses", 0),
                "gf": sdict.get("pointsFor", 0),
                "ga": sdict.get("pointsAgainst", 0),
            }
    return info


def active_season_yyyymm_list(now_bj: datetime) -> tuple[list[str], set[str]]:
    """Returns (all_season_yyyymm_including_next, live_refresh_yyyymm_set)."""
    season_start_yr = now_bj.year if now_bj.month >= 8 else now_bj.year - 1
    cur_ym = now_bj.strftime("%Y%m")
    nxt_dt = now_bj.replace(day=28) + timedelta(days=10)
    nxt_ym = nxt_dt.strftime("%Y%m")
    prev_dt = now_bj.replace(day=1) - timedelta(days=1)
    prev_ym = prev_dt.strftime("%Y%m")

    candidates = [
        f"{season_start_yr}09",
        f"{season_start_yr}10",
        f"{season_start_yr}11",
        f"{season_start_yr}12",
        f"{season_start_yr + 1}01",
        f"{season_start_yr + 1}02",
        f"{season_start_yr + 1}03",
        f"{season_start_yr + 1}04",
        f"{season_start_yr + 1}05",
    ]
    all_yms = [ym for ym in candidates if ym <= cur_ym]
    if nxt_ym not in all_yms and nxt_ym <= f"{season_start_yr + 1}05":
        all_yms.append(nxt_ym)

    live_set = {cur_ym, nxt_ym}
    if now_bj.day <= 3 and prev_ym in all_yms:
        live_set.add(prev_ym)
    return all_yms, live_set


def build_team_official_lineup(
    roster_node: dict[str, Any] | None,
    club_players: list[dict[str, Any]],
) -> dict[str, Any]:
    """Compares ESPN confirmed starting XI against a club's theoretical best XI to detect rotation."""
    sorted_best = sorted(club_players, key=lambda p: -float(p.get("ovr") or 65))
    # Theoretical best XI (1 GK + top 10 outfield players)
    gks = [p for p in sorted_best if p.get("position") == "GK"]
    outfield = [p for p in sorted_best if p.get("position") != "GK"]
    best_xi = (gks[:1] + outfield[:10]) if gks else sorted_best[:11]
    best_avg = round(sum(float(p.get("ovr") or 72) for p in best_xi) / max(1, len(best_xi)), 1) if best_xi else None
    best_id_set = {p["id"] for p in best_xi}

    # Build lookup by ESPN athlete ID & normalized name
    by_espn_id: dict[str, dict[str, Any]] = {}
    by_name: dict[str, dict[str, Any]] = {}
    for p in club_players:
        parts = str(p.get("id") or "").split("_")
        if len(parts) >= 3:
            by_espn_id[parts[-1]] = p
        for nm in (p.get("name"), p.get("shortName")):
            nk = norm_text(nm)
            if nk:
                by_name[nk] = p

    raw_roster = (roster_node or {}).get("roster") or []
    raw_starters = [x for x in raw_roster if x.get("starter")]
    if len(raw_starters) < 9:
        return {
            "confirmed": False,
            "formation": (roster_node or {}).get("formation") or None,
            "starters": [],
            "confirmedAvgOvr": None,
            "bestAvgOvr": best_avg,
            "ovrDrop": 0.0,
            "rotatedCoreCount": 0,
            "rotatedCoreNames": [],
            "missingKeyRoles": [],
            "rotationLevel": "full_strength",
            "summaryZh": "官方首发尚未公布（通常于赛前 45~60 分钟发布）",
        }

    confirmed_entries: list[dict[str, Any]] = []
    confirmed_card_ids: set[str] = set()
    ovr_vals: list[float] = []

    for st in raw_starters[:11]:
        ath = st.get("athlete") or {}
        aid = str(ath.get("id") or "")
        disp_name = str(ath.get("displayName") or ath.get("shortName") or "首发球员").strip()
        pos_abbr = str(((st.get("position") or {}).get("abbreviation")) or "").upper()
        if pos_abbr == "G":
            pos_abbr = "GK"
        jersey = str(st.get("jersey") or "")

        matched = by_espn_id.get(aid) or by_name.get(norm_text(disp_name)) or by_name.get(norm_text(ath.get("shortName") or ""))
        c_ovr: float | None = float(matched["ovr"]) if matched else None
        if matched:
            confirmed_card_ids.add(matched["id"])
            ovr_vals.append(c_ovr)
        else:
            # Unlisted academy/new youth starter typically below core average
            ovr_vals.append(max(64.0, (best_avg or 75.0) - 7.5))

        confirmed_entries.append(
            {
                "espnId": aid,
                "cardId": matched["id"] if matched else None,
                "name": (matched.get("nameZh") or matched.get("shortName") or disp_name) if matched else disp_name,
                "position": (matched.get("position") if matched else (pos_abbr or "MF")),
                "jersey": jersey,
                "ovr": int(round(c_ovr)) if c_ovr is not None else None,
                "isRegularCore": bool(matched and matched["id"] in best_id_set),
            }
        )

    confirmed_avg = round(sum(ovr_vals) / max(1, len(ovr_vals)), 1)
    ovr_drop = round(confirmed_avg - (best_avg or confirmed_avg), 1)

    missing_core = [p for p in best_xi if p["id"] not in confirmed_card_ids]
    missing_core.sort(key=lambda p: -float(p.get("ovr") or 0))
    rotated_names = [str(p.get("nameZh") or p.get("shortName") or p.get("name")) for p in missing_core[:5]]
    rotated_cnt = len(missing_core)

    # Key structural role checks (GK #1, top attacker, top midfielder, top defender)
    missing_roles: list[str] = []
    if gks and gks[0]["id"] not in confirmed_card_ids and float(gks[0].get("ovr") or 0) >= 75:
        missing_roles.append(f"主力门将缺阵({gks[0].get('nameZh') or gks[0].get('shortName')})")
    fw_cores = [p for p in best_xi if p.get("positionGroup") == "FWD"]
    if fw_cores and fw_cores[0]["id"] not in confirmed_card_ids and float(fw_cores[0].get("ovr") or 0) >= 78:
        missing_roles.append(f"锋线头牌缺席({fw_cores[0].get('nameZh') or fw_cores[0].get('shortName')})")
    mid_cores = [p for p in best_xi if p.get("positionGroup") == "MID"]
    if mid_cores and mid_cores[0]["id"] not in confirmed_card_ids and float(mid_cores[0].get("ovr") or 0) >= 78:
        missing_roles.append(f"中场核心缺席({mid_cores[0].get('nameZh') or mid_cores[0].get('shortName')})")
    def_cores = [p for p in best_xi if p.get("positionGroup") == "DEF"]
    if def_cores and def_cores[0]["id"] not in confirmed_card_ids and float(def_cores[0].get("ovr") or 0) >= 78:
        missing_roles.append(f"防线统帅缺席({def_cores[0].get('nameZh') or def_cores[0].get('shortName')})")

    if rotated_cnt >= 4 or ovr_drop <= -2.4:
        rot_level = "heavy"
        summary = (
            f"官方首发大轮换：{rotated_cnt}名常规主力缺席"
            f"（{'、'.join(rotated_names[:3])}），首发均评较最强阵降 {ovr_drop:+.1f}"
        )
    elif rotated_cnt >= 2 or ovr_drop <= -1.0 or len(missing_roles) >= 1:
        rot_level = "minor"
        summary = (
            f"官方首发局部轮换：{rotated_cnt}名主力未首发"
            f"（{'、'.join(rotated_names[:2]) if rotated_names else '常规微调'}），均评变化 {ovr_drop:+.1f}"
        )
    else:
        rot_level = "full_strength"
        summary = f"官方首发全主力出战（首发均评 {confirmed_avg:.1f} vs 理论最强 {best_avg or confirmed_avg:.1f}）"

    return {
        "confirmed": True,
        "formation": (roster_node or {}).get("formation") or None,
        "starters": confirmed_entries,
        "confirmedAvgOvr": confirmed_avg,
        "bestAvgOvr": best_avg,
        "ovrDrop": ovr_drop,
        "rotatedCoreCount": rotated_cnt,
        "rotatedCoreNames": rotated_names,
        "missingKeyRoles": missing_roles[:3],
        "rotationLevel": rot_level,
        "summaryZh": summary,
    }


def fetch_official_lineups_for_imminent_matches(
    final_matches: list[dict[str, Any]],
    cards_by_club: dict[str, list[dict[str, Any]]],
    refresh: bool = False,
    imminent_only: bool = False,
) -> tuple[int, int]:
    """
    Fetches ESPN match summary confirmed lineups for imminent pre-match & live matches.
    Returns (confirmed_count, probed_count).
    """
    now_utc = datetime.now(timezone.utc)
    fetched_count = 0
    probed_count = 0
    max_hours = 2.0 if imminent_only else 3.5
    force_refresh = refresh or imminent_only

    for m in final_matches:
        st = m.get("status")
        # Strict Pre-Kickoff Lock: NEVER probe or overwrite pre-match officialLineups once kickoff arrives or status != 'pre'
        if st != "pre":
            continue
        try:
            dt_utc = datetime.fromisoformat(str(m["kickoffUtc"]).replace("Z", "+00:00"))
        except ValueError:
            continue
        hours_to_ko = (dt_utc - now_utc).total_seconds() / 3600.0
        # Strictly require 0.0 < hours_to_ko <= max_hours (strictly before kickoff!)
        if not (0.0 < hours_to_ko <= max_hours):
            continue

        lid = m["leagueId"]
        eid = m["id"]
        cache_rel = f"espn/summaries/{lid}_{eid}.json"
        cache_file = CACHE_DIR / cache_rel
        if not force_refresh and not cache_file.exists():
            continue
        probed_count += 1
        try:
            url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/summary?event={eid}"
            s_data = fetch_cached(url, cache_rel, refresh=force_refresh)
        except Exception:
            continue

        rosters = s_data.get("rosters") or []
        if len(rosters) < 2:
            continue
        h_roster = next((r for r in rosters if r.get("homeAway") == "home"), rosters[0])
        a_roster = next((r for r in rosters if r.get("homeAway") == "away"), rosters[1])

        h_lineup = build_team_official_lineup(h_roster, cards_by_club.get(m["homeClubId"], []))
        a_lineup = build_team_official_lineup(a_roster, cards_by_club.get(m["awayClubId"], []))
        if h_lineup["confirmed"] or a_lineup["confirmed"]:
            m["officialLineups"] = {
                "fetchedAt": datetime.now(BJ_TZ).strftime("%Y-%m-%d %H:%M"),
                "fetchedAtIso": datetime.now(timezone.utc).isoformat(),
                "minutesToKickoff": int(round(hours_to_ko * 60.0)),
                "source": "espn_summary",
                "home": h_lineup,
                "away": a_lineup,
            }
            fetched_count += 1
    return fetched_count, probed_count


def build_match_hub(refresh: bool = False, imminent_lineups: bool = False) -> None:
    run_started_iso = now_utc_iso()
    run_t0 = datetime.now(timezone.utc)
    pipeline_logs: list[dict[str, Any]] = []
    latest_month, club_map, card_by_id, coach_by_club, card_by_league_name = load_latest_cards_context()
    historical_club_maps, historical_coach_maps = load_historical_monthly_ratings(
        club_map, card_by_id, coach_by_club
    )
    available_month_keys = sorted(k for k in historical_club_maps.keys() if k != "__base__")
    coaches_reg: dict[str, Any] = json.loads(COACHES_FILE.read_text(encoding="utf-8"))

    if refresh:
        now_bj = datetime.now(BJ_TZ)
        all_yms, live_yms = active_season_yyyymm_list(now_bj)
        print(f"[MatchHub] Refreshing Top-5 League standings & active scoreboards ({sorted(live_yms)})...")
        api_t0 = datetime.now(timezone.utc)
        st_ok, st_fail = 0, 0
        sb_ok, sb_fail = 0, 0
        cup_ok, cup_fail = 0, 0
        for lg in LEAGUES:
            lid = lg["id"]
            # 1. Refresh official league standings & qualification zones
            try:
                st_url = f"https://site.api.espn.com/apis/v2/sports/soccer/{lid}/standings"
                fetch_cached(st_url, f"espn/{lid}_standings.json", refresh=True)
                st_ok += 1
            except Exception as err:
                st_fail += 1
                print(f"  [WARN] Standings refresh warning for {lid}: {err}")

            # 2. Refresh active window scoreboards; ensure earlier season months exist in cache
            for ym in all_yms:
                should_force = ym in live_yms
                try:
                    url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/scoreboard?dates={ym}"
                    fetch_cached(url, f"espn/scoreboards/{lid}_{ym}.json", refresh=should_force)
                    sb_ok += 1
                except Exception as err:
                    sb_fail += 1
                    print(f"  [WARN] Scoreboard fetch warning for {lid} {ym}: {err}")

        # 3. Refresh European & Domestic Cup scoreboards for cross-competition fatigue & rotation tracking
        print(f"[MatchHub] Refreshing European & Domestic Cup schedules ({len(EXTRA_CUPS)} competitions)...")
        for cup in EXTRA_CUPS:
            slug = cup["slug"]
            for ym in all_yms:
                should_force = ym in live_yms
                try:
                    url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={ym}"
                    fetch_cached(url, f"espn/cups/{slug}_{ym}.json", refresh=should_force)
                    cup_ok += 1
                except Exception as err:
                    cup_fail += 1
                    print(f"  [WARN] Cup scoreboard warning for {slug} {ym}: {err}")

        api_dur_ms = int((datetime.now(timezone.utc) - api_t0).total_seconds() * 1000)
        tot_fail = st_fail + sb_fail + cup_fail
        pipeline_logs.append(
            make_log_entry(
                category="api_fetch",
                level="warn" if tot_fail > 0 else "success",
                source="ESPN 五大联赛赛程、积分榜与欧战杯赛接口",
                action="MATCH_HUB_ESPN_REFRESH",
                title=f"管线增量拉取 ESPN 五大联赛与 9 项杯赛数据（失败 {tot_fail} 项）" if tot_fail else "管线增量拉取 ESPN 五大联赛与 9 项杯赛数据完成",
                summary=f"积分榜成功 {st_ok}/{st_ok + st_fail} · 联赛月度赛程成功 {sb_ok}/{sb_ok + sb_fail} · 欧战/国内杯赛赛程成功 {cup_ok}/{cup_ok + cup_fail}（刷新窗口 {','.join(sorted(live_yms))}）",
                league_id="all",
                league_name="五大联赛",
                endpoint="https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard & standings",
                http_status=200 if (st_ok + sb_ok) > 0 else 502,
                duration_ms=api_dur_ms,
                record_count=st_ok + sb_ok + cup_ok,
                details={
                    "standings": {"ok": st_ok, "fail": st_fail},
                    "scoreboards": {"ok": sb_ok, "fail": sb_fail},
                    "cups": {"ok": cup_ok, "fail": cup_fail},
                    "liveMonths": sorted(live_yms),
                },
            )
        )
    elif imminent_lineups:
        # Lightweight pre-kickoff refresh: update current month scoreboards for closing odds + ensure base caches exist
        now_bj = datetime.now(BJ_TZ)
        all_yms, live_yms = active_season_yyyymm_list(now_bj)
        cur_ym = now_bj.strftime("%Y%m")
        print(f"[MatchHub] Pre-Kickoff Lineup Sync: refreshing current-month ({cur_ym}) closing odds & scoreboards...")
        api_t0 = datetime.now(timezone.utc)
        sb_ok, sb_fail = 0, 0
        for lg in LEAGUES:
            lid = lg["id"]
            st_cache = CACHE_DIR / f"espn/{lid}_standings.json"
            if not st_cache.exists():
                try:
                    fetch_cached(f"https://site.api.espn.com/apis/v2/sports/soccer/{lid}/standings", f"espn/{lid}_standings.json", refresh=False)
                except Exception:
                    pass
            for ym in all_yms:
                should_force = ym == cur_ym or ym in live_yms
                sb_cache = CACHE_DIR / f"espn/scoreboards/{lid}_{ym}.json"
                if not should_force and sb_cache.exists():
                    continue
                try:
                    url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/scoreboard?dates={ym}"
                    fetch_cached(url, f"espn/scoreboards/{lid}_{ym}.json", refresh=(ym == cur_ym))
                    sb_ok += 1
                except Exception as err:
                    sb_fail += 1
                    print(f"  [WARN] Imminent scoreboard refresh warning for {lid} {ym}: {err}")
        api_dur_ms = int((datetime.now(timezone.utc) - api_t0).total_seconds() * 1000)
        pipeline_logs.append(
            make_log_entry(
                category="api_fetch",
                level="warn" if sb_fail > 0 else "success",
                source="ESPN 临场收盘赔率与官方首发巡检接口",
                action="IMMINENT_LINEUP_ODDS_SYNC",
                title=f"赛前临场窗口拉取五大联赛当月收盘盘口与赛程（成功 {sb_ok} 组）",
                summary=f"轻量临场巡检刷新 {cur_ym} 赛程与临场欧亚盘口（成功 {sb_ok} / 失败 {sb_fail}），随后进入赛前官方 11 人首发探测",
                league_id="all",
                league_name="五大联赛",
                endpoint=f"https://site.api.espn.com/apis/site/v2/sports/soccer/{{league}}/scoreboard?dates={cur_ym}",
                http_status=200 if sb_ok > 0 else 502,
                duration_ms=api_dur_ms,
                record_count=sb_ok,
                details={"curMonth": cur_ym, "ok": sb_ok, "fail": sb_fail},
            )
        )

    standings_info = load_standings_zones()

    existing_settled_by_id: dict[str, dict[str, Any]] = {}
    existing_hub_path = OUTPUT_DIR / "match_hub.json"
    if not refresh and existing_hub_path.exists():
        try:
            ex_hub = json.loads(existing_hub_path.read_text(encoding="utf-8"))
            for em in ex_hub.get("matches") or []:
                if isinstance(em, dict) and em.get("status") == "post" and em.get("homeScore") is not None:
                    existing_settled_by_id[str(em.get("id"))] = em
        except Exception:
            pass

    sb_dir = CACHE_DIR / "espn" / "scoreboards"
    raw_events_by_id: dict[str, tuple[str, dict[str, Any]]] = {}

    for lg in LEAGUES:
        lid = lg["id"]
        for sb_file in sorted(sb_dir.glob(f"{lid}_*.json")):
            try:
                sb_data = json.loads(sb_file.read_text(encoding="utf-8"))
            except Exception:
                continue
            for ev in sb_data.get("events", []):
                eid = str(ev.get("id") or "")
                if eid:
                    raw_events_by_id[eid] = (lid, ev)

    print(f"[MatchHub] Loaded {len(raw_events_by_id)} unique Top-5 European League fixtures.")

    league_meta_map = {lg["id"]: lg for lg in LEAGUES}

    # First pass: parse core fixture list & sort chronologically
    prelim_matches: list[dict[str, Any]] = []
    for eid, (lid, ev) in raw_events_by_id.items():
        comp = (ev.get("competitions") or [{}])[0]
        competitors = comp.get("competitors") or []
        if len(competitors) != 2:
            continue

        home_node = next((c for c in competitors if c.get("homeAway") == "home"), competitors[0])
        away_node = next((c for c in competitors if c.get("homeAway") == "away"), competitors[1])

        h_tid = str((home_node.get("team") or {}).get("id") or "")
        a_tid = str((away_node.get("team") or {}).get("id") or "")
        h_cid = f"{lid}_{h_tid}"
        a_cid = f"{lid}_{a_tid}"

        h_club = club_map.get(h_cid)
        a_club = club_map.get(a_cid)

        h_raw_name = (home_node.get("team") or {}).get("displayName") or "Home"
        a_raw_name = (away_node.get("team") or {}).get("displayName") or "Away"
        h_zh = (h_club["nameZh"] if h_club else (coaches_reg.get(h_raw_name, {}).get("clubNameZh") or h_raw_name))
        a_zh = (a_club["nameZh"] if a_club else (coaches_reg.get(a_raw_name, {}).get("clubNameZh") or a_raw_name))
        h_logo = (h_club["logo"] if h_club else ((home_node.get("team") or {}).get("logo") or ""))
        a_logo = (a_club["logo"] if a_club else ((away_node.get("team") or {}).get("logo") or ""))

        raw_date = comp.get("date") or ev.get("date") or ""
        try:
            dt_utc = datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
        except ValueError:
            continue
        dt_bj = dt_utc.astimezone(BJ_TZ)

        st_type = (comp.get("status") or ev.get("status") or {}).get("type") or {}
        state = st_type.get("state") or "pre"
        if state not in ("pre", "in", "post"):
            state = "post" if st_type.get("completed") else "pre"

        disp_clock = (comp.get("status") or ev.get("status") or {}).get("displayClock") or ""
        short_det = st_type.get("shortDetail") or ""
        if state == "post":
            status_label = "完"
        elif state == "in":
            status_label = "中场" if "HT" in short_det.upper() else (disp_clock or "进行中")
        else:
            status_label = "未"

        if state in ("in", "post"):
            try:
                h_score: int | None = int(float(home_node.get("score", 0)))
                a_score: int | None = int(float(away_node.get("score", 0)))
            except (TypeError, ValueError):
                h_score, a_score = 0, 0
        else:
            h_score, a_score = None, None

        # Parse events (goals, assists, cards) & compute HT score
        events_parsed: list[dict[str, Any]] = []
        ht_h = 0
        ht_a = 0
        h_yc = 0
        a_yc = 0
        h_rc = 0
        a_rc = 0

        for det in comp.get("details") or []:
            det_team_id = str((det.get("team") or {}).get("id") or "")
            side = "home" if det_team_id == h_tid else ("away" if det_team_id == a_tid else "home")
            clock_str = ((det.get("clock") or {}).get("displayValue")) or ""
            min_disp, min_sort, is_first_half = parse_minute_info(clock_str)

            is_scoring = bool(det.get("scoringPlay")) and not bool(det.get("shootout"))
            is_own = bool(det.get("ownGoal"))
            is_pen = bool(det.get("penaltyKick"))
            is_rc = bool(det.get("redCard"))
            is_yc = bool(det.get("yellowCard")) and not is_rc

            if not (is_scoring or is_rc or is_yc):
                continue

            if is_scoring and is_first_half:
                if side == "home":
                    ht_h += 1
                else:
                    ht_a += 1

            if is_rc:
                if side == "home":
                    h_rc += 1
                else:
                    a_rc += 1
            elif is_yc:
                if side == "home":
                    h_yc += 1
                else:
                    a_yc += 1

            athletes = det.get("athletesInvolved") or []
            p_name = ""
            p_card_id: str | None = None
            p_aid = ""
            ast_name: str | None = None
            ast_card_id: str | None = None
            ast_aid = ""

            if athletes:
                a0 = athletes[0]
                p_aid = str(a0.get("id") or "")
                raw_full = (a0.get("fullName") or a0.get("displayName") or "").strip()
                raw_short = (a0.get("shortName") or raw_full).strip()
                cand_cid = f"p_{lid}_{p_aid}" if p_aid else ""
                matched_card = card_by_id.get(cand_cid) or card_by_league_name.get((lid, norm_text(raw_full)))
                if matched_card:
                    p_card_id = matched_card["id"]
                    p_name = matched_card.get("nameZh") or matched_card.get("shortName") or raw_short
                else:
                    p_name = STAR_NAMES_ZH.get(norm_text(raw_full)) or STAR_NAMES_ZH.get(norm_text(raw_short)) or raw_short

            if is_scoring and not is_own and len(athletes) >= 2:
                a1 = athletes[1]
                ast_aid = str(a1.get("id") or "")
                raw_afull = (a1.get("fullName") or a1.get("displayName") or "").strip()
                raw_ashort = (a1.get("shortName") or raw_afull).strip()
                cand_acid = f"p_{lid}_{ast_aid}" if ast_aid else ""
                matched_acard = card_by_id.get(cand_acid) or card_by_league_name.get((lid, norm_text(raw_afull)))
                if matched_acard:
                    ast_card_id = matched_acard["id"]
                    ast_name = matched_acard.get("nameZh") or matched_acard.get("shortName") or raw_ashort
                else:
                    ast_name = STAR_NAMES_ZH.get(norm_text(raw_afull)) or STAR_NAMES_ZH.get(norm_text(raw_ashort)) or raw_ashort

            ev_type = "own_goal" if (is_scoring and is_own) else (
                "penalty" if (is_scoring and is_pen) else (
                    "goal" if is_scoring else ("red" if is_rc else "yellow")
                )
            )

            events_parsed.append(
                {
                    "minute": min_disp,
                    "sortKey": min_sort,
                    "side": side,
                    "type": ev_type,
                    "playerName": p_name or ("球员" if not is_scoring else "进球球员"),
                    "playerId": p_card_id,
                    "espnAthleteId": p_aid,
                    "assistName": ast_name,
                    "assistId": ast_card_id,
                    "assistEspnId": ast_aid,
                }
            )

        events_parsed.sort(key=lambda x: x["sortKey"])

        # Clamp HT score to final score in case an API detail lacked timestamp
        if h_score is not None and a_score is not None:
            ht_h = min(ht_h, h_score)
            ht_a = min(ht_a, a_score)

        # Team technical statistics
        def stat_map(comp_node: dict[str, Any]) -> dict[str, float]:
            out: dict[str, float] = {}
            for s in comp_node.get("statistics") or []:
                nm = s.get("name")
                dv = s.get("displayValue")
                if nm and dv is not None:
                    try:
                        out[nm] = float(str(dv).replace("%", ""))
                    except ValueError:
                        pass
            return out

        hs_map = stat_map(home_node)
        as_map = stat_map(away_node)
        has_tech_stats = state in ("in", "post") and ("possessionPct" in hs_map or "totalShots" in hs_map)
        tech_stats = (
            {
                "possession": [round(hs_map.get("possessionPct", 50.0), 1), round(as_map.get("possessionPct", 50.0), 1)],
                "shots": [int(hs_map.get("totalShots", 0)), int(as_map.get("totalShots", 0))],
                "shotsOnTarget": [int(hs_map.get("shotsOnTarget", 0)), int(as_map.get("shotsOnTarget", 0))],
                "corners": [int(hs_map.get("wonCorners", 0)), int(as_map.get("wonCorners", 0))],
                "fouls": [int(hs_map.get("foulsCommitted", 0)), int(as_map.get("foulsCommitted", 0))],
            }
            if has_tech_stats
            else None
        )

        venue_name = ((comp.get("venue") or ev.get("venue") or {}).get("fullName")) or ""

        # Offline cache guard: if local scoreboard cache predates an already-settled match in match_hub.json,
        # preserve the completed score, cards, events, and stats so offline builds never regress post -> pre.
        ex_post = existing_settled_by_id.get(eid)
        if state != "post" and ex_post is not None:
            state = "post"
            status_label = "完"
            h_score = ex_post.get("homeScore")
            a_score = ex_post.get("awayScore")
            ht_h = ex_post.get("htHomeScore") or 0
            ht_a = ex_post.get("htAwayScore") or 0
            h_yc = int(ex_post.get("homeYellowCards") or 0)
            a_yc = int(ex_post.get("awayYellowCards") or 0)
            h_rc = int(ex_post.get("homeRedCards") or 0)
            a_rc = int(ex_post.get("awayRedCards") or 0)
            if not events_parsed and ex_post.get("events"):
                events_parsed = [
                    {
                        "minute": e.get("minute", ""),
                        "sortKey": idx,
                        "side": e.get("side", "home"),
                        "type": e.get("type", "goal"),
                        "playerName": e.get("playerName", ""),
                        "playerId": e.get("playerId"),
                        "assistName": e.get("assistName"),
                        "assistId": e.get("assistId"),
                    }
                    for idx, e in enumerate(ex_post["events"])
                ]
            if tech_stats is None and ex_post.get("stats"):
                tech_stats = ex_post["stats"]
                has_tech_stats = True
                hs_map["wonCorners"] = float(ex_post.get("homeCorners") or 0)
                as_map["wonCorners"] = float(ex_post.get("awayCorners") or 0)

        prelim_matches.append(
            {
                "id": eid,
                "leagueId": lid,
                "leagueName": league_meta_map[lid]["name"],
                "dtUtc": dt_utc,
                "dtBj": dt_bj,
                "kickoffUtc": dt_utc.isoformat(),
                "dateBj": dt_bj.strftime("%Y-%m-%d"),
                "timeBj": dt_bj.strftime("%H:%M"),
                "month": dt_bj.strftime("%Y-%m"),
                "venue": venue_name,
                "status": state,
                "statusLabel": status_label,
                "homeClubId": h_cid,
                "homeNameZh": h_zh,
                "homeLogo": h_logo,
                "homeRank": (standings_info.get(h_cid) or {}).get("rank") or (h_club["rank"] if h_club else 10),
                "homeFormRaw": home_node.get("form") or "",
                "awayClubId": a_cid,
                "awayNameZh": a_zh,
                "awayLogo": a_logo,
                "awayRank": (standings_info.get(a_cid) or {}).get("rank") or (a_club["rank"] if a_club else 10),
                "awayFormRaw": away_node.get("form") or "",
                "homeScore": h_score,
                "awayScore": a_score,
                "htHomeScore": ht_h if h_score is not None else None,
                "htAwayScore": ht_a if a_score is not None else None,
                "homeYellowCards": h_yc,
                "awayYellowCards": a_yc,
                "homeRedCards": h_rc,
                "awayRedCards": a_rc,
                "homeCorners": int(hs_map.get("wonCorners", 0)) if has_tech_stats else None,
                "awayCorners": int(as_map.get("wonCorners", 0)) if has_tech_stats else None,
                "events": events_parsed,
                "stats": tech_stats,
                "rawOdds": comp.get("odds"),
            }
        )

    prelim_matches.sort(key=lambda m: (m["dtUtc"], m["leagueId"], m["id"]))

    # Assign 500.com-style daily issueCode (e.g. 周六001 .. 周六032) & per-team schedule timeline (restDays / round)
    daily_counter: dict[str, int] = defaultdict(int)
    club_timeline: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for m in prelim_matches:
        d_bj = m["dateBj"]
        daily_counter[d_bj] += 1
        seq = daily_counter[d_bj]
        wd = WEEKDAY_ZH[m["dtBj"].weekday()]
        m["issueCode"] = f"{wd}{seq:03d}"
        club_timeline[m["homeClubId"]].append(m)
        club_timeline[m["awayClubId"]].append(m)

    # Load European & Domestic Cup fixtures involving Top-5 clubs and merge into full cross-competition timeline
    espn_tid_to_club_id: dict[str, str] = {}
    for cid in club_map:
        if "_" in cid:
            espn_tid_to_club_id[cid.split("_", 1)[1]] = cid

    full_club_timeline: dict[str, list[dict[str, Any]]] = {
        cid: [
            {
                "id": x["id"],
                "dtUtc": x["dtUtc"],
                "dateBj": x["dateBj"],
                "competition": None,
                "isEuropean": False,
                "homeClubId": x["homeClubId"],
                "awayClubId": x["awayClubId"],
                "homeNameZh": x["homeNameZh"],
                "awayNameZh": x["awayNameZh"],
                "scoreText": f"{x['homeScore']}-{x['awayScore']}" if x["homeScore"] is not None else None,
            }
            for x in c_list
        ]
        for cid, c_list in club_timeline.items()
    }

    cups_dir = CACHE_DIR / "espn" / "cups"
    seen_cup_eids: set[str] = set()
    cup_links_added = 0
    if cups_dir.exists():
        for cup in EXTRA_CUPS:
            slug = cup["slug"]
            comp_name = cup["name"]
            is_euro = bool(cup["isEuropean"])
            for cf in sorted(cups_dir.glob(f"{slug}_*.json")):
                try:
                    cdata = json.loads(cf.read_text(encoding="utf-8"))
                except Exception:
                    continue
                for ev in cdata.get("events", []):
                    ceid = f"{slug}:{ev.get('id')}"
                    if ceid in seen_cup_eids:
                        continue
                    seen_cup_eids.add(ceid)
                    ccomp = (ev.get("competitions") or [{}])[0]
                    comps_arr = ccomp.get("competitors") or []
                    if len(comps_arr) != 2:
                        continue
                    hn = next((c for c in comps_arr if c.get("homeAway") == "home"), comps_arr[0])
                    an = next((c for c in comps_arr if c.get("homeAway") == "away"), comps_arr[1])
                    htid = str((hn.get("team") or {}).get("id") or "")
                    atid = str((an.get("team") or {}).get("id") or "")
                    hcid = espn_tid_to_club_id.get(htid)
                    acid = espn_tid_to_club_id.get(atid)
                    if not hcid and not acid:
                        continue
                    raw_dt = ccomp.get("date") or ev.get("date") or ""
                    try:
                        cdt_utc = datetime.fromisoformat(raw_dt.replace("Z", "+00:00"))
                    except ValueError:
                        continue
                    cdt_bj = cdt_utc.astimezone(BJ_TZ)
                    h_raw = (hn.get("team") or {}).get("displayName") or "Home"
                    a_raw = (an.get("team") or {}).get("displayName") or "Away"
                    h_nm = (club_map[hcid]["nameZh"] if hcid and hcid in club_map else (coaches_reg.get(h_raw, {}).get("clubNameZh") or h_raw))
                    a_nm = (club_map[acid]["nameZh"] if acid and acid in club_map else (coaches_reg.get(a_raw, {}).get("clubNameZh") or a_raw))
                    st_state = ((ccomp.get("status") or ev.get("status") or {}).get("type") or {}).get("state") or "pre"
                    sc_txt = f"{hn.get('score', 0)}-{an.get('score', 0)}" if st_state in ("in", "post") else None
                    entry = {
                        "id": ceid,
                        "dtUtc": cdt_utc,
                        "dateBj": cdt_bj.strftime("%Y-%m-%d"),
                        "competition": comp_name,
                        "isEuropean": is_euro,
                        "homeClubId": hcid or f"ext_{htid}",
                        "awayClubId": acid or f"ext_{atid}",
                        "homeNameZh": h_nm,
                        "awayNameZh": a_nm,
                        "scoreText": sc_txt,
                    }
                    if hcid:
                        full_club_timeline.setdefault(hcid, []).append(entry)
                        cup_links_added += 1
                    if acid:
                        full_club_timeline.setdefault(acid, []).append(entry)
                        cup_links_added += 1

    for cid in full_club_timeline:
        full_club_timeline[cid].sort(key=lambda x: x["dtUtc"])
    if cup_links_added > 0:
        print(f"[MatchHub] Merged {cup_links_added} European/Domestic cup club appearances into schedule timelines.")

    # Compute rest days, next match gap days, and estimated league round number
    club_match_idx: dict[tuple[str, str], int] = {}
    for cid, c_matches in club_timeline.items():
        st_played = (standings_info.get(cid) or {}).get("played", 0)
        completed_in_cache = sum(1 for x in c_matches if x["status"] == "post")
        round_offset = max(0, st_played - completed_in_cache)
        for idx, m in enumerate(c_matches):
            club_match_idx[(cid, m["id"])] = round_offset + idx + 1

    # Second pass: compute FIFA Poisson AI prediction, odds, and settled handicap/OU
    recent_results_by_club: dict[str, list[str]] = defaultdict(list)

    final_matches: list[dict[str, Any]] = []

    for m in prelim_matches:
        h_cid = m["homeClubId"]
        a_cid = m["awayClubId"]
        eid = m["id"]

        # Estimate round label
        r_num = max(club_match_idx.get((h_cid, eid), 1), club_match_idx.get((a_cid, eid), 1))
        m["round"] = r_num
        m["roundLabel"] = f"第{r_num}轮"

        # Cross-competition rest days, next fixture gap, and European/Cup congestion alerts
        def calc_gaps(cid: str) -> dict[str, Any]:
            tl = full_club_timeline.get(cid) or []
            pos = next((i for i, x in enumerate(tl) if x["id"] == eid), -1)
            prev_days: int | None = None
            prev_comp: str | None = None
            prev_opp: str | None = None
            prev_is_euro = False
            prev_was_away = False
            next_days: int | None = None
            next_comp: str | None = None
            next_opp: str | None = None
            next_is_euro = False
            nearby_cups: list[dict[str, Any]] = []

            if pos > 0:
                prv = tl[pos - 1]
                prev_days = max(1, int(round((m["dtUtc"] - prv["dtUtc"]).total_seconds() / 86400.0)))
                prev_comp = prv["competition"]
                prev_is_euro = bool(prv["isEuropean"])
                is_h = prv["homeClubId"] == cid
                prev_was_away = not is_h
                opp_zh = prv["awayNameZh"] if is_h else prv["homeNameZh"]
                ha_tag = "主" if is_h else "客"
                prev_opp = f"[{prev_comp}]{ha_tag}战{opp_zh}" if prev_comp else f"{ha_tag}战{opp_zh}"

            if pos >= 0 and pos + 1 < len(tl):
                nxt = tl[pos + 1]
                next_days = max(1, int(round((nxt["dtUtc"] - m["dtUtc"]).total_seconds() / 86400.0)))
                next_comp = nxt["competition"]
                next_is_euro = bool(nxt["isEuropean"])
                is_h = nxt["homeClubId"] == cid
                opp_zh = nxt["awayNameZh"] if is_h else nxt["homeNameZh"]
                ha_tag = "主" if is_h else "客"
                next_opp = f"[{next_comp}]{ha_tag}战{opp_zh}" if next_comp else f"{ha_tag}战{opp_zh}"

            # Collect cup matches within ±10 days for UI transparency
            for item in tl:
                if not item["competition"]:
                    continue
                delta_days = (item["dtUtc"] - m["dtUtc"]).total_seconds() / 86400.0
                if -10.5 <= delta_days <= 10.5 and abs(delta_days) > 0.2:
                    is_h = item["homeClubId"] == cid
                    nearby_cups.append(
                        {
                            "competition": item["competition"],
                            "isEuropean": bool(item["isEuropean"]),
                            "dateBj": item["dateBj"],
                            "opponent": item["awayNameZh"] if is_h else item["homeNameZh"],
                            "isHome": is_h,
                            "gapDays": max(1, int(round(abs(delta_days)))),
                            "direction": "prev" if delta_days < 0 else "next",
                            "scoreText": item.get("scoreText"),
                        }
                    )
            nearby_cups.sort(key=lambda c: c["gapDays"])

            alerts: list[str] = []
            if prev_comp and prev_days is not None and prev_days <= 4:
                tag_type = "欧战双赛疲劳" if prev_is_euro else "杯赛双赛消耗"
                alerts.append(f"{prev_days}天前刚踢完{prev_opp}({tag_type})")
            if next_comp and next_days is not None and next_days <= 4:
                tag_type = "欧战前防留力轮换" if next_is_euro else "杯赛前防轮换"
                alerts.append(f"{next_days}天后将迎{next_opp}({tag_type})")

            return {
                "restDays": prev_days,
                "prevComp": prev_comp,
                "prevOpp": prev_opp,
                "prevIsEuro": prev_is_euro,
                "prevWasAway": prev_was_away,
                "nextGapDays": next_days,
                "nextComp": next_comp,
                "nextOpp": next_opp,
                "nextIsEuro": next_is_euro,
                "alert": "；".join(alerts) if alerts else None,
                "cups": nearby_cups[:3],
            }

        h_gap = calc_gaps(h_cid)
        a_gap = calc_gaps(a_cid)
        h_rest, h_next_gap, h_next_opp = h_gap["restDays"], h_gap["nextGapDays"], h_gap["nextOpp"]
        a_rest, a_next_gap, a_next_opp = a_gap["restDays"], a_gap["nextGapDays"], a_gap["nextOpp"]

        # FIFA squad & coach ratings (ZERO future leakage: completed matches only see strictly prior month or pre-season baseOvr!)
        if m["status"] == "pre":
            eff_club_map = club_map
            eff_coach_map = coach_by_club
        else:
            prior_mkey = resolve_prior_month_key(m["month"], available_month_keys)
            eff_club_map = historical_club_maps.get(prior_mkey) or historical_club_maps["__base__"]
            eff_coach_map = historical_coach_maps.get(prior_mkey) or historical_coach_maps["__base__"]

        h_club = eff_club_map.get(h_cid) or club_map.get(h_cid) or {}
        a_club = eff_club_map.get(a_cid) or club_map.get(a_cid) or {}
        h_coach = eff_coach_map.get(h_cid) or coach_by_club.get(h_cid) or {}
        a_coach = eff_coach_map.get(a_cid) or coach_by_club.get(a_cid) or {}

        h_att = float(h_club.get("attRating") or 78)
        h_mid = float(h_club.get("midRating") or 78)
        h_def = float(h_club.get("defRating") or 78)
        h_ovr = float(h_club.get("avgSquadOvr") or 78)
        h_coach_ovr = float(h_coach.get("ovr") or 79)

        a_att = float(a_club.get("attRating") or 78)
        a_mid = float(a_club.get("midRating") or 78)
        a_def = float(a_club.get("defRating") or 78)
        a_ovr = float(a_club.get("avgSquadOvr") or 78)
        a_coach_ovr = float(a_coach.get("ovr") or 79)

        # Recent 5 form before this match
        def form_score_delta(res_list: list[str], fallback_str: str) -> tuple[str, float]:
            if res_list:
                seq = "".join(res_list[-5:])
            else:
                seq = (fallback_str or "WDLWD")[:5].upper()
            pts = sum(3 if ch == "W" else (1 if ch == "D" else 0) for ch in seq)
            max_pts = max(3, len(seq) * 3)
            return seq, (pts / max_pts) - 0.46  # centered around ~0

        h_form_str, h_form_adj = form_score_delta(recent_results_by_club[h_cid], m["homeFormRaw"])
        a_form_str, a_form_adj = form_score_delta(recent_results_by_club[a_cid], m["awayFormRaw"])

        # Cross-competition fatigue factor (extra weight for midweek European away travel)
        h_fatigue = 0.0
        if h_rest is not None and h_rest <= 3:
            h_fatigue = -0.095 if (h_gap["prevIsEuro"] and h_gap["prevWasAway"]) else (-0.08 if h_gap["prevIsEuro"] else -0.065)
        elif h_rest == 4 and h_gap["prevIsEuro"]:
            h_fatigue = -0.03

        a_fatigue = 0.0
        if a_rest is not None and a_rest <= 3:
            a_fatigue = -0.095 if (a_gap["prevIsEuro"] and a_gap["prevWasAway"]) else (-0.08 if a_gap["prevIsEuro"] else -0.065)
        elif a_rest == 4 and a_gap["prevIsEuro"]:
            a_fatigue = -0.03

        h_attack_edge = ((h_att * 0.62 + h_mid * 0.38 + h_coach_ovr * 0.12) - (a_def * 0.68 + a_mid * 0.32 + a_coach_ovr * 0.10)) / 14.5
        a_attack_edge = ((a_att * 0.62 + a_mid * 0.38 + a_coach_ovr * 0.12) - (h_def * 0.68 + h_mid * 0.32 + h_coach_ovr * 0.10)) / 14.5

        home_xg = round(clamp_float(1.52 * math.exp(h_attack_edge * 0.44 + h_form_adj * 0.22 + h_fatigue), 0.48, 3.35), 2)
        away_xg = round(clamp_float(1.18 * math.exp(a_attack_edge * 0.44 + a_form_adj * 0.22 + a_fatigue), 0.36, 2.95), 2)

        probs = compute_bivariate_probs(home_xg, away_xg)
        fallback_odds = synthesize_calibrated_odds(eid, probs, home_xg, away_xg)
        odds = parse_espn_odds(m["rawOdds"], fallback_odds)

        # Determine AI primary recommendation (3 / 1 / 0), confidence & value edge vs Euro closing odds
        hw_p, dr_p, aw_p = probs["homeWinProb"], probs["drawProb"], probs["awayWinProb"]
        imp_h, imp_d, imp_a = odds["euro"]["impliedProb"]

        edges = [
            ("3", "主胜", round(hw_p - imp_h, 1), hw_p),
            ("1", "平局", round(dr_p - imp_d, 1), dr_p),
            ("0", "客胜", round(aw_p - imp_a, 1), aw_p),
        ]
        best_val = max(edges, key=lambda x: x[2])

        if hw_p >= max(dr_p, aw_p) and hw_p >= 46.0:
            pick_code, pick_label = "3", "主胜"
            confidence = clamp_float(round(hw_p + (h_ovr - a_ovr) * 0.8), 52, 93)
        elif aw_p >= max(hw_p, dr_p) and aw_p >= 44.0:
            pick_code, pick_label = "0", "客胜"
            confidence = clamp_float(round(aw_p + (a_ovr - h_ovr) * 0.8), 50, 91)
        elif hw_p >= aw_p:
            pick_code, pick_label = "3/1", "主不败"
            confidence = clamp_float(round((hw_p + dr_p) * 0.82), 55, 86)
        else:
            pick_code, pick_label = "1/0", "客不败"
            confidence = clamp_float(round((aw_p + dr_p) * 0.82), 55, 86)

        is_banker = (hw_p >= 60.0 or aw_p >= 57.0)
        has_value_edge = best_val[2] >= 4.2 and best_val[3] >= 24.0

        # Build concise Chinese AI pre-match intelligence brief
        ovr_gap = round(h_ovr - a_ovr, 1)
        strength_phrase = (
            f"{m['homeNameZh']}阵容动态均评领先 {ovr_gap:+.1f} 点（锋线 {int(h_att)} vs 防线 {int(a_def)}）"
            if ovr_gap >= 1.5
            else (
                f"{m['awayNameZh']}客场纸面实力占优（均评高出 {abs(ovr_gap):.1f} 点，锋线 {int(a_att)}）"
                if ovr_gap <= -1.5
                else f"双方 FIFA 阵容战力接近（{h_ovr:.1f} vs {a_ovr:.1f}），胜负取决于临场效率"
            )
        )
        fatigue_phrase = ""
        if h_rest is not None and a_rest is not None and abs(h_rest - a_rest) >= 3:
            more_rest = m["homeNameZh"] if h_rest > a_rest else m["awayNameZh"]
            fatigue_phrase = f"，且{more_rest}比对手多休整 {abs(h_rest - a_rest)} 天体能占优"
        val_phrase = (
            f"；模型{best_val[1]}概率较市场隐含概率高出 +{best_val[2]}%，具备博弈价值。"
            if has_value_edge
            else f"；泊松预期进球 {home_xg:.2f} : {away_xg:.2f}，首选【{pick_label}】。"
        )
        ai_insight = f"{strength_phrase}{fatigue_phrase}{val_phrase}"

        prediction = {
            "homeXg": home_xg,
            "awayXg": away_xg,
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
            "insight": ai_insight,
        }

        # Settled results if completed
        ah_result: str | None = None
        ou_result: str | None = None
        ft_result_code: str | None = None
        ht_ft_zh: str | None = None

        if m["status"] == "post" and m["homeScore"] is not None and m["awayScore"] is not None:
            hs_i, as_i = m["homeScore"], m["awayScore"]
            ah_result = settle_handicap(hs_i, as_i, odds["asian"]["closeLine"])
            ou_result = settle_over_under(hs_i, as_i, odds["overUnder"]["line"])
            ft_result_code = "3" if hs_i > as_i else ("1" if hs_i == as_i else "0")
            ht_ft_zh = ht_ft_code(m["htHomeScore"] or 0, m["htAwayScore"] or 0, hs_i, as_i)

            # Update rolling club form for subsequent chronological fixtures
            recent_results_by_club[h_cid].append("W" if hs_i > as_i else ("D" if hs_i == as_i else "L"))
            recent_results_by_club[a_cid].append("W" if as_i > hs_i else ("D" if hs_i == as_i else "L"))

        # Clean internal temporary event fields while preserving player link
        clean_events = [
            {
                "minute": e["minute"],
                "side": e["side"],
                "type": e["type"],
                "playerName": e["playerName"],
                "playerId": e["playerId"],
                "assistName": e["assistName"],
                "assistId": e["assistId"],
            }
            for e in m["events"]
        ]

        final_matches.append(
            {
                "id": eid,
                "issueCode": m["issueCode"],
                "leagueId": m["leagueId"],
                "leagueName": m["leagueName"],
                "round": m["round"],
                "roundLabel": m["roundLabel"],
                "kickoffUtc": m["kickoffUtc"],
                "dateBj": m["dateBj"],
                "timeBj": m["timeBj"],
                "month": m["month"],
                "venue": m["venue"],
                "status": m["status"],
                "statusLabel": m["statusLabel"],
                "homeClubId": h_cid,
                "homeNameZh": m["homeNameZh"],
                "homeLogo": m["homeLogo"],
                "homeRank": m["homeRank"],
                "homeForm": h_form_str,
                "awayClubId": a_cid,
                "awayNameZh": m["awayNameZh"],
                "awayLogo": m["awayLogo"],
                "awayRank": m["awayRank"],
                "awayForm": a_form_str,
                "homeScore": m["homeScore"],
                "awayScore": m["awayScore"],
                "htHomeScore": m["htHomeScore"],
                "htAwayScore": m["htAwayScore"],
                "homeYellowCards": m["homeYellowCards"],
                "awayYellowCards": m["awayYellowCards"],
                "homeRedCards": m["homeRedCards"],
                "awayRedCards": m["awayRedCards"],
                "homeCorners": m["homeCorners"],
                "awayCorners": m["awayCorners"],
                "scheduleContext": {
                    "homeRestDays": h_rest,
                    "awayRestDays": a_rest,
                    "homeNextGapDays": h_next_gap,
                    "awayNextGapDays": a_next_gap,
                    "homeNextOpponent": h_next_opp,
                    "awayNextOpponent": a_next_opp,
                    "homePrevCompetition": h_gap["prevComp"],
                    "awayPrevCompetition": a_gap["prevComp"],
                    "homePrevOpponent": h_gap["prevOpp"],
                    "awayPrevOpponent": a_gap["prevOpp"],
                    "homeNextCompetition": h_gap["nextComp"],
                    "awayNextCompetition": a_gap["nextComp"],
                    "homeCrossCompAlert": h_gap["alert"],
                    "awayCrossCompAlert": a_gap["alert"],
                    "homeCrossCompMatches": h_gap["cups"],
                    "awayCrossCompMatches": a_gap["cups"],
                },
                "odds": odds,
                "prediction": prediction,
                "settlement": (
                    {
                        "resultCode": ft_result_code,
                        "asianResult": ah_result,
                        "ouResult": ou_result,
                        "htFt": ht_ft_zh,
                    }
                    if ft_result_code is not None
                    else None
                ),
                "events": clean_events,
                "stats": m["stats"],
            }
        )

    # Group player cards by clubId for live starter injury/suspension & official XI rotation evaluation
    cards_by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c_obj in card_by_id.values():
        if c_obj.get("role") == "player":
            cards_by_club[c_obj["clubId"]].append(c_obj)

    # Fetch ESPN official confirmed lineups for imminent pre-match & live matches before AI calibration
    lineup_t0 = datetime.now(timezone.utc)
    lineup_cnt, lineup_probed = fetch_official_lineups_for_imminent_matches(
        final_matches,
        cards_by_club,
        refresh=refresh,
        imminent_only=imminent_lineups,
    )
    lineup_dur_ms = int((datetime.now(timezone.utc) - lineup_t0).total_seconds() * 1000)
    if lineup_cnt > 0:
        print(f"[MatchHub] Attached official ESPN confirmed starting XIs for {lineup_cnt}/{lineup_probed} imminent/live matches.")

    confirmed_lineup_matches = [m for m in final_matches if m.get("officialLineups")]
    for m in confirmed_lineup_matches:
        lu = m["officialLineups"]
        h_lu = lu.get("home") or {}
        a_lu = lu.get("away") or {}
        phase = (
            "confirmed"
            if h_lu.get("confirmed") and a_lu.get("confirmed")
            else "partial"
            if h_lu.get("confirmed") or a_lu.get("confirmed")
            else "awaiting_sheet"
        )
        m_label = f"{m.get('homeNameZh', '')} vs {m.get('awayNameZh', '')}"
        mins_ko = lu.get("minutesToKickoff")
        is_final_lock = bool(phase == "confirmed" and isinstance(mins_ko, (int, float)) and mins_ko <= 24)
        rot_alert = None
        if h_lu.get("rotationLevel") == "heavy" or a_lu.get("rotationLevel") == "heavy":
            rot_alert = "主力大幅轮换预警"
        elif h_lu.get("rotationLevel") == "minor" or a_lu.get("rotationLevel") == "minor":
            rot_alert = "局部轮换调整"
        pipeline_logs.append(
            make_log_entry(
                category="prematch_lineup",
                level="warn" if rot_alert == "主力大幅轮换预警" else ("success" if phase == "confirmed" else "info"),
                source="管线临场官方首发探测 (ESPN Summary)",
                action="PIPELINE_T15_FINAL_LOCKED"
                if is_final_lock
                else ("PIPELINE_OFFICIAL_XI_CONFIRMED" if phase == "confirmed" else "PIPELINE_OFFICIAL_XI_PARTIAL"),
                title=f"{m_label} {'赛前终版官方首发已确认锁定' if is_final_lock else '管线同步到赛前官方首发'}",
                summary=f"主队：{h_lu.get('summaryZh', '')} ｜ 客队：{a_lu.get('summaryZh', '')}",
                league_id=m.get("leagueId"),
                league_name=m.get("leagueName"),
                match_id=m.get("id"),
                match_label=m_label,
                lineup_phase=phase,
                minutes_to_kickoff=mins_ko,
                final_locked=is_final_lock,
                home_formation=h_lu.get("formation"),
                away_formation=a_lu.get("formation"),
                rotation_alert=rot_alert,
                details={
                    "homeAvgOvr": h_lu.get("confirmedAvgOvr"),
                    "homeOvrDrop": h_lu.get("ovrDrop"),
                    "homeRotated": h_lu.get("rotatedCoreNames"),
                    "awayAvgOvr": a_lu.get("confirmedAvgOvr"),
                    "awayOvrDrop": a_lu.get("ovrDrop"),
                    "awayRotated": a_lu.get("rotatedCoreNames"),
                },
            )
        )
    pipeline_logs.append(
        make_log_entry(
            category="prematch_lineup",
            level="success" if lineup_cnt > 0 else "info",
            source="管线临场官方首发扫描器",
            action="PIPELINE_IMMINENT_LINEUP_SWEEP" if imminent_lineups else "PIPELINE_LINEUP_SWEEP",
            title=f"管线赛前官方首发巡检完成（探测 {lineup_probed} 场 · 确认 {lineup_cnt} 场）",
            summary=(
                f"本次{'赛前临场' if imminent_lineups else '全量'}巡检探测 {lineup_probed} 场临近开赛/进行中赛事，已挂载官方首发 {lineup_cnt} 场并触发 AI 胜率重算。"
                if lineup_cnt > 0
                else (
                    f"本次巡检探测 {lineup_probed} 场临近赛事，官方首发名单暂未发布（通常赛前 45~60 分钟公布），将于下个周期自动复查。"
                    if lineup_probed > 0
                    else "本次管线更新时暂无进入赛前首发公布窗口的比赛。"
                )
            ),
            league_id="all",
            league_name="五大联赛",
            lineup_phase="confirmed" if lineup_cnt > 0 else ("awaiting_sheet" if lineup_probed > 0 else "far_pre"),
            duration_ms=lineup_dur_ms,
            record_count=lineup_cnt,
            details={"probed": lineup_probed, "confirmed": lineup_cnt, "imminentMode": imminent_lineups},
        )
    )

    # Closed-Loop Post-Match AI Comparison, Root-Cause Summarization & Experience Feedback Calibration
    ai_review_summary = run_closed_loop_review_and_calibration(
        final_matches=final_matches,
        club_map=club_map,
        cards_by_club=cards_by_club,
        leagues_meta=LEAGUES,
        output_dir=OUTPUT_DIR,
        historical_club_maps=historical_club_maps,
        weather_cache_dir=CACHE_DIR,
        allow_weather_network=bool(refresh or imminent_lineups),
    )

    # Log AI batch calibration summary + top modified/lineup-adjusted upcoming matches
    pipeline_logs.append(
        make_log_entry(
            category="ai_prediction",
            level="success",
            source="AI 经验反哺与泊松校准引擎",
            action="AI_BATCH_CALIBRATION",
            title=f"全量赛前 AI 预测更新完成 · 校准待赛 {ai_review_summary.get('upcomingCalibratedCount', 0)} 场（改写推荐 {ai_review_summary.get('upcomingModifiedPicksCount', 0)} 场）",
            summary=f"历史复盘 {ai_review_summary.get('totalReviewed', 0)} 场（含实盘冻结 {ai_review_summary.get('frozenReviewed', 0)} 场）；错误率 {ai_review_summary.get('baselineErrorRatePct', 0)}% → {ai_review_summary.get('calibratedErrorRatePct', 0)}%。{ai_review_summary.get('topLessonSummary', '')}",
            league_id="all",
            league_name="五大联赛",
            prediction_stage="pipeline",
            record_count=int(ai_review_summary.get("upcomingCalibratedCount", 0)),
            delta_summary=f"错误率 {ai_review_summary.get('baselineErrorRatePct', 0)}%→{ai_review_summary.get('calibratedErrorRatePct', 0)}% · 改写 {ai_review_summary.get('upcomingModifiedPicksCount', 0)} 场",
            details=dict(ai_review_summary),
        )
    )
    notable_upcoming = [
        m
        for m in final_matches
        if m.get("status") == "pre"
        and (
            (m.get("prediction") or {}).get("lineupAdjusted")
            or (
                (m.get("prediction") or {}).get("baselinePickCode")
                and (m.get("prediction") or {}).get("baselinePickCode")
                != (m.get("prediction") or {}).get("pickCode")
            )
        )
    ]
    notable_upcoming.sort(key=lambda m: (not bool((m.get("prediction") or {}).get("lineupAdjusted")), m.get("kickoffUtc") or ""))
    for m in notable_upcoming[:18]:
        pred = m.get("prediction") or {}
        m_label = f"{m.get('homeNameZh', '')} vs {m.get('awayNameZh', '')}"
        is_lu_adj = bool(pred.get("lineupAdjusted"))
        applied = pred.get("appliedExperiences") or []
        correction_reason = str(pred.get("correctionReason") or "").strip()
        fallback_summary = (
            f"由初判【{pred.get('baselinePickLabel', pred.get('baselinePickCode', ''))}】调整为【{pred.get('pickLabel', '')}】；"
            f"{'；'.join(applied[:2]) if applied else pred.get('insight', '')[:90]}"
        )
        log_summary = correction_reason or fallback_summary
        log_details: dict[str, Any] = {
            "issueCode": m.get("issueCode"),
            "dateBj": m.get("dateBj"),
            "timeBj": m.get("timeBj"),
            "appliedExperiences": applied,
            "riskTags": pred.get("riskTags") or [],
            "calibratedProbs": [pred.get("homeWinProb"), pred.get("drawProb"), pred.get("awayWinProb")],
        }
        if correction_reason:
            log_details["correctionReason"] = correction_reason
        if pred.get("baselineProbs"):
            log_details["baselineProbs"] = pred.get("baselineProbs")
        pipeline_logs.append(
            make_log_entry(
                category="ai_prediction",
                level="warn",
                source="AI 官方首发校准引擎" if is_lu_adj else "AI 经验校准规则引擎",
                action="AI_OFFICIAL_LINEUP_ADJUSTED" if is_lu_adj else "AI_PICK_MODIFIED",
                title=f"{m_label} {'结合官方首发更新 AI 预测' if is_lu_adj else '赛前 AI 预测方向经经验库修正'}",
                summary=log_summary,
                timestamp=pred.get("predictedAt") or now_utc_iso(),
                log_id=stable_log_id("pl_ai", f"{m.get('id')}|{pred.get('predictedAt') or run_started_iso}|{pred.get('pickCode')}"),
                league_id=m.get("leagueId"),
                league_name=m.get("leagueName"),
                match_id=m.get("id"),
                match_label=m_label,
                prediction_stage=pred.get("predictionStage") or ("official_lineup" if is_lu_adj else "pipeline"),
                pick_before=str(pred.get("baselinePickLabel") or pred.get("baselinePickCode") or ""),
                pick_after=str(pred.get("pickLabel") or ""),
                prob_summary=f"主 {pred.get('homeWinProb')}% / 平 {pred.get('drawProb')}% / 客 {pred.get('awayWinProb')}%",
                delta_summary=f"xG {pred.get('homeXg')} : {pred.get('awayXg')} · 信心 {pred.get('confidence')}%",
                details=log_details,
            )
        )

    # Third pass: build 5-League Deep Database Hubs (Standings Total/Home/Away, Season Leaders, Handicap/OU/Goals Stats)
    league_hubs: dict[str, Any] = {}

    for lg in LEAGUES:
        lid = lg["id"]
        lg_clubs = [c for c in club_map.values() if c["leagueId"] == lid]
        lg_matches = [m for m in final_matches if m["leagueId"] == lid]
        completed_matches = [m for m in lg_matches if m["status"] == "post" and m["homeScore"] is not None]

        # Track Home / Away splits, Handicap records, Over/Under records, Recent 5
        home_rec: dict[str, dict[str, int]] = defaultdict(lambda: {"p": 0, "w": 0, "d": 0, "l": 0, "gf": 0, "ga": 0, "pts": 0})
        away_rec: dict[str, dict[str, int]] = defaultdict(lambda: {"p": 0, "w": 0, "d": 0, "l": 0, "gf": 0, "ga": 0, "pts": 0})
        ah_rec: dict[str, dict[str, int]] = defaultdict(lambda: {"p": 0, "upper": 0, "level": 0, "lower": 0, "win": 0, "push": 0, "loss": 0})
        ou_rec: dict[str, dict[str, int]] = defaultdict(lambda: {"p": 0, "over": 0, "push": 0, "under": 0, "totalGoals": 0})
        club_recent5: dict[str, list[str]] = defaultdict(list)

        # League macro counters
        h_wins = 0
        draws_cnt = 0
        a_wins = 0
        tot_h_goals = 0
        tot_a_goals = 0
        over25_cnt = 0
        btts_cnt = 0
        goal_buckets = Counter()  # 0, 1, 2, 3, 4, 5 (5+)
        ht_ft_counter = Counter()
        score_counter = Counter()

        # Player season leaderboard accumulators
        p_season: dict[str, dict[str, Any]] = {}

        def ensure_player_entry(card_id: str | None, fallback_name: str, club_id: str) -> dict[str, Any]:
            key = card_id or f"anon_{club_id}_{fallback_name}"
            if key not in p_season:
                c_obj = card_by_id.get(card_id or "")
                cl_obj = club_map.get(club_id) or {}
                p_season[key] = {
                    "cardId": c_obj["id"] if c_obj else None,
                    "name": (c_obj.get("nameZh") or c_obj.get("shortName")) if c_obj else fallback_name,
                    "clubId": club_id,
                    "clubNameZh": c_obj["clubNameZh"] if c_obj else cl_obj.get("nameZh", ""),
                    "clubLogo": c_obj["clubLogo"] if c_obj else cl_obj.get("logo", ""),
                    "position": c_obj["position"] if c_obj else "FW",
                    "ovr": c_obj["ovr"] if c_obj else 75,
                    "rarity": c_obj["rarity"] if c_obj else "gold_common",
                    "goals": 0,
                    "penalties": 0,
                    "assists": 0,
                    "yellowCards": 0,
                    "redCards": 0,
                }
            return p_season[key]

        for m in completed_matches:
            hs = int(m["homeScore"] or 0)
            as_ = int(m["awayScore"] or 0)
            h_id = m["homeClubId"]
            a_id = m["awayClubId"]

            tot_h_goals += hs
            tot_a_goals += as_
            tg = hs + as_
            goal_buckets[min(5, tg)] += 1
            score_counter[f"{hs}-{as_}"] += 1
            if tg >= 3:
                over25_cnt += 1
            if hs >= 1 and as_ >= 1:
                btts_cnt += 1

            # Home split
            hr = home_rec[h_id]
            hr["p"] += 1
            hr["gf"] += hs
            hr["ga"] += as_
            # Away split
            ar = away_rec[a_id]
            ar["p"] += 1
            ar["gf"] += as_
            ar["ga"] += hs

            if hs > as_:
                h_wins += 1
                hr["w"] += 1
                hr["pts"] += 3
                ar["l"] += 1
                club_recent5[h_id].append("W")
                club_recent5[a_id].append("L")
            elif hs == as_:
                draws_cnt += 1
                hr["d"] += 1
                hr["pts"] += 1
                ar["d"] += 1
                ar["pts"] += 1
                club_recent5[h_id].append("D")
                club_recent5[a_id].append("D")
            else:
                a_wins += 1
                hr["l"] += 1
                ar["w"] += 1
                ar["pts"] += 3
                club_recent5[h_id].append("L")
                club_recent5[a_id].append("W")

            # Handicap & O/U stats
            st_node = m.get("settlement") or {}
            h_line = m["odds"]["asian"]["closeLine"]
            ah_res = st_node.get("asianResult") or "push"
            ou_res = st_node.get("ouResult") or "push"
            if st_node.get("htFt"):
                ht_ft_counter[st_node["htFt"]] += 1

            # Home AH
            hah = ah_rec[h_id]
            aah = ah_rec[a_id]
            hah["p"] += 1
            aah["p"] += 1
            if h_line < 0:
                hah["upper"] += 1
                aah["lower"] += 1
            elif h_line > 0:
                hah["lower"] += 1
                aah["upper"] += 1
            else:
                hah["level"] += 1
                aah["level"] += 1

            if ah_res == "win":
                hah["win"] += 1
                aah["loss"] += 1
            elif ah_res == "loss":
                hah["loss"] += 1
                aah["win"] += 1
            else:
                hah["push"] += 1
                aah["push"] += 1

            # O/U
            for cid_ou in (h_id, a_id):
                our = ou_rec[cid_ou]
                our["p"] += 1
                our["totalGoals"] += tg
                if ou_res == "over":
                    our["over"] += 1
                elif ou_res == "under":
                    our["under"] += 1
                else:
                    our["push"] += 1

            # Player season stats from match timeline events
            for ev in m["events"]:
                ev_cid = h_id if ev["side"] == "home" else a_id
                etype = ev["type"]
                if etype in ("goal", "penalty"):
                    pent = ensure_player_entry(ev.get("playerId"), ev["playerName"], ev_cid)
                    pent["goals"] += 1
                    if etype == "penalty":
                        pent["penalties"] += 1
                    if ev.get("assistName"):
                        aent = ensure_player_entry(ev.get("assistId"), ev["assistName"], ev_cid)
                        aent["assists"] += 1
                elif etype == "yellow":
                    pent = ensure_player_entry(ev.get("playerId"), ev["playerName"], ev_cid)
                    pent["yellowCards"] += 1
                elif etype == "red":
                    pent = ensure_player_entry(ev.get("playerId"), ev["playerName"], ev_cid)
                    pent["redCards"] += 1

        # Assemble Total / Home / Away Standings Tables
        total_table: list[dict[str, Any]] = []
        home_table: list[dict[str, Any]] = []
        away_table: list[dict[str, Any]] = []
        handicap_table: list[dict[str, Any]] = []
        ou_table: list[dict[str, Any]] = []

        for cl in lg_clubs:
            cid = cl["id"]
            zinfo = standings_info.get(cid) or {}
            p_tot = zinfo.get("played", cl["played"])
            w_tot = zinfo.get("wins", cl["wins"])
            d_tot = zinfo.get("draws", cl["draws"])
            l_tot = zinfo.get("losses", cl["losses"])
            gf_tot = zinfo.get("gf", cl["goalsFor"])
            ga_tot = zinfo.get("ga", cl["goalsAgainst"])
            pts_tot = zinfo.get("points", cl["points"])
            rk_tot = zinfo.get("rank", cl["rank"])

            ah_c = ah_rec[cid]
            ah_win_pct = round(ah_c["win"] / max(1, ah_c["p"]) * 100.0, 1)

            total_table.append(
                {
                    "rank": rk_tot,
                    "clubId": cid,
                    "nameZh": cl["nameZh"],
                    "logo": cl["logo"],
                    "played": p_tot,
                    "wins": w_tot,
                    "draws": d_tot,
                    "losses": l_tot,
                    "gf": gf_tot,
                    "ga": ga_tot,
                    "gd": gf_tot - ga_tot,
                    "points": pts_tot,
                    "winPct": round(w_tot / max(1, p_tot) * 100.0, 1),
                    "avgSquadOvr": cl["avgSquadOvr"],
                    "coachName": cl["coachName"],
                    "formation": cl["formation"],
                    "recent5": club_recent5[cid][-5:],
                    "ahWinPct": ah_win_pct,
                    "zone": zinfo.get("zone", ""),
                    "zoneColor": zinfo.get("zoneColor", ""),
                }
            )

            hr = home_rec[cid]
            home_table.append(
                {
                    "rank": 0,
                    "clubId": cid,
                    "nameZh": cl["nameZh"],
                    "logo": cl["logo"],
                    "played": hr["p"],
                    "wins": hr["w"],
                    "draws": hr["d"],
                    "losses": hr["l"],
                    "gf": hr["gf"],
                    "ga": hr["ga"],
                    "gd": hr["gf"] - hr["ga"],
                    "points": hr["pts"],
                    "winPct": round(hr["w"] / max(1, hr["p"]) * 100.0, 1),
                }
            )

            ar = away_rec[cid]
            away_table.append(
                {
                    "rank": 0,
                    "clubId": cid,
                    "nameZh": cl["nameZh"],
                    "logo": cl["logo"],
                    "played": ar["p"],
                    "wins": ar["w"],
                    "draws": ar["d"],
                    "losses": ar["l"],
                    "gf": ar["gf"],
                    "ga": ar["ga"],
                    "gd": ar["gf"] - ar["ga"],
                    "points": ar["pts"],
                    "winPct": round(ar["w"] / max(1, ar["p"]) * 100.0, 1),
                }
            )

            handicap_table.append(
                {
                    "rank": 0,
                    "clubId": cid,
                    "nameZh": cl["nameZh"],
                    "logo": cl["logo"],
                    "played": ah_c["p"],
                    "upper": ah_c["upper"],
                    "level": ah_c["level"],
                    "lower": ah_c["lower"],
                    "win": ah_c["win"],
                    "push": ah_c["push"],
                    "loss": ah_c["loss"],
                    "net": ah_c["win"] - ah_c["loss"],
                    "winPct": ah_win_pct,
                }
            )

            ou_c = ou_rec[cid]
            ou_pct = round(ou_c["over"] / max(1, ou_c["p"]) * 100.0, 1)
            ou_table.append(
                {
                    "rank": 0,
                    "clubId": cid,
                    "nameZh": cl["nameZh"],
                    "logo": cl["logo"],
                    "played": ou_c["p"],
                    "over": ou_c["over"],
                    "push": ou_c["push"],
                    "under": ou_c["under"],
                    "overPct": ou_pct,
                    "avgTotalGoals": round(ou_c["totalGoals"] / max(1, ou_c["p"]), 2),
                }
            )

        total_table.sort(key=lambda x: (x["rank"], -x["points"], -x["gd"]))
        home_table.sort(key=lambda x: (-x["points"], -x["gd"], -x["gf"]))
        for i, row in enumerate(home_table, 1):
            row["rank"] = i
        away_table.sort(key=lambda x: (-x["points"], -x["gd"], -x["gf"]))
        for i, row in enumerate(away_table, 1):
            row["rank"] = i
        handicap_table.sort(key=lambda x: (-x["winPct"], -x["net"], -x["win"]))
        for i, row in enumerate(handicap_table, 1):
            row["rank"] = i
        ou_table.sort(key=lambda x: (-x["overPct"], -x["over"], -x["avgTotalGoals"]))
        for i, row in enumerate(ou_table, 1):
            row["rank"] = i

        # Season player leaderboards
        p_all = list(p_season.values())
        scorers = sorted([p for p in p_all if p["goals"] > 0], key=lambda x: (-x["goals"], -x["assists"], -x["ovr"]))[:20]
        assisters = sorted([p for p in p_all if p["assists"] > 0], key=lambda x: (-x["assists"], -x["goals"], -x["ovr"]))[:20]
        contributors = sorted(
            [p for p in p_all if (p["goals"] + p["assists"]) > 0],
            key=lambda x: (-(x["goals"] + x["assists"]), -x["goals"], -x["ovr"]),
        )[:20]
        discipline = sorted(
            [p for p in p_all if (p["yellowCards"] + p["redCards"]) > 0],
            key=lambda x: (-(x["redCards"] * 3 + x["yellowCards"]), -x["redCards"], -x["yellowCards"]),
        )[:20]

        n_comp = max(1, len(completed_matches))
        bucket_labels = [(0, "0球"), (1, "1球"), (2, "2球"), (3, "3球"), (4, "4球"), (5, "5+球")]
        ht_ft_order = ["胜胜", "平胜", "负胜", "胜平", "平平", "负平", "胜负", "平负", "负负"]

        best_att = max(total_table, key=lambda x: x["gf"]) if total_table else None
        best_def = min(total_table, key=lambda x: x["ga"]) if total_table else None
        worst_def = max(total_table, key=lambda x: x["ga"]) if total_table else None

        league_hubs[lid] = {
            "leagueId": lid,
            "leagueName": lg["name"],
            "leagueNameEn": lg["nameEn"],
            "country": lg["country"],
            "standings": {
                "total": total_table,
                "home": home_table,
                "away": away_table,
            },
            "seasonLeaders": {
                "scorers": scorers,
                "assisters": assisters,
                "contributors": contributors,
                "discipline": discipline,
            },
            "deepStats": {
                "totalCompleted": len(completed_matches),
                "totalUpcoming": len(lg_matches) - len(completed_matches),
                "homeWins": h_wins,
                "draws": draws_cnt,
                "awayWins": a_wins,
                "homeWinPct": round(h_wins / n_comp * 100.0, 1),
                "drawPct": round(draws_cnt / n_comp * 100.0, 1),
                "awayWinPct": round(a_wins / n_comp * 100.0, 1),
                "avgGoals": round((tot_h_goals + tot_a_goals) / n_comp, 2),
                "avgHomeGoals": round(tot_h_goals / n_comp, 2),
                "avgAwayGoals": round(tot_a_goals / n_comp, 2),
                "over25Pct": round(over25_cnt / n_comp * 100.0, 1),
                "bttsPct": round(btts_cnt / n_comp * 100.0, 1),
                "goalBuckets": [
                    {
                        "label": lbl,
                        "count": goal_buckets[k],
                        "pct": round(goal_buckets[k] / n_comp * 100.0, 1),
                    }
                    for k, lbl in bucket_labels
                ],
                "htFtStats": [
                    {
                        "code": code,
                        "count": ht_ft_counter[code],
                        "pct": round(ht_ft_counter[code] / n_comp * 100.0, 1),
                    }
                    for code in ht_ft_order
                ],
                "topScores": [
                    {"score": sc, "count": cnt, "pct": round(cnt / n_comp * 100.0, 1)}
                    for sc, cnt in score_counter.most_common(8)
                ],
                "handicapTable": handicap_table,
                "overUnderTable": ou_table,
                "extremes": {
                    "bestAttack": {"nameZh": best_att["nameZh"], "value": f"{best_att['gf']}球"} if best_att else None,
                    "bestDefense": {"nameZh": best_def["nameZh"], "value": f"仅失{best_def['ga']}球"} if best_def else None,
                    "worstDefense": {"nameZh": worst_def["nameZh"], "value": f"失{worst_def['ga']}球"} if worst_def else None,
                    "handicapKing": (
                        {"nameZh": handicap_table[0]["nameZh"], "value": f"{handicap_table[0]['winPct']}%赢盘"}
                        if handicap_table
                        else None
                    ),
                    "overGoalsKing": (
                        {"nameZh": ou_table[0]["nameZh"], "value": f"{ou_table[0]['overPct']}%大球"}
                        if ou_table
                        else None
                    ),
                },
            },
        }

    # Build AI Smart Big Data Curated Picks (`aiHighlights`) from experience-calibrated upcoming matches
    upcoming = [m for m in final_matches if m["status"] == "pre"]
    bankers = sorted(
        [m for m in upcoming if m["prediction"]["pickCode"] in ("3", "0")],
        key=lambda m: (
            -int(bool(m["prediction"].get("isBanker"))),
            -m["prediction"]["confidence"],
            m["kickoffUtc"],
        ),
    )[:6]
    value_spots = sorted(
        [m for m in upcoming if m["prediction"]["valueEdgePct"] > 0],
        key=lambda m: (-m["prediction"]["valueEdgePct"], -m["prediction"]["confidence"]),
    )[:6]

    # Curate top 3 Smart 2-leg Parlays (精选 2串1 锦囊) prioritizing verified experience bankers
    smart_parlays: list[dict[str, Any]] = []
    parlay_pool = sorted(
        [m for m in upcoming if m["prediction"]["pickCode"] in ("3", "0") and m["prediction"]["confidence"] >= 56],
        key=lambda m: (
            m["dateBj"],
            -int(bool(m["prediction"].get("isBanker"))),
            -m["prediction"]["confidence"],
        ),
    )
    for idx in range(0, min(6, len(parlay_pool) - 1), 2):
        leg1 = parlay_pool[idx]
        leg2 = parlay_pool[idx + 1]
        o1 = leg1["odds"]["euro"]["close"][0 if leg1["prediction"]["pickCode"] == "3" else 2]
        o2 = leg2["odds"]["euro"]["close"][0 if leg2["prediction"]["pickCode"] == "3" else 2]
        p1 = (leg1["prediction"]["homeWinProb"] if leg1["prediction"]["pickCode"] == "3" else leg1["prediction"]["awayWinProb"]) / 100.0
        p2 = (leg2["prediction"]["homeWinProb"] if leg2["prediction"]["pickCode"] == "3" else leg2["prediction"]["awayWinProb"]) / 100.0
        smart_parlays.append(
            {
                "id": f"parlay_{idx // 2 + 1}",
                "title": f"AI 大数据精选 2串1 · 方案 #{idx // 2 + 1}",
                "combinedOdds": round(o1 * o2, 2),
                "hitProbPct": round(p1 * p2 * 100.0, 1),
                "legs": [
                    {
                        "matchId": leg1["id"],
                        "issueCode": leg1["issueCode"],
                        "leagueName": leg1["leagueName"],
                        "matchTitle": f"{leg1['homeNameZh']} vs {leg1['awayNameZh']}",
                        "pickCode": leg1["prediction"]["pickCode"],
                        "pickLabel": leg1["prediction"]["pickLabel"],
                        "odds": o1,
                    },
                    {
                        "matchId": leg2["id"],
                        "issueCode": leg2["issueCode"],
                        "leagueName": leg2["leagueName"],
                        "matchTitle": f"{leg2['homeNameZh']} vs {leg2['awayNameZh']}",
                        "pickCode": leg2["prediction"]["pickCode"],
                        "pickLabel": leg2["prediction"]["pickLabel"],
                        "odds": o2,
                    },
                ],
            }
        )

    hub_payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "basedOnCardMonth": latest_month,
        "totalMatches": len(final_matches),
        "completedCount": sum(1 for m in final_matches if m["status"] == "post"),
        "upcomingCount": len(upcoming),
        "aiHighlights": {
            "bankerMatchIds": [m["id"] for m in bankers],
            "valueMatchIds": [m["id"] for m in value_spots],
            "smartParlays": smart_parlays,
        },
        "aiReviewSummary": ai_review_summary,
        "leagueHubs": league_hubs,
        "matches": final_matches,
    }

    out_file = OUTPUT_DIR / "match_hub.json"
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(hub_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Stamp matchHubGeneratedAt into index.json so remote clients immediately bust cached match_hub.json
    idx_file = OUTPUT_DIR / "index.json"
    if idx_file.exists():
        try:
            idx_payload = json.loads(idx_file.read_text(encoding="utf-8"))
            if isinstance(idx_payload, dict):
                idx_payload["matchHubGeneratedAt"] = hub_payload["generatedAt"]
                idx_payload["aiReviewGeneratedAt"] = hub_payload["generatedAt"]
                idx_file.write_text(
                    json.dumps(idx_payload, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
        except Exception as err:
            print(f"[MatchHub] Warning updating index.json matchHubGeneratedAt: {err}")
    size_kb = out_file.stat().st_size / 1024.0
    print(
        f"[MatchHub] Wrote {out_file} ({size_kb:.1f} KB) | "
        f"Total: {hub_payload['totalMatches']} (Completed: {hub_payload['completedCount']}, Upcoming: {hub_payload['upcomingCount']})"
    )

    run_finished_iso = now_utc_iso()
    run_dur_ms = int((datetime.now(timezone.utc) - run_t0).total_seconds() * 1000)
    if not refresh and not imminent_lineups:
        pipeline_logs.append(
            make_log_entry(
                category="api_fetch",
                level="info",
                source="ESPN 本地缓存与赛程装配引擎",
                action="MATCH_HUB_CACHE_BUILD",
                title=f"从本地缓存重建五大联赛赛事与盘口库（{hub_payload['totalMatches']} 场）",
                summary=f"完场 {hub_payload['completedCount']} 场 / 待赛 {hub_payload['upcomingCount']} 场，未触发外部刷新（--refresh 未开启）",
                league_id="all",
                league_name="五大联赛",
                cache_hit=True,
                duration_ms=run_dur_ms,
                record_count=hub_payload["totalMatches"],
            )
        )
    append_system_logs(
        output_dir=OUTPUT_DIR,
        new_entries=pipeline_logs,
        run_summary=make_pipeline_run(
            pipeline="match_hub",
            started_at=run_started_iso,
            finished_at=run_finished_iso,
            duration_ms=run_dur_ms,
            status="success",
            summary=(
                f"临场赛前首发巡检：探测 {lineup_probed} 场 / 确认首发 {lineup_cnt} 场，更新待赛 AI 预测 {ai_review_summary.get('upcomingCalibratedCount', 0)} 场"
                if imminent_lineups
                else f"同步 {hub_payload['totalMatches']} 场赛事（待赛 {hub_payload['upcomingCount']} / 完场 {hub_payload['completedCount']}），AI 校准 {ai_review_summary.get('upcomingCalibratedCount', 0)} 场（改写 {ai_review_summary.get('upcomingModifiedPicksCount', 0)} 场）"
            ),
            counts={
                "totalMatches": hub_payload["totalMatches"],
                "upcomingCount": hub_payload["upcomingCount"],
                "completedCount": hub_payload["completedCount"],
                "lineupProbed": lineup_probed,
                "lineupConfirmed": lineup_cnt,
                "upcomingCalibrated": int(ai_review_summary.get("upcomingCalibratedCount", 0)),
                "modifiedPicks": int(ai_review_summary.get("upcomingModifiedPicksCount", 0)),
            },
        ),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Match Hub, Odds, League Database & AI Predictions JSON")
    parser.add_argument("--refresh", action="store_true", help="Refresh current & next month ESPN scoreboards")
    parser.add_argument(
        "--imminent-lineups",
        action="store_true",
        help="Lightweight pre-kickoff sync: refresh current-month closing odds + official starting XIs for imminent matches",
    )
    args = parser.parse_args()
    build_match_hub(refresh=args.refresh, imminent_lineups=args.imminent_lineups)


if __name__ == "__main__":
    main()
