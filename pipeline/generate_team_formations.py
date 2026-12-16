#!/usr/bin/env python3
"""
EURO FUT MASTER - Top-5 European Leagues Team Formations & Playing Squad Pipeline
Fetches official ESPN match summary rosters for all completed league matches in
`public/data/match_hub.json`, aggregates authentic season formation distributions,
W/D/L performance per formation, positional depth charts (real starters & backups
per formation slot), complete player appearance/start/sub/minutes classifications,
and recent match-by-match formation logs for all 96 clubs across the Top 5 leagues.

Outputs:
  - `public/data/team_formations.json`
  - Updates `teamFormationsGeneratedAt` in `public/data/index.json`

Usage:
  python pipeline/generate_team_formations.py             # Incremental sync (cached)
  python pipeline/generate_team_formations.py --refresh   # Force re-fetch recent summaries
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from generate_monthly_cards import (  # noqa: E402
    CACHE_DIR,
    COACHES_FILE,
    LEAGUES,
    MONTHS_DIR,
    OUTPUT_DIR,
    fetch_url_json,
    norm_text,
    resolve_player_name_zh,
)
from system_logger import (  # noqa: E402
    append_system_logs,
    make_log_entry,
    make_pipeline_run,
    now_utc_iso,
)

COMPACT_LINEUP_CACHE_DIR = CACHE_DIR / "espn" / "lineups_compact"
LEGACY_SUMMARY_CACHE_DIR = CACHE_DIR / "espn" / "summaries"
HISTORICAL_LINEUPS_FILE = OUTPUT_DIR / "historical_lineups.json"


def _inflate_compact_player(p: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": p.get("id", ""),
        "n": p.get("n", ""),
        "j": p.get("j", ""),
        "p": p.get("p", ""),
        "fp": p.get("fp"),
        "st": int(p.get("st", 0)),
        "si": int(p.get("si", 0)),
        "so": int(p.get("so", 0)),
        "inM": p.get("inM"),
        "outM": p.get("outM"),
        "g": int(p.get("g", 0)),
        "a": int(p.get("a", 0)),
        "yc": int(p.get("yc", 0)),
        "rc": int(p.get("rc", 0)),
    }


def _deflate_compact_player(p: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": p.get("id", ""),
        "n": p.get("n", ""),
        "j": p.get("j", ""),
        "p": p.get("p", ""),
    }
    if p.get("fp") is not None:
        out["fp"] = p["fp"]
    if p.get("st"):
        out["st"] = 1
    if p.get("si"):
        out["si"] = 1
    if p.get("so"):
        out["so"] = 1
    if p.get("inM") is not None:
        out["inM"] = p["inM"]
    if p.get("outM") is not None:
        out["outM"] = p["outM"]
    if p.get("g"):
        out["g"] = int(p["g"])
    if p.get("a"):
        out["a"] = int(p["a"])
    if p.get("yc"):
        out["yc"] = int(p["yc"])
    if p.get("rc"):
        out["rc"] = int(p["rc"])
    return out


def load_historical_lineups_archive(archive_path: Path = HISTORICAL_LINEUPS_FILE) -> dict[str, dict[str, Any]]:
    """Loads persisted official starting lineups from `public/data/historical_lineups.json`."""
    if not archive_path.exists():
        return {}
    try:
        raw = json.loads(archive_path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    items = raw.get("matches") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return {}
    out: dict[str, dict[str, Any]] = {}
    for item in items:
        if not isinstance(item, dict) or not item.get("matchId") or not item.get("sides"):
            continue
        sides = []
        for s in item["sides"]:
            if not isinstance(s, dict):
                continue
            sides.append(
                {
                    "homeAway": s.get("homeAway", ""),
                    "teamId": str(s.get("teamId") or ""),
                    "teamName": str(s.get("teamName") or ""),
                    "formation": s.get("formation"),
                    "players": [_inflate_compact_player(p) for p in (s.get("players") or []) if isinstance(p, dict)],
                }
            )
        if sides:
            mid = str(item["matchId"])
            out[mid] = {
                "matchId": mid,
                "leagueId": str(item.get("leagueId") or ""),
                "sides": sides,
            }
    return out

# Canonical pitch templates: each slot is (role, group, side, preferred_espn_codes, x, y)
# y=11 is attacking striker top; y=90 is own goalkeeper bottom.
FORMATION_TEMPLATES: dict[str, list[dict[str, Any]]] = {
    "4-2-3-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF", "CF-L", "CF-R"], "x": 50, "y": 11},
        {"role": "LAM", "group": "ATT", "side": "L", "codes": ["AM-L", "LW", "LM", "LF", "CF-L"], "x": 18, "y": 28},
        {"role": "CAM", "group": "ATT", "side": "C", "codes": ["AM", "CAM", "CF", "CM"], "x": 50, "y": 27},
        {"role": "RAM", "group": "ATT", "side": "R", "codes": ["AM-R", "RW", "RM", "RF", "CF-R"], "x": 82, "y": 28},
        {"role": "LCDM", "group": "DM", "side": "L", "codes": ["DM-L", "CDM-L", "CM-L", "LM", "DM", "CDM", "CM"], "x": 36, "y": 49},
        {"role": "RCDM", "group": "DM", "side": "R", "codes": ["DM-R", "CDM-R", "CM-R", "RM", "DM", "CDM", "CM"], "x": 64, "y": 49},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB", "D"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB", "D"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-3-3": [
        {"role": "LW", "group": "FWD", "side": "L", "codes": ["LW", "F-L", "CF-L", "AM-L", "LF", "LM"], "x": 18, "y": 16},
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 12},
        {"role": "RW", "group": "FWD", "side": "R", "codes": ["RW", "F-R", "CF-R", "AM-R", "RF", "RM"], "x": 82, "y": 16},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "M-L", "LM", "AM-L", "DM-L", "CM"], "x": 27, "y": 42},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["CDM", "DM", "CM", "M", "AM"], "x": 50, "y": 48},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "M-R", "RM", "AM-R", "DM-R", "CM"], "x": 73, "y": 42},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 69},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB", "D"], "x": 38, "y": 72},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB", "D"], "x": 62, "y": 72},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 69},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "3-4-2-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 11},
        {"role": "LF", "group": "ATT", "side": "L", "codes": ["CF-L", "AM-L", "LF", "LW", "F-L", "AM"], "x": 31, "y": 26},
        {"role": "RF", "group": "ATT", "side": "R", "codes": ["CF-R", "AM-R", "RF", "RW", "F-R", "AM"], "x": 69, "y": 26},
        {"role": "LWB", "group": "MID", "side": "L", "codes": ["LM", "LWB", "LB", "M-L"], "x": 12, "y": 45},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM", "DM"], "x": 38, "y": 48},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM", "DM"], "x": 62, "y": 48},
        {"role": "RWB", "group": "MID", "side": "R", "codes": ["RM", "RWB", "RB", "M-R"], "x": 88, "y": 45},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "D-L", "LB"], "x": 24, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "D-R", "RB"], "x": 76, "y": 72},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "3-5-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "ST-L", "F", "ST", "CF", "LW"], "x": 36, "y": 13},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "ST-R", "F", "ST", "CF", "RW"], "x": 64, "y": 13},
        {"role": "LWB", "group": "MID", "side": "L", "codes": ["LM", "LWB", "LB", "M-L"], "x": 12, "y": 41},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "AM-L", "DM-L", "CM"], "x": 34, "y": 42},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["CM", "CDM", "DM", "M", "AM"], "x": 50, "y": 50},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "AM-R", "DM-R", "CM"], "x": 66, "y": 42},
        {"role": "RWB", "group": "MID", "side": "R", "codes": ["RM", "RWB", "RB", "M-R"], "x": 88, "y": 41},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "D-L", "LB"], "x": 24, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "D-R", "RB"], "x": 76, "y": 72},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-4-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "ST-L", "F", "ST", "CF"], "x": 37, "y": 13},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "ST-R", "F", "ST", "CF"], "x": 63, "y": 13},
        {"role": "LM", "group": "MID", "side": "L", "codes": ["LM", "LW", "AM-L", "M-L"], "x": 14, "y": 42},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM", "DM"], "x": 38, "y": 45},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM", "DM"], "x": 62, "y": 45},
        {"role": "RM", "group": "MID", "side": "R", "codes": ["RM", "RW", "AM-R", "M-R"], "x": 86, "y": 42},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB", "D"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB", "D"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "5-3-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "F", "ST", "CF", "LW"], "x": 37, "y": 14},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "F", "ST", "CF", "RW"], "x": 63, "y": 14},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "AM-L", "DM-L", "LM", "CM"], "x": 28, "y": 43},
        {"role": "CCM", "group": "DM", "side": "C", "codes": ["CM", "CDM", "DM", "M", "AM"], "x": 50, "y": 47},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "AM-R", "DM-R", "RM", "CM"], "x": 72, "y": 43},
        {"role": "LWB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L", "LM"], "x": 11, "y": 66},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 31, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 69, "y": 72},
        {"role": "RWB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R", "RM"], "x": 89, "y": 66},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "5-4-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 13},
        {"role": "LM", "group": "MID", "side": "L", "codes": ["LM", "LW", "AM-L", "M-L"], "x": 14, "y": 40},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM"], "x": 38, "y": 44},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM"], "x": 62, "y": 44},
        {"role": "RM", "group": "MID", "side": "R", "codes": ["RM", "RW", "AM-R", "M-R"], "x": 86, "y": 40},
        {"role": "LWB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 11, "y": 66},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 31, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 69, "y": 72},
        {"role": "RWB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 89, "y": 66},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-1-4-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 12},
        {"role": "LM", "group": "ATT", "side": "L", "codes": ["LM", "LW", "AM-L", "M-L"], "x": 14, "y": 34},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "AM-L", "CM", "AM"], "x": 38, "y": 36},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "AM-R", "CM", "AM"], "x": 62, "y": 36},
        {"role": "RM", "group": "ATT", "side": "R", "codes": ["RM", "RW", "AM-R", "M-R"], "x": 86, "y": 34},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["DM", "CDM", "CM", "M"], "x": 50, "y": 53},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "3-4-3": [
        {"role": "LW", "group": "FWD", "side": "L", "codes": ["LW", "F-L", "CF-L", "LF", "AM-L"], "x": 20, "y": 15},
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 12},
        {"role": "RW", "group": "FWD", "side": "R", "codes": ["RW", "F-R", "CF-R", "RF", "AM-R"], "x": 80, "y": 15},
        {"role": "LWB", "group": "MID", "side": "L", "codes": ["LM", "LWB", "LB", "M-L"], "x": 13, "y": 45},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM"], "x": 38, "y": 47},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM"], "x": 62, "y": 47},
        {"role": "RWB", "group": "MID", "side": "R", "codes": ["RM", "RWB", "RB", "M-R"], "x": 87, "y": 45},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "D-L", "LB"], "x": 24, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "D-R", "RB"], "x": 76, "y": 72},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-4-1-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 11},
        {"role": "SS", "group": "ATT", "side": "C", "codes": ["AM", "CAM", "CF", "SS", "F"], "x": 50, "y": 26},
        {"role": "LM", "group": "MID", "side": "L", "codes": ["LM", "LW", "AM-L", "M-L"], "x": 14, "y": 43},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM"], "x": 38, "y": 47},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM"], "x": 62, "y": 47},
        {"role": "RM", "group": "MID", "side": "R", "codes": ["RM", "RW", "AM-R", "M-R"], "x": 86, "y": 43},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-3-1-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "ST-L", "F", "ST"], "x": 37, "y": 12},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "ST-R", "F", "ST"], "x": 63, "y": 12},
        {"role": "CAM", "group": "ATT", "side": "C", "codes": ["AM", "CAM", "CF", "CM"], "x": 50, "y": 28},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "LM", "DM-L", "CM"], "x": 26, "y": 46},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["DM", "CDM", "CM", "M"], "x": 50, "y": 51},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "RM", "DM-R", "CM"], "x": 74, "y": 46},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-2-2-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "F", "ST"], "x": 36, "y": 13},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "F", "ST"], "x": 64, "y": 13},
        {"role": "LAM", "group": "ATT", "side": "L", "codes": ["AM-L", "LM", "LW", "AM"], "x": 22, "y": 33},
        {"role": "RAM", "group": "ATT", "side": "R", "codes": ["AM-R", "RM", "RW", "AM"], "x": 78, "y": 33},
        {"role": "LCDM", "group": "DM", "side": "L", "codes": ["DM-L", "CDM-L", "CM-L", "DM", "CM"], "x": 38, "y": 50},
        {"role": "RCDM", "group": "DM", "side": "R", "codes": ["DM-R", "CDM-R", "CM-R", "DM", "CM"], "x": 62, "y": 50},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "3-4-1-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "F", "ST"], "x": 36, "y": 12},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "F", "ST"], "x": 64, "y": 12},
        {"role": "CAM", "group": "ATT", "side": "C", "codes": ["AM", "CAM", "CF", "CM"], "x": 50, "y": 28},
        {"role": "LWB", "group": "MID", "side": "L", "codes": ["LM", "LWB", "LB", "M-L"], "x": 12, "y": 46},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM"], "x": 38, "y": 48},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM"], "x": 62, "y": 48},
        {"role": "RWB", "group": "MID", "side": "R", "codes": ["RM", "RWB", "RB", "M-R"], "x": 88, "y": 46},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "D-L", "LB"], "x": 24, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "D-R", "RB"], "x": 76, "y": 72},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "3-1-4-2": [
        {"role": "LST", "group": "FWD", "side": "L", "codes": ["CF-L", "F-L", "F", "ST"], "x": 36, "y": 12},
        {"role": "RST", "group": "FWD", "side": "R", "codes": ["CF-R", "F-R", "F", "ST"], "x": 64, "y": 12},
        {"role": "LWB", "group": "MID", "side": "L", "codes": ["LM", "LWB", "LB", "M-L"], "x": 12, "y": 37},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "AM-L", "CM"], "x": 37, "y": 38},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "AM-R", "CM"], "x": 63, "y": 38},
        {"role": "RWB", "group": "MID", "side": "R", "codes": ["RM", "RWB", "RB", "M-R"], "x": 88, "y": 37},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["DM", "CDM", "CM", "M"], "x": 50, "y": 54},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "D-L"], "x": 24, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "D-R"], "x": 76, "y": 72},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "4-5-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 13},
        {"role": "LM", "group": "MID", "side": "L", "codes": ["LM", "LW", "AM-L", "M-L"], "x": 12, "y": 38},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "AM-L", "DM-L", "CM"], "x": 32, "y": 41},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["CM", "DM", "CDM", "AM", "M"], "x": 50, "y": 48},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "AM-R", "DM-R", "CM"], "x": 68, "y": 41},
        {"role": "RM", "group": "MID", "side": "R", "codes": ["RM", "RW", "AM-R", "M-R"], "x": 88, "y": 38},
        {"role": "LB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L"], "x": 13, "y": 70},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 38, "y": 73},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 62, "y": 73},
        {"role": "RB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R"], "x": 87, "y": 70},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "5-2-3": [
        {"role": "LW", "group": "FWD", "side": "L", "codes": ["LW", "F-L", "CF-L", "LF", "AM-L"], "x": 20, "y": 15},
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 12},
        {"role": "RW", "group": "FWD", "side": "R", "codes": ["RW", "F-R", "CF-R", "RF", "AM-R"], "x": 80, "y": 15},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CDM-L", "CM"], "x": 36, "y": 44},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CDM-R", "CM"], "x": 64, "y": 44},
        {"role": "LWB", "group": "DEF", "side": "L", "codes": ["LB", "LWB", "D-L", "LM"], "x": 11, "y": 66},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "CD", "CB"], "x": 31, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "CD", "CB"], "x": 69, "y": 72},
        {"role": "RWB", "group": "DEF", "side": "R", "codes": ["RB", "RWB", "D-R", "RM"], "x": 89, "y": 66},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
    "3-5-1-1": [
        {"role": "ST", "group": "FWD", "side": "C", "codes": ["F", "ST", "CF"], "x": 50, "y": 11},
        {"role": "SS", "group": "ATT", "side": "C", "codes": ["AM", "CAM", "CF", "SS", "F"], "x": 50, "y": 25},
        {"role": "LWB", "group": "MID", "side": "L", "codes": ["LM", "LWB", "LB", "M-L"], "x": 12, "y": 43},
        {"role": "LCM", "group": "MID", "side": "L", "codes": ["CM-L", "DM-L", "CM"], "x": 33, "y": 45},
        {"role": "CDM", "group": "DM", "side": "C", "codes": ["CM", "DM", "CDM", "M"], "x": 50, "y": 51},
        {"role": "RCM", "group": "MID", "side": "R", "codes": ["CM-R", "DM-R", "CM"], "x": 67, "y": 45},
        {"role": "RWB", "group": "MID", "side": "R", "codes": ["RM", "RWB", "RB", "M-R"], "x": 88, "y": 43},
        {"role": "LCB", "group": "DEF", "side": "L", "codes": ["CD-L", "CB-L", "D-L"], "x": 24, "y": 72},
        {"role": "CCB", "group": "DEF", "side": "C", "codes": ["CD", "CB", "SW", "D"], "x": 50, "y": 74},
        {"role": "RCB", "group": "DEF", "side": "R", "codes": ["CD-R", "CB-R", "D-R"], "x": 76, "y": 72},
        {"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90},
    ],
}

FORMATION_ALIASES = {
    "4-1-2-1-2": "4-3-1-2",
    "4-4-2-diamond": "4-3-1-2",
    "4-2-3-1-wide": "4-2-3-1",
    "4-3-3-attack": "4-3-3",
    "4-3-3-defend": "4-3-3",
    "3-4-2-1-wide": "3-4-2-1",
}


def normalize_formation(raw: str | None) -> str | None:
    if not raw:
        return None
    s = re.sub(r"[^0-9-]", "", str(raw).strip())
    if not s:
        return None
    parts = [int(x) for x in s.split("-") if x.isdigit()]
    if len(parts) >= 2 and sum(parts) == 10:
        return "-".join(str(p) for p in parts)
    return None


def get_formation_template(formation: str) -> list[dict[str, Any]]:
    key = FORMATION_ALIASES.get(formation, formation)
    if key in FORMATION_TEMPLATES:
        return FORMATION_TEMPLATES[key]
    parts = [int(x) for x in key.split("-") if x.isdigit()]
    if len(parts) >= 2 and sum(parts) == 10:
        slots: list[dict[str, Any]] = []
        n_lines = len(parts)
        for li in range(n_lines - 1, -1, -1):
            cnt = parts[li]
            progress = 0.5 if n_lines == 1 else li / (n_lines - 1)
            y = int(round(73 - progress * 60))
            if li == 0:
                grp = "DEF"
            elif li == n_lines - 1:
                grp = "FWD"
            elif li == 1 and n_lines >= 4:
                grp = "DM"
            elif li == n_lines - 2 and n_lines >= 4:
                grp = "ATT"
            else:
                grp = "MID"

            for ci in range(cnt):
                if cnt == 1:
                    x, side = 50, "C"
                elif cnt == 2:
                    x, side = (36, "L") if ci == 0 else (64, "R")
                else:
                    x = int(round(13 + (ci * 74) / (cnt - 1)))
                    side = "L" if x < 42 else ("R" if x > 58 else "C")

                if grp == "DEF":
                    if side == "L" and ci == 0:
                        role, codes = ("LWB" if cnt >= 5 else "LB"), ["LB", "LWB", "D-L", "CD-L"]
                    elif side == "R" and ci == cnt - 1:
                        role, codes = ("RWB" if cnt >= 5 else "RB"), ["RB", "RWB", "D-R", "CD-R"]
                    else:
                        role = "LCB" if side == "L" else ("RCB" if side == "R" else "CCB")
                        codes = [f"CD-{side}" if side != "C" else "CD", "CD", "CB", "D"]
                elif grp == "FWD":
                    if cnt >= 3 and side == "L":
                        role, codes = "LW", ["LW", "CF-L", "F-L", "AM-L"]
                    elif cnt >= 3 and side == "R":
                        role, codes = "RW", ["RW", "CF-R", "F-R", "AM-R"]
                    elif cnt == 2:
                        role = "LST" if side == "L" else "RST"
                        codes = [f"CF-{side}", "F", "ST", "CF"]
                    else:
                        role, codes = "ST", ["F", "ST", "CF"]
                elif grp == "ATT":
                    role = "LAM" if side == "L" else ("RAM" if side == "R" else "CAM")
                    codes = [f"AM-{side}" if side != "C" else "AM", "AM", "CAM", "LW" if side == "L" else "RW"]
                elif grp == "DM":
                    role = "LCDM" if side == "L" else ("RCDM" if side == "R" else "CDM")
                    codes = [f"DM-{side}" if side != "C" else "DM", "DM", "CDM", "CM"]
                else:
                    if cnt >= 4 and ci == 0:
                        role, codes = "LM", ["LM", "LWB", "LW", "M-L"]
                    elif cnt >= 4 and ci == cnt - 1:
                        role, codes = "RM", ["RM", "RWB", "RW", "M-R"]
                    else:
                        role = "LCM" if side == "L" else ("RCM" if side == "R" else "CM")
                        codes = [f"CM-{side}" if side != "C" else "CM", "CM", "DM", "AM"]

                slots.append({"role": role, "group": grp, "side": side, "codes": codes, "x": x, "y": y})
        slots.append({"role": "GK", "group": "GK", "side": "C", "codes": ["G", "GK"], "x": 50, "y": 90})
        return slots
    return FORMATION_TEMPLATES["4-2-3-1"]


def espn_pos_to_display(code: str, fallback: str = "CM") -> str:
    c = (code or "").upper().strip()
    mapping = {
        "G": "GK",
        "GK": "GK",
        "LB": "LB",
        "LWB": "LWB",
        "RB": "RB",
        "RWB": "RWB",
        "CD": "CB",
        "CD-L": "CB",
        "CD-R": "CB",
        "CB": "CB",
        "CB-L": "CB",
        "CB-R": "CB",
        "SW": "CB",
        "D": "CB",
        "D-L": "LB",
        "D-R": "RB",
        "DM": "CDM",
        "DM-L": "CDM",
        "DM-R": "CDM",
        "CDM": "CDM",
        "CDM-L": "CDM",
        "CDM-R": "CDM",
        "LM": "LM",
        "RM": "RM",
        "CM": "CM",
        "CM-L": "CM",
        "CM-R": "CM",
        "M": "CM",
        "M-L": "LM",
        "M-R": "RM",
        "AM": "CAM",
        "AM-L": "LW",
        "AM-R": "RW",
        "CAM": "CAM",
        "LW": "LW",
        "RW": "RW",
        "LF": "LW",
        "RF": "RW",
        "CF": "ST",
        "CF-L": "ST",
        "CF-R": "ST",
        "F": "ST",
        "F-L": "LW",
        "F-R": "RW",
        "ST": "ST",
        "SS": "CF",
    }
    return mapping.get(c, fallback or "CM")


def espn_pos_group_and_side(code: str, card_pos: str = "") -> tuple[str, str]:
    c = (code or "").upper().strip()
    side = "C"
    if c.endswith("-L") or c in ("LB", "LWB", "LM", "LW", "LF", "LCB", "LCM", "LAM", "LST"):
        side = "L"
    elif c.endswith("-R") or c in ("RB", "RWB", "RM", "RW", "RF", "RCB", "RCM", "RAM", "RST"):
        side = "R"

    if c in ("G", "GK"):
        return ("GK", "C")
    if c.startswith("CD") or c.startswith("CB") or c in ("LB", "RB", "LWB", "RWB", "D", "D-L", "D-R", "SW"):
        return ("DEF", side)
    if c.startswith("DM") or c.startswith("CDM"):
        return ("DM", side)
    if c.startswith("AM") or c in ("CAM", "SS"):
        return ("ATT", side)
    if c in ("F", "ST", "CF", "CF-L", "CF-R", "F-L", "F-R", "LW", "RW", "LF", "RF"):
        return ("FWD", side)
    if c.startswith("CM") or c in ("LM", "RM", "M", "M-L", "M-R"):
        return ("MID", side)

    # Fallback to FIFA card position
    cp = (card_pos or "").upper()
    if cp == "GK":
        return ("GK", "C")
    if cp in ("CB", "LB", "RB", "LWB", "RWB"):
        return ("DEF", "L" if cp in ("LB", "LWB") else ("R" if cp in ("RB", "RWB") else "C"))
    if cp == "CDM":
        return ("DM", "C")
    if cp == "CAM":
        return ("ATT", "C")
    if cp in ("ST", "CF", "LW", "RW"):
        return ("FWD", "L" if cp == "LW" else ("R" if cp == "RW" else "C"))
    return ("MID", "L" if cp == "LM" else ("R" if cp == "RM" else "C"))


def parse_clock_minute(raw_clock: str | None) -> int | None:
    if not raw_clock:
        return None
    m = re.match(r"^\s*(\d+)", str(raw_clock))
    if not m:
        return None
    val = int(m.group(1))
    return max(1, min(90, val))


def extract_sub_minutes(item: dict[str, Any]) -> tuple[int | None, int | None, bool]:
    """Returns (sub_in_min, sub_out_min, got_red)."""
    sub_in_min: int | None = None
    sub_out_min: int | None = None
    got_red = False

    for field, target in (("subbedIn", "in"), ("subbedOut", "out")):
        val = item.get(field)
        if isinstance(val, dict):
            clk = (val.get("clock") or {}).get("displayValue")
            parsed = parse_clock_minute(clk)
            if parsed is not None:
                if target == "in":
                    sub_in_min = parsed
                else:
                    sub_out_min = parsed

    plays = item.get("plays") or []
    is_starter = bool(item.get("starter"))
    for p in plays:
        if not isinstance(p, dict):
            continue
        if p.get("redCard"):
            got_red = True
            red_min = parse_clock_minute((p.get("clock") or {}).get("displayValue"))
            if red_min is not None and sub_out_min is None:
                sub_out_min = red_min
        if p.get("substitution"):
            clk = parse_clock_minute((p.get("clock") or {}).get("displayValue"))
            if clk is not None:
                if p.get("subbedIn") or (not is_starter and item.get("subbedIn") and sub_in_min is None):
                    sub_in_min = clk
                elif p.get("subbedOut") or (is_starter and item.get("subbedOut") and sub_out_min is None):
                    sub_out_min = clk
    return sub_in_min, sub_out_min, got_red


def extract_stat_map(item: dict[str, Any]) -> dict[str, int]:
    out: dict[str, int] = {}
    for st in item.get("stats") or []:
        if not isinstance(st, dict):
            continue
        name = st.get("name")
        if name in ("totalGoals", "goalAssists", "yellowCards", "redCards", "totalShots", "shotsOnTarget"):
            try:
                out[name] = int(round(float(st.get("value") or 0)))
            except (TypeError, ValueError):
                out[name] = 0
    return out


def compact_roster_side(node: dict[str, Any] | None) -> dict[str, Any] | None:
    if not node or not isinstance(node.get("roster"), list) or len(node["roster"]) == 0:
        return None
    team = node.get("team") or {}
    players: list[dict[str, Any]] = []
    for item in node["roster"]:
        ath = item.get("athlete") or {}
        aid = str(ath.get("id") or "").strip()
        dname = str(ath.get("displayName") or ath.get("fullName") or ath.get("shortName") or "").strip()
        if not aid and not dname:
            continue
        starter = bool(item.get("starter"))
        raw_sub_in = item.get("subbedIn")
        subbed_in = bool(raw_sub_in.get("didSub", True)) if isinstance(raw_sub_in, dict) else bool(raw_sub_in)
        raw_sub_out = item.get("subbedOut")
        subbed_out = bool(raw_sub_out.get("didSub", True)) if isinstance(raw_sub_out, dict) else bool(raw_sub_out)
        sub_in_min, sub_out_min, red_play = extract_sub_minutes(item)
        st_map = extract_stat_map(item)

        fp_raw = item.get("formationPlace")
        try:
            fp = int(fp_raw) if fp_raw is not None and str(fp_raw).isdigit() else 0
        except ValueError:
            fp = 0

        pos_abbr = str(((item.get("position") or {}).get("abbreviation")) or "").strip().upper()
        jersey = str(item.get("jersey") or ath.get("jersey") or "").strip()

        players.append(
            {
                "id": aid,
                "n": dname,
                "j": jersey,
                "p": pos_abbr,
                "fp": fp,
                "st": 1 if starter else 0,
                "si": 1 if subbed_in else 0,
                "so": 1 if subbed_out else 0,
                "inM": sub_in_min,
                "outM": sub_out_min,
                "g": st_map.get("totalGoals", 0),
                "a": st_map.get("goalAssists", 0),
                "yc": st_map.get("yellowCards", 0),
                "rc": max(st_map.get("redCards", 0), 1 if red_play else 0),
            }
        )
    return {
        "homeAway": node.get("homeAway"),
        "teamId": str(team.get("id") or ""),
        "teamName": str(team.get("displayName") or ""),
        "formation": normalize_formation(node.get("formation")),
        "players": players,
    }


def fetch_or_load_compact_lineup(
    league_id: str,
    match_id: str,
    refresh: bool = False,
    archive_map: dict[str, dict[str, Any]] | None = None,
) -> tuple[dict[str, Any] | None, str]:
    """Returns (compact_lineup_or_none, source_tag: 'cache' | 'archive' | 'network' | 'miss')."""
    COMPACT_LINEUP_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    compact_path = COMPACT_LINEUP_CACHE_DIR / f"{league_id}_{match_id}.json"

    if compact_path.exists() and not refresh:
        try:
            data = json.loads(compact_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("sides"):
                return data, "cache"
        except Exception:
            pass

    if archive_map and not refresh:
        archived = archive_map.get(str(match_id))
        if isinstance(archived, dict) and archived.get("sides"):
            try:
                compact_path.write_text(
                    json.dumps(archived, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
            except Exception:
                pass
            return archived, "archive"

    # Check if full legacy summary cache already exists locally
    legacy_path = LEGACY_SUMMARY_CACHE_DIR / f"{league_id}_{match_id}.json"
    raw_summary: dict[str, Any] | None = None
    if legacy_path.exists() and not refresh:
        try:
            raw_summary = json.loads(legacy_path.read_text(encoding="utf-8"))
        except Exception:
            raw_summary = None

    from_network = False
    if raw_summary is None:
        url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league_id}/summary?event={match_id}"
        try:
            raw_summary = fetch_url_json(url, retries=3, timeout=15)
            from_network = True
        except Exception:
            return None, "miss"

    rosters = raw_summary.get("rosters") or []
    sides: list[dict[str, Any]] = []
    for node in rosters:
        comp = compact_roster_side(node)
        if comp:
            sides.append(comp)

    if not sides:
        return None, "miss"

    payload = {
        "matchId": match_id,
        "leagueId": league_id,
        "sides": sides,
    }
    compact_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return payload, ("network" if from_network else "cache")


def score_player_for_slot(espn_code: str, card_pos: str, slot: dict[str, Any]) -> float:
    p_grp, p_side = espn_pos_group_and_side(espn_code, card_pos)
    s_grp = slot["group"]
    s_side = slot["side"]
    c = (espn_code or "").upper().strip()

    # Hard separation for GK
    if s_grp == "GK":
        return 1000.0 if p_grp == "GK" else -1000.0
    if p_grp == "GK":
        return -1000.0

    score = 0.0
    if c in slot["codes"]:
        idx = slot["codes"].index(c)
        score += 120.0 - idx * 8.0
    elif espn_pos_to_display(c, card_pos) in slot["codes"]:
        score += 75.0

    # Group compatibility
    if p_grp == s_grp:
        score += 55.0
    elif (p_grp, s_grp) in (
        ("DM", "MID"),
        ("MID", "DM"),
        ("ATT", "MID"),
        ("MID", "ATT"),
        ("ATT", "FWD"),
        ("FWD", "ATT"),
    ):
        score += 28.0
    elif (p_grp, s_grp) in (("DEF", "DM"), ("DM", "DEF"), ("MID", "FWD"), ("FWD", "MID")):
        score += 5.0
    else:
        score -= 40.0

    # Left / Center / Right fidelity
    if p_side == s_side:
        score += 36.0
    elif p_side == "C" or s_side == "C":
        score += 6.0
    else:
        # Opposite flank penalty (left vs right)
        score -= 48.0

    return score


def assign_11_to_template(
    starters: list[dict[str, Any]],
    template: list[dict[str, Any]],
) -> list[tuple[int, dict[str, Any]]]:
    """
    Assigns up to 11 match starters to the 11 canonical template slots using
    exact Kuhn-Munkres / Hungarian max-weight bipartite matching (via small-N DP/augmenting).
    Guarantees every starter gets the best geometrically accurate slot with zero duplicates.
    """
    n_slots = len(template)
    n_players = len(starters)
    if n_players == 0 or n_slots == 0:
        return []

    size = max(n_slots, n_players)
    # Build cost matrix (negated score for minimization)
    BIG = 1e6
    cost = [[0.0] * size for _ in range(size)]
    for i in range(n_slots):
        for j in range(n_players):
            s = score_player_for_slot(starters[j]["p"], starters[j].get("cardPos", ""), template[i])
            cost[i][j] = -s
        for j in range(n_players, size):
            cost[i][j] = BIG
    for i in range(n_slots, size):
        for j in range(size):
            cost[i][j] = BIG

    # Standard O(N^3) Hungarian algorithm (N=11 -> ~1,300 ops, instantaneous)
    u = [0.0] * (size + 1)
    v = [0.0] * (size + 1)
    p = [0] * (size + 1)
    way = [0] * (size + 1)

    for i in range(1, size + 1):
        p[0] = i
        j0 = 0
        minv = [float("inf")] * (size + 1)
        used = [False] * (size + 1)
        while True:
            used[j0] = True
            i0 = p[j0]
            delta = float("inf")
            j1 = 0
            for j in range(1, size + 1):
                if not used[j]:
                    cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
                    if cur < minv[j]:
                        minv[j] = cur
                        way[j] = j0
                    if minv[j] < delta:
                        delta = minv[j]
                        j1 = j
            for j in range(size + 1):
                if used[j]:
                    u[p[j]] += delta
                    v[j] -= delta
                else:
                    minv[j] -= delta
            j0 = j1
            if p[j0] == 0:
                break
        while True:
            j1 = way[j0]
            p[j0] = p[j1]
            j0 = j1
            if j0 == 0:
                break

    assignment: list[tuple[int, dict[str, Any]]] = []
    slot_to_player: dict[int, int] = {}
    for j in range(1, size + 1):
        if p[j] > 0 and p[j] <= n_slots and j <= n_players:
            slot_to_player[p[j] - 1] = j - 1

    for si in range(n_slots):
        if si in slot_to_player:
            assignment.append((si, starters[slot_to_player[si]]))
    return assignment


def assign_distinct_primary_starters_for_formation(
    template: list[dict[str, Any]],
    slot_player_counts: dict[int, Counter[str]],
    player_total_starts: dict[str, int],
    player_meta: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Given per-slot start histograms across all matches played in a formation,
    selects 11 DISTINCT primary starters maximizing total starts-in-slot (via Hungarian),
    and attaches the top 2 alternative starters (backups) for each slot.
    """
    n_slots = len(template)
    candidate_keys_set: set[str] = set()
    for si in range(n_slots):
        for pk, _ in slot_player_counts[si].most_common(6):
            candidate_keys_set.add(pk)
    candidates = sorted(
        candidate_keys_set,
        key=lambda pk: (-player_total_starts.get(pk, 0), -int(player_meta.get(pk, {}).get("ovr") or 0)),
    )

    if not candidates:
        return []

    # Hungarian matching between n_slots and candidates
    n_cand = len(candidates)
    size = max(n_slots, n_cand)
    cost = [[0.0] * size for _ in range(size)]
    for i in range(n_slots):
        for j in range(n_cand):
            pk = candidates[j]
            cnt = slot_player_counts[i].get(pk, 0)
            pm = player_meta.get(pk, {})
            is_gk_slot = template[i]["group"] == "GK"
            is_gk_player = pm.get("position") == "GK"
            if is_gk_slot != is_gk_player:
                weight = -5000.0
            elif cnt > 0:
                weight = cnt * 100.0 + player_total_starts.get(pk, 0) * 1.5 + float(pm.get("ovr") or 70) * 0.08
            else:
                # Tiny fallback only if no one else started here
                weight = -50.0 + score_player_for_slot(pm.get("position", ""), pm.get("position", ""), template[i]) * 0.1
            cost[i][j] = -weight

    u = [0.0] * (size + 1)
    v = [0.0] * (size + 1)
    p = [0] * (size + 1)
    way = [0] * (size + 1)
    for i in range(1, size + 1):
        p[0] = i
        j0 = 0
        minv = [float("inf")] * (size + 1)
        used = [False] * (size + 1)
        while True:
            used[j0] = True
            i0 = p[j0]
            delta = float("inf")
            j1 = 0
            for j in range(1, size + 1):
                if not used[j]:
                    cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
                    if cur < minv[j]:
                        minv[j] = cur
                        way[j] = j0
                    if minv[j] < delta:
                        delta = minv[j]
                        j1 = j
            for j in range(size + 1):
                if used[j]:
                    u[p[j]] += delta
                    v[j] -= delta
                else:
                    minv[j] -= delta
            j0 = j1
            if p[j0] == 0:
                break
        while True:
            j1 = way[j0]
            p[j0] = p[j1]
            j0 = j1
            if j0 == 0:
                break

    slot_primary: dict[int, str] = {}
    for j in range(1, size + 1):
        if p[j] > 0 and p[j] <= n_slots and j <= n_cand:
            slot_primary[p[j] - 1] = candidates[j - 1]

    out_slots: list[dict[str, Any]] = []
    for si, tpl in enumerate(template):
        prim_pk = slot_primary.get(si)
        if not prim_pk:
            continue
        pm = player_meta.get(prim_pk, {})
        backups: list[dict[str, Any]] = []
        for bpk, bcnt in slot_player_counts[si].most_common(5):
            if bpk == prim_pk or bcnt <= 0:
                continue
            bm = player_meta.get(bpk, {})
            backups.append(
                {
                    "cardId": bm.get("cardId"),
                    "espnId": bm.get("espnId", ""),
                    "name": bm.get("name", ""),
                    "nameZh": bm.get("nameZh", bm.get("name", "")),
                    "jersey": bm.get("jersey", ""),
                    "ovr": bm.get("ovr"),
                    "position": bm.get("position", tpl["role"]),
                    "startsInSlot": bcnt,
                }
            )
            if len(backups) >= 2:
                break

        out_slots.append(
            {
                "slotIndex": si + 1,
                "role": tpl["role"],
                "group": "GK" if tpl["group"] == "GK" else ("DEF" if tpl["group"] == "DEF" else ("FWD" if tpl["group"] == "FWD" else "MID")),
                "x": tpl["x"],
                "y": tpl["y"],
                "primaryPlayer": {
                    "cardId": pm.get("cardId"),
                    "espnId": pm.get("espnId", ""),
                    "name": pm.get("name", ""),
                    "nameZh": pm.get("nameZh", pm.get("name", "")),
                    "jersey": pm.get("jersey", ""),
                    "ovr": pm.get("ovr"),
                    "position": pm.get("position", tpl["role"]),
                    "startsInSlot": slot_player_counts[si].get(prim_pk, 0),
                    "totalStarts": player_total_starts.get(prim_pk, 0),
                },
                "backups": backups,
            }
        )
    return out_slots


def formation_backline_group(formation: str) -> str:
    first_num = formation.split("-")[0] if formation else "4"
    if first_num == "3":
        return "3中卫体系"
    if first_num == "5":
        return "5后卫体系"
    return "4后卫体系"


def classify_usage_tier(
    starts: int,
    sub_ins: int,
    appearances: int,
    matches_analyzed: int,
) -> str:
    if appearances <= 0:
        return "unused"
    denom = max(1, matches_analyzed)
    start_rate = (starts / denom) * 100.0
    app_rate = (appearances / denom) * 100.0

    if start_rate >= 72.0 and starts >= max(3, int(round(denom * 0.65))):
        return "iron_core"
    if start_rate >= 48.0:
        return "regular"
    if start_rate >= 22.0 or (app_rate >= 55.0 and starts >= 2):
        return "rotation"
    if sub_ins >= 3 and sub_ins > starts:
        return "impact_sub"
    return "fringe"


def build_team_formations(refresh: bool = False, max_workers: int = 16) -> None:
    t0 = time.time()
    started_iso = now_utc_iso()
    idx_file = OUTPUT_DIR / "index.json"
    hub_file = OUTPUT_DIR / "match_hub.json"

    if not idx_file.exists() or not hub_file.exists():
        raise FileNotFoundError("Missing public/data/index.json or public/data/match_hub.json")

    idx_data = json.loads(idx_file.read_text(encoding="utf-8"))
    latest_month = idx_data["latestMonth"]
    month_file = MONTHS_DIR / f"{latest_month}.json"
    month_data = json.loads(month_file.read_text(encoding="utf-8"))
    hub_data = json.loads(hub_file.read_text(encoding="utf-8"))

    clubs: list[dict[str, Any]] = month_data["clubs"]
    cards: list[dict[str, Any]] = month_data["cards"]
    club_by_id = {c["id"]: c for c in clubs}
    coach_by_club = {c["clubId"]: c for c in cards if c.get("role") == "coach"}

    # Build fast player lookups per club & globally
    club_players_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_espn_id_club: dict[tuple[str, str], dict[str, Any]] = {}
    by_espn_id_global: dict[str, dict[str, Any]] = {}
    by_name_club: dict[tuple[str, str], dict[str, Any]] = {}
    by_jersey_club: dict[tuple[str, str], dict[str, Any]] = {}

    for c in cards:
        if c.get("role") != "player":
            continue
        cid = c["clubId"]
        club_players_map[cid].append(c)
        parts = str(c["id"]).split("_")
        if len(parts) >= 3:
            eid = parts[-1]
            by_espn_id_club[(cid, eid)] = c
            by_espn_id_global[f"{c['leagueId']}_{eid}"] = c
        for nm in (c.get("name"), c.get("shortName")):
            nk = norm_text(nm)
            if nk:
                by_name_club[(cid, nk)] = c
        if c.get("jersey"):
            by_jersey_club[(cid, str(c["jersey"]))] = c

    # Completed matches sorted chronologically (oldest -> newest)
    post_matches = [m for m in hub_data["matches"] if m.get("status") == "post"]
    post_matches.sort(key=lambda m: (m.get("kickoffUtc") or "", m.get("id") or ""))

    # Load permanent git-tracked historical official lineups archive so cold runs skip redundant ESPN calls
    archive_map = load_historical_lineups_archive(HISTORICAL_LINEUPS_FILE)
    if archive_map:
        print(f"[TeamFormations] Loaded {len(archive_map)} archived official lineups from {HISTORICAL_LINEUPS_FILE.name}.")

    print(
        f"[TeamFormations] Fetching/loading official ESPN rosters for {len(post_matches)} completed matches "
        f"(workers={max_workers}, refresh={refresh})..."
    )

    lineup_by_match_id: dict[str, dict[str, Any]] = {}
    failed_count = 0
    source_counter: Counter[str] = Counter()

    def _task(m: dict[str, Any]) -> tuple[str, dict[str, Any] | None, str]:
        res, src = fetch_or_load_compact_lineup(
            m["leagueId"],
            m["id"],
            refresh=refresh,
            archive_map=archive_map,
        )
        return m["id"], res, src

    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = [pool.submit(_task, m) for m in post_matches]
        done = 0
        for fut in concurrent.futures.as_completed(futures):
            done += 1
            mid, res, src = fut.result()
            source_counter[src] += 1
            if res:
                lineup_by_match_id[mid] = res
            else:
                failed_count += 1
            if done % 100 == 0 or done == len(post_matches):
                print(
                    f"  [TeamFormations] Progress: {done}/{len(post_matches)} "
                    f"(loaded={len(lineup_by_match_id)}, net={source_counter['network']}, "
                    f"cache={source_counter['cache']}, archive={source_counter['archive']}, "
                    f"missing={failed_count}, {time.time() - t0:.1f}s)"
                )

    # Helper to match ESPN roster player -> FutCard
    def match_card(club_id: str, league_id: str, espn_id: str, disp_name: str, jersey: str) -> dict[str, Any] | None:
        if espn_id:
            hit = by_espn_id_club.get((club_id, espn_id)) or by_espn_id_global.get(f"{league_id}_{espn_id}")
            if hit:
                return hit
        nk = norm_text(disp_name)
        if nk:
            hit = by_name_club.get((club_id, nk))
            if hit:
                return hit
            tokens = nk.split()
            last_tok = tokens[-1] if tokens else ""
            if len(last_tok) >= 4:
                for p in club_players_map.get(club_id, []):
                    pnk = norm_text(p.get("name"))
                    if pnk.endswith(f" {last_tok}") or pnk == last_tok:
                        return p
        if jersey:
            hit = by_jersey_club.get((club_id, jersey))
            if hit:
                return hit
        return None

    # Per-club accumulators
    club_match_records: dict[str, list[dict[str, Any]]] = defaultdict(list)
    club_formation_stats: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    club_formation_slot_counts: dict[str, dict[str, dict[int, Counter[str]]]] = defaultdict(
        lambda: defaultdict(lambda: defaultdict(Counter))
    )
    club_player_stats: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    club_player_meta: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)

    # Global & league formation aggregators (by real match deployment)
    global_form_matches: dict[str, dict[str, Any]] = {}
    league_form_matches: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)

    def ensure_player_entry(
        club_id: str,
        league_id: str,
        espn_id: str,
        disp_name: str,
        jersey: str,
        espn_pos: str,
    ) -> tuple[str, dict[str, Any], dict[str, Any]]:
        card = match_card(club_id, league_id, espn_id, disp_name, jersey)
        pkey = card["id"] if card else f"espn_{espn_id or norm_text(disp_name)}"

        if pkey not in club_player_meta[club_id]:
            if card:
                club_player_meta[club_id][pkey] = {
                    "cardId": card["id"],
                    "espnId": espn_id or str(card["id"]).split("_")[-1],
                    "name": card["name"],
                    "nameZh": card.get("nameZh") or card.get("shortName") or card["name"],
                    "jersey": str(card.get("jersey") or jersey or ""),
                    "position": card["position"],
                    "positionGroup": card["positionGroup"],
                    "ovr": int(card["ovr"]),
                    "avatarUrl": card.get("avatarUrl"),
                }
            else:
                std_pos = espn_pos_to_display(espn_pos, "CM")
                grp = "GK" if std_pos == "GK" else ("DEF" if std_pos in ("CB", "LB", "RB", "LWB", "RWB") else ("FWD" if std_pos in ("ST", "CF", "LW", "RW") else "MID"))
                short_name = disp_name.split()[-1] if disp_name.split() else disp_name
                club_player_meta[club_id][pkey] = {
                    "cardId": None,
                    "espnId": espn_id,
                    "name": disp_name or "替补/青训球员",
                    "nameZh": resolve_player_name_zh(disp_name, short_name) if disp_name else "替补/青训球员",
                    "jersey": jersey,
                    "position": std_pos,
                    "positionGroup": grp,
                    "ovr": None,
                    "avatarUrl": None,
                }

        if pkey not in club_player_stats[club_id]:
            club_player_stats[club_id][pkey] = {
                "starts": 0,
                "subIns": 0,
                "unusedBench": 0,
                "minutes": 0,
                "goals": 0,
                "assists": 0,
                "yellowCards": 0,
                "redCards": 0,
                "posCounter": Counter(),
                "matchHistory": {},  # matchId -> {status, minutes}
            }
        return pkey, club_player_meta[club_id][pkey], club_player_stats[club_id][pkey]

    # Process every completed match in chronological order
    analyzed_match_pairs = 0
    for m in post_matches:
        mid = m["id"]
        lid = m["leagueId"]
        l_pack = lineup_by_match_id.get(mid)
        if not l_pack:
            continue

        sides = l_pack.get("sides") or []
        home_espn_tid = str(m["homeClubId"]).split("_")[-1]
        away_espn_tid = str(m["awayClubId"]).split("_")[-1]

        side_pairs = [
            (
                "home",
                m["homeClubId"],
                m["awayClubId"],
                m["awayNameZh"],
                m["awayLogo"],
                m.get("homeScore"),
                m.get("awayScore"),
                home_espn_tid,
            ),
            (
                "away",
                m["awayClubId"],
                m["homeClubId"],
                m["homeNameZh"],
                m["homeLogo"],
                m.get("awayScore"),
                m.get("homeScore"),
                away_espn_tid,
            ),
        ]

        for ha, cid, opp_cid, opp_name_zh, opp_logo, gf_raw, ga_raw, espn_tid in side_pairs:
            if cid not in club_by_id:
                continue
            side = next((s for s in sides if s.get("homeAway") == ha), None)
            if not side:
                side = next((s for s in sides if s.get("teamId") == espn_tid), None)
            if not side:
                continue

            raw_players = side.get("players") or []
            raw_starters = [x for x in raw_players if x.get("st") == 1]
            if len(raw_starters) < 9:
                continue

            analyzed_match_pairs += 1
            club = club_by_id[cid]
            fmt = side.get("formation") or normalize_formation(club.get("formation")) or "4-2-3-1"

            gf = int(gf_raw) if gf_raw is not None else 0
            ga = int(ga_raw) if ga_raw is not None else 0
            res_code = "W" if gf > ga else ("D" if gf == ga else "L")

            # Aggregate formation W/D/L
            for bucket in (club_formation_stats[cid], global_form_matches, league_form_matches[lid]):
                if fmt not in bucket:
                    bucket[fmt] = {
                        "count": 0,
                        "wins": 0,
                        "draws": 0,
                        "losses": 0,
                        "gf": 0,
                        "ga": 0,
                        "lastUsedDate": "",
                    }
                fb = bucket[fmt]
                fb["count"] += 1
                if res_code == "W":
                    fb["wins"] += 1
                elif res_code == "D":
                    fb["draws"] += 1
                else:
                    fb["losses"] += 1
                fb["gf"] += gf
                fb["ga"] += ga
                if (m.get("dateBj") or "") >= fb["lastUsedDate"]:
                    fb["lastUsedDate"] = m.get("dateBj") or ""

            # Process every player in this match roster
            enriched_starters: list[dict[str, Any]] = []
            match_subs_in: list[dict[str, Any]] = []
            match_starter_pkeys: list[str] = []

            for rp in raw_players:
                pkey, pmeta, pstat = ensure_player_entry(
                    cid, lid, rp.get("id", ""), rp.get("n", ""), rp.get("j", ""), rp.get("p", "")
                )
                is_st = rp.get("st") == 1
                is_si = rp.get("si") == 1
                is_so = rp.get("so") == 1
                in_m = rp.get("inM")
                out_m = rp.get("outM")

                if is_st:
                    pstat["starts"] += 1
                    played_min = out_m if (is_so and isinstance(out_m, int)) else (out_m if (rp.get("rc", 0) > 0 and isinstance(out_m, int)) else (72 if is_so else 90))
                    played_min = max(1, min(90, int(played_min)))
                    pstat["minutes"] += played_min
                    std_pos = espn_pos_to_display(rp.get("p", ""), pmeta["position"])
                    pstat["posCounter"][std_pos] += 1
                    pstat["matchHistory"][mid] = {"status": "start", "minutes": played_min}
                    match_starter_pkeys.append(pkey)
                    enriched_starters.append(
                        {
                            "pkey": pkey,
                            "p": rp.get("p", ""),
                            "fp": rp.get("fp", 0),
                            "cardPos": pmeta["position"],
                            "cardId": pmeta["cardId"],
                            "nameZh": pmeta["nameZh"],
                            "jersey": pmeta["jersey"],
                            "subOutMin": out_m if is_so else None,
                            "goals": rp.get("g", 0),
                        }
                    )
                elif is_si:
                    pstat["subIns"] += 1
                    if isinstance(in_m, int):
                        if is_so and isinstance(out_m, int) and out_m > in_m:
                            played_min = out_m - in_m
                        else:
                            played_min = max(1, 90 - in_m)
                    else:
                        played_min = 18
                    played_min = max(1, min(90, int(played_min)))
                    pstat["minutes"] += played_min
                    pstat["matchHistory"][mid] = {"status": "sub", "minutes": played_min}
                    match_subs_in.append(
                        {
                            "cardId": pmeta["cardId"],
                            "nameZh": pmeta["nameZh"],
                            "jersey": pmeta["jersey"],
                            "position": pmeta["position"],
                            "subInMin": in_m,
                            "goals": rp.get("g", 0),
                        }
                    )
                else:
                    pstat["unusedBench"] += 1
                    pstat["matchHistory"][mid] = {"status": "bench", "minutes": 0}

                if is_st or is_si:
                    pstat["goals"] += int(rp.get("g", 0))
                    pstat["assists"] += int(rp.get("a", 0))
                    pstat["yellowCards"] += int(rp.get("yc", 0))
                    pstat["redCards"] += int(rp.get("rc", 0))

            # Map the 11 starters onto the canonical slots of `fmt`
            template = get_formation_template(fmt)
            assigned_slots = assign_11_to_template(enriched_starters[:11], template)
            match_starters_ordered: list[dict[str, Any]] = []
            for slot_idx, st_obj in assigned_slots:
                club_formation_slot_counts[cid][fmt][slot_idx][st_obj["pkey"]] += 1
                match_starters_ordered.append(
                    {
                        "cardId": st_obj["cardId"],
                        "nameZh": st_obj["nameZh"],
                        "jersey": st_obj["jersey"],
                        "role": template[slot_idx]["role"],
                        "subOutMin": st_obj["subOutMin"],
                        "goals": st_obj["goals"],
                    }
                )

            match_subs_in.sort(key=lambda s: s["subInMin"] if isinstance(s["subInMin"], int) else 99)

            club_match_records[cid].append(
                {
                    "matchId": mid,
                    "dateBj": m.get("dateBj") or "",
                    "roundLabel": m.get("roundLabel") or "",
                    "isHome": ha == "home",
                    "opponentClubId": opp_cid,
                    "opponentNameZh": opp_name_zh,
                    "opponentLogo": opp_logo,
                    "scoreText": f"{gf}-{ga}",
                    "result": res_code,
                    "formation": fmt,
                    "starterKeys": match_starter_pkeys,
                    "starters": match_starters_ordered,
                    "subsIn": match_subs_in,
                }
            )

    # Assemble final 96-club profiles
    club_profiles: list[dict[str, Any]] = []
    primary_form_club_counter: Counter[str] = Counter()
    league_primary_form_counter: dict[str, Counter[str]] = defaultdict(Counter)
    league_backline_counter: dict[str, Counter[str]] = defaultdict(Counter)
    global_backline_counter: Counter[str] = Counter()
    total_unique_used_players = 0

    for club in sorted(clubs, key=lambda c: (c["leagueId"], c["rank"])):
        cid = club["id"]
        lid = club["leagueId"]
        coach_card = coach_by_club.get(cid)
        reg_fmt = normalize_formation(club.get("formation") or (coach_card or {}).get("formation")) or "4-2-3-1"
        tactical_style = (coach_card or {}).get("tacticalStyle") or "均衡攻守体系"

        records = club_match_records.get(cid, [])
        matches_analyzed = len(records)

        # Ensure all registered club squad players exist in club_player_meta (even 0-appearance unused)
        for p in club_players_map.get(cid, []):
            pkey = p["id"]
            if pkey not in club_player_meta[cid]:
                club_player_meta[cid][pkey] = {
                    "cardId": p["id"],
                    "espnId": str(p["id"]).split("_")[-1],
                    "name": p["name"],
                    "nameZh": p.get("nameZh") or p.get("shortName") or p["name"],
                    "jersey": str(p.get("jersey") or ""),
                    "position": p["position"],
                    "positionGroup": p["positionGroup"],
                    "ovr": int(p["ovr"]),
                    "avatarUrl": p.get("avatarUrl"),
                }
            if pkey not in club_player_stats[cid]:
                club_player_stats[cid][pkey] = {
                    "starts": 0,
                    "subIns": 0,
                    "unusedBench": 0,
                    "minutes": 0,
                    "goals": 0,
                    "assists": 0,
                    "yellowCards": 0,
                    "redCards": 0,
                    "posCounter": Counter(),
                    "matchHistory": {},
                }

        player_total_starts = {pk: st["starts"] for pk, st in club_player_stats[cid].items()}

        # Build sorted formation stats list
        fmt_items: list[dict[str, Any]] = []
        raw_fmt_map = club_formation_stats.get(cid, {})
        for fmt, st in sorted(
            raw_fmt_map.items(),
            key=lambda kv: (-kv[1]["count"], -(kv[1]["wins"] * 3 + kv[1]["draws"]), kv[0]),
        ):
            cnt = st["count"]
            pct = round((cnt / max(1, matches_analyzed)) * 100.0, 1)
            win_rate = round((st["wins"] / max(1, cnt)) * 100.0, 1)
            ppg = round((st["wins"] * 3 + st["draws"]) / max(1, cnt), 2)
            tpl = get_formation_template(fmt)
            lineup_slots = assign_distinct_primary_starters_for_formation(
                tpl,
                club_formation_slot_counts[cid][fmt],
                player_total_starts,
                club_player_meta[cid],
            )
            fmt_items.append(
                {
                    "formation": fmt,
                    "backlineGroup": formation_backline_group(fmt),
                    "count": cnt,
                    "pct": pct,
                    "wins": st["wins"],
                    "draws": st["draws"],
                    "losses": st["losses"],
                    "winRatePct": win_rate,
                    "ppg": ppg,
                    "goalsFor": st["gf"],
                    "goalsAgainst": st["ga"],
                    "avgGoalsFor": round(st["gf"] / max(1, cnt), 2),
                    "avgGoalsAgainst": round(st["ga"] / max(1, cnt), 2),
                    "lastUsedDate": st["lastUsedDate"],
                    "lineupSlots": lineup_slots,
                }
            )

        primary_fmt = fmt_items[0]["formation"] if fmt_items else reg_fmt
        primary_pct = fmt_items[0]["pct"] if fmt_items else 100.0
        primary_win_rate = fmt_items[0]["winRatePct"] if fmt_items else 0.0
        backline_grp = formation_backline_group(primary_fmt)

        if primary_pct >= 70.0:
            stability = "locked"
        elif primary_pct >= 45.0:
            stability = "dual"
        else:
            stability = "flexible"

        primary_form_club_counter[primary_fmt] += 1
        league_primary_form_counter[lid][primary_fmt] += 1
        league_backline_counter[lid][backline_grp] += 1
        global_backline_counter[backline_grp] += 1

        # Compute average XI lineup changes between consecutive matches
        if len(records) >= 2:
            diffs = []
            for idx_r in range(1, len(records)):
                prev_set = set(records[idx_r - 1]["starterKeys"])
                cur_set = set(records[idx_r]["starterKeys"])
                if prev_set and cur_set:
                    diffs.append(len(cur_set - prev_set))
            avg_changes = round(sum(diffs) / max(1, len(diffs)), 2) if diffs else 0.0
        else:
            avg_changes = 0.0

        # Build complete squad usage list
        last5_records = records[-5:]
        squad_usage: list[dict[str, Any]] = []
        tier_counts: Counter[str] = Counter()

        for pkey, pstat in club_player_stats[cid].items():
            pm = club_player_meta[cid][pkey]
            starts = pstat["starts"]
            sub_ins = pstat["subIns"]
            apps = starts + sub_ins
            mins = pstat["minutes"]
            tier = classify_usage_tier(starts, sub_ins, apps, matches_analyzed)
            tier_counts[tier] += 1

            played_positions = [pos for pos, _ in pstat["posCounter"].most_common(3)]
            if not played_positions:
                played_positions = [pm["position"]]

            recent5 = []
            if apps > 0 or pstat["unusedBench"] > 0:
                for rec in last5_records:
                    mh = pstat["matchHistory"].get(rec["matchId"])
                    recent5.append(
                        {
                            "matchId": rec["matchId"],
                            "status": mh["status"] if mh else "absent",
                            "minutes": mh["minutes"] if mh else 0,
                        }
                    )

            squad_usage.append(
                {
                    "playerKey": pkey,
                    "cardId": pm["cardId"],
                    "espnId": pm["espnId"],
                    "name": pm["name"],
                    "nameZh": pm["nameZh"],
                    "jersey": pm["jersey"],
                    "position": pm["position"],
                    "positionGroup": pm["positionGroup"],
                    "ovr": pm["ovr"],
                    "playedPositions": played_positions,
                    "appearances": apps,
                    "starts": starts,
                    "subIns": sub_ins,
                    "unusedBench": pstat["unusedBench"],
                    "minutes": mins,
                    "avgMinutes": round(mins / apps, 1) if apps > 0 else 0.0,
                    "startRatePct": round((starts / max(1, matches_analyzed)) * 100.0, 1) if matches_analyzed > 0 else 0.0,
                    "appearanceRatePct": round((apps / max(1, matches_analyzed)) * 100.0, 1) if matches_analyzed > 0 else 0.0,
                    "usageTier": tier,
                    "goals": pstat["goals"],
                    "assists": pstat["assists"],
                    "yellowCards": pstat["yellowCards"],
                    "redCards": pstat["redCards"],
                    "recent5": recent5,
                }
            )

        squad_usage.sort(
            key=lambda x: (
                -x["starts"],
                -x["minutes"],
                -x["appearances"],
                -(x["ovr"] or 0),
                x["nameZh"],
            )
        )

        used_players_cnt = sum(1 for x in squad_usage if x["appearances"] > 0)
        total_unique_used_players += used_players_cnt

        # Most-used Starting XI summary (from primary formation's 11 slots if available, else top 11 starters)
        if fmt_items and len(fmt_items[0]["lineupSlots"]) == 11:
            most_used_xi = [
                {
                    "cardId": sl["primaryPlayer"]["cardId"],
                    "nameZh": sl["primaryPlayer"]["nameZh"],
                    "jersey": sl["primaryPlayer"]["jersey"],
                    "role": sl["role"],
                    "group": sl["group"],
                    "ovr": sl["primaryPlayer"]["ovr"],
                    "starts": sl["primaryPlayer"]["totalStarts"],
                }
                for sl in fmt_items[0]["lineupSlots"]
            ]
        else:
            most_used_xi = [
                {
                    "cardId": p["cardId"],
                    "nameZh": p["nameZh"],
                    "jersey": p["jersey"],
                    "role": p["position"],
                    "group": p["positionGroup"],
                    "ovr": p["ovr"],
                    "starts": p["starts"],
                }
                for p in squad_usage[:11]
            ]

        xi_card_ids = {x["cardId"] for x in most_used_xi if x["cardId"]}
        xi_names = {x["nameZh"] for x in most_used_xi}
        top_subs = [
            {
                "cardId": p["cardId"],
                "nameZh": p["nameZh"],
                "jersey": p["jersey"],
                "position": p["position"],
                "ovr": p["ovr"],
                "starts": p["starts"],
                "subIns": p["subIns"],
                "appearances": p["appearances"],
                "minutes": p["minutes"],
            }
            for p in sorted(
                [
                    u
                    for u in squad_usage
                    if u["appearances"] > 0
                    and (u["cardId"] not in xi_card_ids if u["cardId"] else u["nameZh"] not in xi_names)
                ],
                key=lambda u: (-u["appearances"], -u["subIns"], -u["minutes"]),
            )[:5]
        ]

        # Keep ALL season completed matches (newest first) so every match's real starting XI is archived & viewable
        recent_matches_clean = []
        for rec in reversed(records):
            recent_matches_clean.append(
                {
                    "matchId": rec["matchId"],
                    "dateBj": rec["dateBj"],
                    "roundLabel": rec["roundLabel"],
                    "isHome": rec["isHome"],
                    "opponentClubId": rec["opponentClubId"],
                    "opponentNameZh": rec["opponentNameZh"],
                    "scoreText": rec["scoreText"],
                    "result": rec["result"],
                    "formation": rec["formation"],
                    "starters": rec["starters"],
                    "subsIn": rec["subsIn"],
                }
            )

        club_profiles.append(
            {
                "clubId": cid,
                "leagueId": lid,
                "leagueName": club["leagueName"],
                "clubName": club["name"],
                "clubNameZh": club["nameZh"],
                "logo": club["logo"],
                "rank": club["rank"],
                "points": club["points"],
                "played": club["played"],
                "avgSquadOvr": club["avgSquadOvr"],
                "coachId": club["coachId"],
                "coachName": club["coachName"],
                "registeredFormation": reg_fmt,
                "tacticalStyle": tactical_style,
                "matchesAnalyzed": matches_analyzed,
                "primaryFormation": primary_fmt,
                "primaryFormationPct": primary_pct,
                "primaryFormationWinRatePct": primary_win_rate,
                "formationStability": stability,
                "backlineGroup": backline_grp,
                "distinctFormationsCount": len(fmt_items),
                "formations": fmt_items,
                "squadSummary": {
                    "totalRosterPlayers": len(squad_usage),
                    "totalUsedPlayers": used_players_cnt,
                    "ironCoreCount": tier_counts["iron_core"],
                    "regularCount": tier_counts["regular"],
                    "rotationCount": tier_counts["rotation"],
                    "impactSubCount": tier_counts["impact_sub"],
                    "fringeCount": tier_counts["fringe"],
                    "unusedCount": tier_counts["unused"],
                    "avgLineupChangesPerMatch": avg_changes,
                    "mostUsedStartingXI": most_used_xi,
                    "topSubs": top_subs,
                },
                "squadUsage": squad_usage,
                "recentMatches": recent_matches_clean,
            }
        )

    def summarize_formation_ranking(
        match_bucket: dict[str, dict[str, Any]],
        primary_counter: Counter[str],
    ) -> list[dict[str, Any]]:
        total_deployments = sum(v["count"] for v in match_bucket.values())
        rows = []
        for fmt, st in sorted(
            match_bucket.items(),
            key=lambda kv: (-primary_counter.get(kv[0], 0), -kv[1]["count"], kv[0]),
        ):
            cnt = st["count"]
            rows.append(
                {
                    "formation": fmt,
                    "backlineGroup": formation_backline_group(fmt),
                    "primaryClubCount": primary_counter.get(fmt, 0),
                    "matchDeployments": cnt,
                    "deploymentPct": round((cnt / max(1, total_deployments)) * 100.0, 1),
                    "winRatePct": round((st["wins"] / max(1, cnt)) * 100.0, 1),
                    "avgGoalsFor": round(st["gf"] / max(1, cnt), 2),
                }
            )
        return rows

    league_summaries = []
    for lg in LEAGUES:
        lid = lg["id"]
        lg_clubs = [c for c in club_profiles if c["leagueId"] == lid]
        lg_ranking = summarize_formation_ranking(league_form_matches[lid], league_primary_form_counter[lid])
        league_summaries.append(
            {
                "leagueId": lid,
                "leagueName": lg["name"],
                "clubCount": len(lg_clubs),
                "matchesAnalyzed": sum(c["matchesAnalyzed"] for c in lg_clubs) // 2,
                "topFormation": lg_ranking[0]["formation"] if lg_ranking else "4-2-3-1",
                "backlineBreakdown": {
                    "fourBack": league_backline_counter[lid]["4后卫体系"],
                    "threeBack": league_backline_counter[lid]["3中卫体系"],
                    "fiveBack": league_backline_counter[lid]["5后卫体系"],
                },
                "avgUsedPlayersPerClub": round(
                    sum(c["squadSummary"]["totalUsedPlayers"] for c in lg_clubs) / max(1, len(lg_clubs)), 1
                ),
                "formationRanking": lg_ranking,
            }
        )

    global_ranking = summarize_formation_ranking(global_form_matches, primary_form_club_counter)
    generated_at = datetime.now(timezone.utc).isoformat()

    dataset = {
        "generatedAt": generated_at,
        "season": month_data.get("season", "2026-27"),
        "basedOnCardMonth": latest_month,
        "totalClubs": len(club_profiles),
        "totalMatchesAnalyzed": len(lineup_by_match_id),
        "totalTeamMatchSamples": analyzed_match_pairs,
        "totalUniqueUsedPlayers": total_unique_used_players,
        "globalSummary": {
            "topFormation": global_ranking[0]["formation"] if global_ranking else "4-2-3-1",
            "backlineBreakdown": {
                "fourBack": global_backline_counter["4后卫体系"],
                "threeBack": global_backline_counter["3中卫体系"],
                "fiveBack": global_backline_counter["5后卫体系"],
            },
            "avgUsedPlayersPerClub": round(total_unique_used_players / max(1, len(club_profiles)), 1),
            "formationRanking": global_ranking,
        },
        "leagueSummaries": league_summaries,
        "clubs": club_profiles,
    }

    out_file = OUTPUT_DIR / "team_formations.json"
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(dataset, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Persist permanent, lossless archive of ALL completed matches' official starting lineups
    # so the complete 705+ match lineup history is stored permanently in public/data/historical_lineups.json
    archived_match_entries: list[dict[str, Any]] = []
    for m in post_matches:
        mid = m["id"]
        lu = lineup_by_match_id.get(mid)
        if not lu:
            continue
        deflated_sides = []
        for s in lu.get("sides") or []:
            deflated_sides.append(
                {
                    "homeAway": s.get("homeAway", ""),
                    "teamId": s.get("teamId", ""),
                    "teamName": s.get("teamName", ""),
                    "formation": s.get("formation"),
                    "players": [_deflate_compact_player(p) for p in (s.get("players") or [])],
                }
            )
        archived_match_entries.append(
            {
                "matchId": mid,
                "leagueId": m["leagueId"],
                "leagueName": m["leagueName"],
                "dateBj": m.get("dateBj", ""),
                "roundLabel": m.get("roundLabel", ""),
                "homeClubId": m["homeClubId"],
                "homeNameZh": m.get("homeNameZh", ""),
                "awayClubId": m["awayClubId"],
                "awayNameZh": m.get("awayNameZh", ""),
                "scoreText": f"{m.get('homeScore')}-{m.get('awayScore')}",
                "sides": deflated_sides,
            }
        )

    historical_payload = {
        "generatedAt": generated_at,
        "season": month_data.get("season", "2026-27"),
        "totalMatches": len(archived_match_entries),
        "totalTeamMatchSamples": analyzed_match_pairs,
        "matches": archived_match_entries,
    }
    HISTORICAL_LINEUPS_FILE.write_text(
        json.dumps(historical_payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    hist_size_kb = HISTORICAL_LINEUPS_FILE.stat().st_size / 1024.0

    # Stamp teamFormationsGeneratedAt & historicalLineupsGeneratedAt into index.json
    try:
        idx_data["teamFormationsGeneratedAt"] = generated_at
        idx_data["historicalLineupsGeneratedAt"] = generated_at
        idx_file.write_text(json.dumps(idx_data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception as err:
        print(f"[TeamFormations] Warning updating index.json: {err}")

    size_kb = out_file.stat().st_size / 1024.0
    elapsed_ms = int((time.time() - t0) * 1000)
    print(
        f"[TeamFormations] Wrote {out_file} ({size_kb:.1f} KB) + {HISTORICAL_LINEUPS_FILE.name} ({hist_size_kb:.1f} KB) in {time.time() - t0:.1f}s | "
        f"Clubs: {len(club_profiles)}, Matches: {len(lineup_by_match_id)}/{len(post_matches)}, "
        f"Top formation: {dataset['globalSummary']['topFormation']}, "
        f"Used players: {total_unique_used_players}"
    )
    append_system_logs(
        output_dir=OUTPUT_DIR,
        new_entries=[
            make_log_entry(
                category="api_fetch",
                level="warn" if failed_count > 10 else "success",
                source="ESPN 完场官方首发阵型接口",
                action="TEAM_FORMATIONS_ROSTER_SYNC",
                title=f"五大联赛 {len(lineup_by_match_id)}/{len(post_matches)} 场完场赛事官方首发归档与常用阵型同步完成",
                summary=f"目标完场 {len(post_matches)} 场，成功归档 {len(lineup_by_match_id)} 场（接口新拉 {source_counter['network']} · 缓存/档案命中 {source_counter['cache'] + source_counter['archive']} · 缺失 {failed_count} 场），覆盖 {len(club_profiles)} 队 {total_unique_used_players} 名登场球员，主流阵型 {dataset['globalSummary']['topFormation']}",
                timestamp=generated_at,
                league_id="all",
                league_name="五大联赛",
                endpoint="https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/summary?event={matchId}",
                http_status=200,
                duration_ms=elapsed_ms,
                record_count=len(lineup_by_match_id),
                cache_hit=source_counter["network"] == 0,
                details={
                    "targetMatches": len(post_matches),
                    "loadedMatches": len(lineup_by_match_id),
                    "networkFetched": source_counter["network"],
                    "cacheHits": source_counter["cache"],
                    "archiveHits": source_counter["archive"],
                    "missingMatches": failed_count,
                    "archiveSizeKb": round(hist_size_kb, 1),
                    "clubs": len(club_profiles),
                    "topFormation": dataset["globalSummary"]["topFormation"],
                },
            )
        ],
        run_summary=make_pipeline_run(
            pipeline="team_formations",
            started_at=started_iso,
            finished_at=generated_at,
            duration_ms=elapsed_ms,
            status="partial" if failed_count > 10 else "success",
            summary=f"完成 {len(club_profiles)} 队共 {len(lineup_by_match_id)}/{len(post_matches)} 场真实首发归档与常用阵型统计（新增拉取 {source_counter['network']} 场）",
            counts={
                "clubs": len(club_profiles),
                "matchesAnalyzed": len(lineup_by_match_id),
                "networkFetched": source_counter["network"],
                "missingMatches": failed_count,
                "usedPlayers": total_unique_used_players,
            },
        ),
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate Top-5 League Team Formations & Playing Squad Dataset"
    )
    parser.add_argument("--refresh", action="store_true", help="Force re-fetch ESPN match summary rosters")
    parser.add_argument("--workers", type=int, default=16, help="Concurrent fetch workers (default: 16)")
    args = parser.parse_args()
    build_team_formations(refresh=args.refresh, max_workers=max(1, min(32, args.workers)))


if __name__ == "__main__":
    main()
