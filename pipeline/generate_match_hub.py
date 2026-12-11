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

BJ_TZ = timezone(timedelta(hours=8))
WEEKDAY_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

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


def build_match_hub(refresh: bool = False) -> None:
    latest_month, club_map, card_by_id, coach_by_club, card_by_league_name = load_latest_cards_context()
    coaches_reg: dict[str, Any] = json.loads(COACHES_FILE.read_text(encoding="utf-8"))

    if refresh:
        now_bj = datetime.now(BJ_TZ)
        all_yms, live_yms = active_season_yyyymm_list(now_bj)
        print(f"[MatchHub] Refreshing Top-5 League standings & active scoreboards ({sorted(live_yms)})...")
        for lg in LEAGUES:
            lid = lg["id"]
            # 1. Refresh official league standings & qualification zones
            try:
                st_url = f"https://site.api.espn.com/apis/v2/sports/soccer/{lid}/standings"
                fetch_cached(st_url, f"espn/{lid}_standings.json", refresh=True)
            except Exception as err:
                print(f"  [WARN] Standings refresh warning for {lid}: {err}")

            # 2. Refresh active window scoreboards; ensure earlier season months exist in cache
            for ym in all_yms:
                should_force = ym in live_yms
                try:
                    url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/scoreboard?dates={ym}"
                    fetch_cached(url, f"espn/scoreboards/{lid}_{ym}.json", refresh=should_force)
                except Exception as err:
                    print(f"  [WARN] Scoreboard fetch warning for {lid} {ym}: {err}")

    standings_info = load_standings_zones()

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

        # Rest days & next fixture gap
        def calc_gaps(cid: str) -> tuple[int | None, int | None, str | None]:
            tl = club_timeline[cid]
            pos = next((i for i, x in enumerate(tl) if x["id"] == eid), -1)
            prev_days: int | None = None
            next_days: int | None = None
            next_opp: str | None = None
            if pos > 0:
                prev_days = max(1, int(round((m["dtUtc"] - tl[pos - 1]["dtUtc"]).total_seconds() / 86400.0)))
            if pos >= 0 and pos + 1 < len(tl):
                nxt = tl[pos + 1]
                next_days = max(1, int(round((nxt["dtUtc"] - m["dtUtc"]).total_seconds() / 86400.0)))
                opp_zh = nxt["awayNameZh"] if nxt["homeClubId"] == cid else nxt["homeNameZh"]
                ha_tag = "主" if nxt["homeClubId"] == cid else "客"
                next_opp = f"{ha_tag}战{opp_zh}"
            return prev_days, next_days, next_opp

        h_rest, h_next_gap, h_next_opp = calc_gaps(h_cid)
        a_rest, a_next_gap, a_next_opp = calc_gaps(a_cid)

        # FIFA squad & coach ratings
        h_club = club_map.get(h_cid) or {}
        a_club = club_map.get(a_cid) or {}
        h_coach = coach_by_club.get(h_cid) or {}
        a_coach = coach_by_club.get(a_cid) or {}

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

        # Fatigue factor
        h_fatigue = -0.07 if (h_rest is not None and h_rest <= 3) else 0.0
        a_fatigue = -0.07 if (a_rest is not None and a_rest <= 3) else 0.0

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

    # Group player cards by clubId for live starter injury/suspension evaluation
    cards_by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c_obj in card_by_id.values():
        if c_obj.get("role") == "player":
            cards_by_club[c_obj["clubId"]].append(c_obj)

    # Closed-Loop Post-Match AI Comparison, Root-Cause Summarization & Experience Feedback Calibration
    ai_review_summary = run_closed_loop_review_and_calibration(
        final_matches=final_matches,
        club_map=club_map,
        cards_by_club=cards_by_club,
        leagues_meta=LEAGUES,
        output_dir=OUTPUT_DIR,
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


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Match Hub, Odds, League Database & AI Predictions JSON")
    parser.add_argument("--refresh", action="store_true", help="Refresh current & next month ESPN scoreboards")
    args = parser.parse_args()
    build_match_hub(refresh=args.refresh)


if __name__ == "__main__":
    main()
