#!/usr/bin/env python3
"""
EURO FUT MASTER - Monthly Player & Coach Card Generation Pipeline
Fetches live European Top-5 League rosters, standings, and monthly match events from ESPN,
merges with EA Sports FC official baseline ratings & portraits, computes monthly dynamic
OVR/6-stat upgrades & downgrades (POTM / TOTW / Form deltas), and writes static JSON snapshots
for the web app.

Usage:
  python pipeline/generate_monthly_cards.py                     # Generate current month
  python pipeline/generate_monthly_cards.py --month 2026-11     # Generate specific month
  python pipeline/generate_monthly_cards.py --backfill          # Generate 2026-09 .. current month
  python pipeline/generate_monthly_cards.py --refresh           # Force refresh current month cache
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

# Ensure local imports work regardless of working directory
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from star_names_zh import STAR_NAMES_ZH  # noqa: E402
from transliterate_zh import transliterate_football_name  # noqa: E402
from weekly_intel import enrich_dataset_with_weekly_intel  # noqa: E402
from system_logger import (  # noqa: E402
    append_system_logs,
    make_log_entry,
    make_pipeline_run,
    now_utc_iso,
)

CACHE_DIR = SCRIPT_DIR / "cache"
OUTPUT_DIR = PROJECT_ROOT / "public" / "data"
MONTHS_DIR = OUTPUT_DIR / "months"
COACHES_FILE = SCRIPT_DIR / "coaches_registry.json"
PORTRAITS_FILE = SCRIPT_DIR / "portraits_registry.json"


def load_portraits_registry() -> dict[str, dict[str, str]]:
    if PORTRAITS_FILE.exists():
        try:
            data = json.loads(PORTRAITS_FILE.read_text(encoding="utf-8"))
            return {
                "coaches": dict(data.get("coaches") or {}),
                "players": dict(data.get("players") or {}),
            }
        except Exception:
            pass
    return {"coaches": {}, "players": {}}


def resolve_player_name_zh(full_name: str, short_name: str) -> str:
    nk = norm_text(full_name)
    sk = norm_text(short_name)
    found = STAR_NAMES_ZH.get(nk) or STAR_NAMES_ZH.get(sk)
    if found:
        return found
    return transliterate_football_name(full_name, short_name)


def format_coach_short_name(coach_en: str) -> str:
    special = {
        "Nuno Espírito Santo": "Nuno",
        "Filipe Luís": "Filipe Luís",
        "Luis Enrique": "L. Enrique",
        "Roberto De Zerbi": "De Zerbi",
        "Daniele De Rossi": "De Rossi",
        "Eusebio Di Francesco": "Di Francesco",
        "Quique Sánchez Flores": "Q. Flores",
        "José Alberto López": "J. Alberto",
        "Luis García Plaza": "L. García",
        "Luis Miguel Ramis": "L. Ramis",
        "Beñat San José": "San José",
        "Jens Berthel Askou": "J. Askou",
    }
    if coach_en in special:
        return special[coach_en]
    parts = [p for p in coach_en.strip().split() if p]
    if len(parts) <= 1:
        return coach_en
    if len(parts) >= 3 and parts[-2].lower() in ("de", "di", "van", "von", "da", "le", "san"):
        return f"{parts[-2]} {parts[-1]}"
    return f"{parts[0][0]}. {parts[-1]}"

LEAGUES = [
    {
        "id": "eng.1",
        "name": "英超",
        "nameEn": "Premier League",
        "country": "英格兰",
        "countryCode": "ENG",
        "eaLeagueNames": ["Premier League", "EFL Championship"],
    },
    {
        "id": "esp.1",
        "name": "西甲",
        "nameEn": "LaLiga",
        "country": "西班牙",
        "countryCode": "ESP",
        "eaLeagueNames": ["LALIGA EA SPORTS", "LALIGA HYPERMOTION"],
    },
    {
        "id": "ita.1",
        "name": "意甲",
        "nameEn": "Serie A",
        "country": "意大利",
        "countryCode": "ITA",
        "eaLeagueNames": ["Serie A Enilive", "Serie BKT"],
    },
    {
        "id": "ger.1",
        "name": "德甲",
        "nameEn": "Bundesliga",
        "country": "德国",
        "countryCode": "GER",
        "eaLeagueNames": ["Bundesliga", "Bundesliga 2"],
    },
    {
        "id": "fra.1",
        "name": "法甲",
        "nameEn": "Ligue 1",
        "country": "法国",
        "countryCode": "FRA",
        "eaLeagueNames": ["Ligue 1 McDonald's", "Ligue 2 BKT"],
    },
]

CURL_BIN = shutil.which("curl.exe") or shutil.which("curl")

POS_GROUP_MAP = {
    "ST": "FWD",
    "CF": "FWD",
    "LW": "FWD",
    "RW": "FWD",
    "LF": "FWD",
    "RF": "FWD",
    "CAM": "MID",
    "CM": "MID",
    "CDM": "MID",
    "LM": "MID",
    "RM": "MID",
    "CB": "DEF",
    "LB": "DEF",
    "RB": "DEF",
    "LWB": "DEF",
    "RWB": "DEF",
    "GK": "GK",
}

COUNTRY_ZH_FALLBACK = {
    "England": "英格兰",
    "Spain": "西班牙",
    "France": "法国",
    "Germany": "德国",
    "Italy": "意大利",
    "Brazil": "巴西",
    "Argentina": "阿根廷",
    "Portugal": "葡萄牙",
    "Netherlands": "荷兰",
    "Belgium": "比利时",
    "Croatia": "克罗地亚",
    "Uruguay": "乌拉圭",
    "Colombia": "哥伦比亚",
    "Denmark": "丹麦",
    "Sweden": "瑞典",
    "Norway": "挪威",
    "Switzerland": "瑞士",
    "Austria": "奥地利",
    "Poland": "波兰",
    "Serbia": "塞尔维亚",
    "Scotland": "苏格兰",
    "Wales": "威尔士",
    "Republic of Ireland": "爱尔兰",
    "Ireland": "爱尔兰",
    "Japan": "日本",
    "Korea Republic": "韩国",
    "South Korea": "韩国",
    "Morocco": "摩洛哥",
    "Senegal": "塞内加尔",
    "Nigeria": "尼日利亚",
    "Ghana": "加纳",
    "Ivory Coast": "科特迪瓦",
    "Cote d'Ivoire": "科特迪瓦",
    "Cameroon": "喀麦隆",
    "Algeria": "阿尔及利亚",
    "Egypt": "埃及",
    "United States": "美国",
    "USA": "美国",
    "Canada": "加拿大",
    "Mexico": "墨西哥",
    "Chile": "智利",
    "Ecuador": "厄瓜多尔",
    "Turkey": "土耳其",
    "Türkiye": "土耳其",
    "Ukraine": "乌克兰",
    "Czechia": "捷克",
    "Czech Republic": "捷克",
    "Slovakia": "斯洛伐克",
    "Slovenia": "斯洛文尼亚",
    "Hungary": "匈牙利",
    "Romania": "罗马尼亚",
    "Greece": "希腊",
}


def norm_text(text: str | None) -> str:
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    stripped = stripped.replace("ø", "o").replace("Ø", "o").replace("ß", "ss").replace("ł", "l").replace("Ł", "l")
    return re.sub(r"[^a-z0-9]+", " ", stripped.lower()).strip()


def stable_int(seed: str, mod: int) -> int:
    h = hashlib.md5(seed.encode("utf-8")).hexdigest()
    return int(h[:8], 16) % mod


def clamp(val: int | float, lo: int, hi: int) -> int:
    return max(lo, min(hi, int(round(val))))


DEFAULT_TIMEOUT = 20
DEFAULT_RETRIES = 4


def fetch_url_json(url: str, retries: int | None = None, timeout: int | None = None) -> Any:
    """Fetch JSON reliably using curl (avoids Windows Python 3.14 OpenSSL EOF glitches) with urllib fallback."""
    retries = DEFAULT_RETRIES if retries is None else retries
    timeout = DEFAULT_TIMEOUT if timeout is None else timeout
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            if CURL_BIN:
                proc = subprocess.run(
                    [
                        CURL_BIN,
                        "-sSL",
                        "--max-time",
                        str(timeout),
                        "-H",
                        "Accept: application/json",
                        "-H",
                        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36",
                        url,
                    ],
                    capture_output=True,
                    timeout=timeout + 5,
                )
                if proc.returncode == 0 and proc.stdout:
                    return json.loads(proc.stdout.decode("utf-8"))
                last_err = RuntimeError(f"curl exit {proc.returncode}: {proc.stderr.decode('utf-8', 'ignore')[:180]}")
            else:
                req = urllib.request.Request(
                    url,
                    headers={
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0",
                        "Accept": "application/json",
                    },
                )
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    return json.loads(resp.read().decode("utf-8"))
        except Exception as err:
            last_err = err
        time.sleep(0.7 * (attempt + 1))
    raise RuntimeError(f"Failed fetching {url}: {last_err}")


def fetch_cached(url: str, cache_subpath: str, refresh: bool = False) -> Any:
    cache_path = CACHE_DIR / cache_subpath
    if cache_path.exists() and not refresh:
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    data = fetch_url_json(url)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


def load_ea_fc_index(refresh: bool = False) -> dict[str, Any]:
    """Downloads & caches the compact EA Sports FC Men's Player Ratings database."""
    compact_cache = CACHE_DIR / "ea_fc_men_compact.json"
    if compact_cache.exists() and not refresh:
        print("[EA FC] Loading cached EA Sports FC baseline database...")
        return json.loads(compact_cache.read_text(encoding="utf-8"))

    print("[EA FC] Fetching EA Sports FC official men's ratings (drop-api.ea.com)...")
    first_page = fetch_url_json("https://drop-api.ea.com/rating/ea-sports-fc?locale=zh-hans&gender=0&limit=100&offset=0")
    total_items = int(first_page.get("totalItems", 16200))
    offsets = list(range(0, total_items, 100))

    raw_items: list[dict[str, Any]] = list(first_page.get("items", []))

    def pull_offset(off: int) -> list[dict[str, Any]]:
        page = fetch_cached(
            f"https://drop-api.ea.com/rating/ea-sports-fc?locale=zh-hans&gender=0&limit=100&offset={off}",
            f"ea_pages/offset_{off}.json",
            refresh=refresh,
        )
        return page.get("items", [])

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        futures = {pool.submit(pull_offset, off): off for off in offsets[1:]}
        done_count = 1
        for fut in concurrent.futures.as_completed(futures):
            done_count += 1
            try:
                raw_items.extend(fut.result())
            except Exception as err:
                print(f"  [WARN] EA page offset {futures[fut]} warning: {err}")
            if done_count % 40 == 0 or done_count == len(offsets):
                print(f"  [EA FC] Progress: {done_count}/{len(offsets)} pages ({len(raw_items)} players)")

    players: list[dict[str, Any]] = []
    seen_ids: set[int] = set()
    for it in raw_items:
        pid = it.get("id")
        if not pid or pid in seen_ids:
            continue
        seen_ids.add(pid)
        st = it.get("stats") or {}

        def sval(k: str, default: int = 60) -> int:
            node = st.get(k)
            if isinstance(node, dict) and node.get("value") is not None:
                return int(node["value"])
            return default

        pos_obj = it.get("position") or {}
        pos_short = pos_obj.get("shortLabel") or "CM"
        is_gk = pos_short == "GK"

        if is_gk:
            spd = clamp((sval("acceleration", 45) + sval("sprintSpeed", 45)) / 2, 25, 95)
            six = [
                sval("gkDiving", 70),
                sval("gkHandling", 70),
                sval("gkKicking", 68),
                sval("gkReflexes", 72),
                spd,
                sval("gkPositioning", 70),
            ]
        else:
            six = [
                sval("pac", 68),
                sval("sho", 62),
                sval("pas", 65),
                sval("dri", 67),
                sval("def", 58),
                sval("phy", 66),
            ]

        bdate = it.get("birthdate") or ""
        byear = 0
        m = re.search(r"(19\d\d|20\d\d)", bdate)
        if m:
            byear = int(m.group(1))

        first = (it.get("firstName") or "").strip()
        last = (it.get("lastName") or "").strip()
        common = (it.get("commonName") or "").strip()
        full_name = common if common and not first else f"{first} {last}".strip()

        abilities = [
            ab.get("label")
            for ab in (it.get("playerAbilities") or [])
            if ab.get("label")
        ][:3]

        nat = it.get("nationality") or {}
        team = it.get("team") or {}

        players.append(
            {
                "eaId": pid,
                "fullName": full_name,
                "commonName": common,
                "firstName": first,
                "lastName": last,
                "birthYear": byear,
                "ovr": int(it.get("overallRating") or 68),
                "pos": pos_short,
                "isGK": is_gk,
                "six": six,
                "skillMoves": int(it.get("skillMoves") or 2),
                "weakFoot": int(it.get("weakFootAbility") or 3),
                "preferredFoot": "Left" if it.get("preferredFoot") == 2 else "Right",
                "avatarUrl": it.get("avatarUrl") or "",
                "natZh": nat.get("label") or "",
                "flagUrl": nat.get("imageUrl") or "",
                "teamZh": team.get("label") or "",
                "teamLogo": team.get("imageUrl") or "",
                "leagueName": it.get("leagueName") or "",
                "playStyles": abilities,
            }
        )

    result = {"count": len(players), "players": players}
    compact_cache.parent.mkdir(parents=True, exist_ok=True)
    compact_cache.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    print(f"[EA FC] Indexed {len(players)} men's players into local cache.")
    return result


class PlayerMatcher:
    def __init__(self, ea_players: list[dict[str, Any]]) -> None:
        self.by_norm_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self.by_last_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self.by_team_zh: dict[str, list[dict[str, Any]]] = defaultdict(list)

        for p in ea_players:
            keys = {
                norm_text(p["fullName"]),
                norm_text(f"{p['firstName']} {p['lastName']}"),
                norm_text(p["commonName"]),
            }
            for k in keys:
                if k:
                    self.by_norm_name[k].append(p)
            ln = norm_text(p["lastName"])
            if ln:
                self.by_last_name[ln].append(p)
            if p["teamZh"]:
                self.by_team_zh[p["teamZh"]].append(p)

    def match(
        self,
        full_name: str,
        short_name: str,
        last_name: str,
        birth_year: int,
        club_zh: str,
        espn_pos_abbr: str,
    ) -> dict[str, Any] | None:
        nk = norm_text(full_name)
        sk = norm_text(short_name)
        # Strip leading single-letter initial like "m salah" -> "salah"
        sk_clean = re.sub(r"^[a-z]\s+", "", sk).strip()

        candidates = list(self.by_norm_name.get(nk, []))
        if not candidates and sk:
            for cand in self.by_norm_name.get(sk, []) + self.by_norm_name.get(sk_clean, []):
                if (club_zh and cand["teamZh"] and (club_zh in cand["teamZh"] or cand["teamZh"] in club_zh)) or (
                    birth_year and cand["birthYear"] and abs(cand["birthYear"] - birth_year) <= 1
                ):
                    if cand not in candidates:
                        candidates.append(cand)

        if not candidates and last_name:
            ln = norm_text(last_name)
            first_tok = nk.split(" ")[0] if nk else ""
            for cand in self.by_last_name.get(ln, []):
                if birth_year and cand["birthYear"] and abs(cand["birthYear"] - birth_year) <= 1:
                    cf = norm_text(cand["firstName"])
                    if not first_tok or not cf or cf.startswith(first_tok[:2]) or first_tok.startswith(cf[:2]):
                        candidates.append(cand)

        # Club-scoped token + birth year match for multi-surname Spanish/Portuguese/Brazilian names
        if not candidates and club_zh and club_zh in self.by_team_zh:
            tokens = {t for t in nk.split() if len(t) >= 4}
            for cand in self.by_team_zh[club_zh]:
                cand_tokens = {
                    t
                    for t in (
                        norm_text(cand["fullName"]).split()
                        + norm_text(cand["commonName"]).split()
                    )
                    if len(t) >= 4
                }
                if tokens & cand_tokens and (
                    not birth_year or not cand["birthYear"] or abs(cand["birthYear"] - birth_year) <= 1
                ):
                    candidates.append(cand)

        if not candidates:
            return None

        def score(c: dict[str, Any]) -> tuple[int, int, int]:
            club_match = 1 if (club_zh and c["teamZh"] and (club_zh in c["teamZh"] or c["teamZh"] in club_zh)) else 0
            year_match = 2 if (birth_year and c["birthYear"] == birth_year) else (1 if (birth_year and abs(c["birthYear"] - birth_year) <= 1) else 0)
            gk_match = 1 if ((espn_pos_abbr == "G") == c["isGK"]) else 0
            return (club_match * 3 + year_match * 2 + gk_match, c["ovr"], -c["eaId"])

        candidates.sort(key=score, reverse=True)
        return candidates[0]


def infer_fallback_position(espn_pos_abbr: str, seed_id: str) -> str:
    abbr = (espn_pos_abbr or "").upper()
    if abbr in ("G", "GK"):
        return "GK"
    h = stable_int(seed_id, 100)
    if abbr in ("D", "DF", "CD", "CB", "LB", "RB"):
        return "CB" if h < 52 else ("RB" if h < 76 else "LB")
    if abbr in ("F", "FW", "ST", "CF"):
        return "ST" if h < 48 else ("RW" if h < 74 else "LW")
    # Midfielder
    return "CM" if h < 44 else ("CDM" if h < 72 else ("CAM" if h < 90 else "RM"))


def synthesize_ea_baseline(pos: str, age: int, club_tier_ovr: int, seed_id: str) -> tuple[int, list[int]]:
    """Generates realistic EA FC baseline attributes for young academy/promoted players missing from EA DB."""
    age_adj = -4 if age <= 19 else (-2 if age <= 21 else (0 if age <= 30 else -1))
    jitter = (stable_int(seed_id + ":ovr", 7)) - 3
    base_ovr = clamp(club_tier_ovr - 7 + age_adj + jitter, 60, 76)

    j = lambda tag, span=8: stable_int(f"{seed_id}:{tag}", span) - span // 2
    if pos == "GK":
        six = [
            clamp(base_ovr + 1 + j("d"), 55, 82),
            clamp(base_ovr - 1 + j("h"), 54, 80),
            clamp(base_ovr - 2 + j("k"), 52, 79),
            clamp(base_ovr + 2 + j("r"), 56, 84),
            clamp(44 + j("s", 10), 32, 60),
            clamp(base_ovr + j("p"), 55, 81),
        ]
    elif pos in ("ST", "CF"):
        six = [
            clamp(base_ovr + 5 + j("1"), 62, 88),
            clamp(base_ovr + 2 + j("2"), 58, 84),
            clamp(base_ovr - 6 + j("3"), 48, 76),
            clamp(base_ovr + 1 + j("4"), 58, 83),
            clamp(34 + j("5", 12), 24, 52),
            clamp(base_ovr + 1 + j("6"), 56, 83),
        ]
    elif pos in ("LW", "RW", "LM", "RM"):
        six = [
            clamp(base_ovr + 9 + j("1"), 68, 91),
            clamp(base_ovr - 1 + j("2"), 54, 80),
            clamp(base_ovr - 1 + j("3"), 55, 80),
            clamp(base_ovr + 4 + j("4"), 62, 86),
            clamp(40 + j("5", 12), 28, 58),
            clamp(base_ovr - 5 + j("6"), 48, 75),
        ]
    elif pos in ("CAM", "CM"):
        six = [
            clamp(base_ovr + 1 + j("1"), 58, 83),
            clamp(base_ovr - 3 + j("2"), 52, 79),
            clamp(base_ovr + 3 + j("3"), 60, 84),
            clamp(base_ovr + 3 + j("4"), 60, 85),
            clamp(base_ovr - 6 + j("5"), 48, 75),
            clamp(base_ovr - 2 + j("6"), 54, 79),
        ]
    elif pos == "CDM":
        six = [
            clamp(base_ovr - 2 + j("1"), 54, 79),
            clamp(base_ovr - 9 + j("2"), 45, 72),
            clamp(base_ovr + 1 + j("3"), 57, 82),
            clamp(base_ovr - 1 + j("4"), 55, 80),
            clamp(base_ovr + 2 + j("5"), 58, 83),
            clamp(base_ovr + 4 + j("6"), 60, 85),
        ]
    elif pos in ("LB", "RB", "LWB", "RWB"):
        six = [
            clamp(base_ovr + 6 + j("1"), 64, 88),
            clamp(base_ovr - 14 + j("2"), 40, 68),
            clamp(base_ovr - 2 + j("3"), 54, 78),
            clamp(base_ovr + j("4"), 56, 80),
            clamp(base_ovr - 1 + j("5"), 56, 80),
            clamp(base_ovr + j("6"), 56, 81),
        ]
    else:  # CB
        six = [
            clamp(base_ovr - 4 + j("1"), 50, 78),
            clamp(38 + j("2", 12), 28, 56),
            clamp(base_ovr - 9 + j("3"), 46, 72),
            clamp(base_ovr - 8 + j("4"), 46, 72),
            clamp(base_ovr + 2 + j("5"), 58, 84),
            clamp(base_ovr + 4 + j("6"), 60, 86),
        ]
    return base_ovr, six


def classify_player_rarity(ovr: int, is_potm: bool, is_totw: bool) -> str:
    if is_potm:
        return "potm"
    if is_totw:
        return "totw"
    if ovr >= 82:
        return "gold_rare"
    if ovr >= 75:
        return "gold_common"
    if ovr >= 65:
        return "silver_rare"
    return "bronze_rare"


def classify_coach_rarity(ovr: int, is_potm: bool, is_totw: bool) -> str:
    if is_potm:
        return "potm"
    if is_totw:
        return "totw"
    if ovr >= 84:
        return "coach_elite"
    return "coach_pro"


def fetch_league_clubs_and_rosters(
    coaches_reg: dict[str, Any],
    refresh: bool = False,
    refresh_standings_only: bool = False,
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, dict[str, Any]]]:
    """Fetches all 96 clubs, current standings, and full squad rosters across the 5 leagues."""
    league_clubs: dict[str, list[dict[str, Any]]] = {}
    rosters_by_club: dict[str, dict[str, Any]] = {}

    for lg in LEAGUES:
        lid = lg["id"]
        print(f"[ESPN] Fetching teams & standings for {lg['name']} ({lid})...")
        teams_resp = fetch_cached(
            f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/teams",
            f"espn/{lid}_teams.json",
            refresh=refresh,
        )
        standings_map: dict[str, dict[str, int]] = {}
        try:
            st_resp = fetch_cached(
                f"https://site.api.espn.com/apis/v2/sports/soccer/{lid}/standings",
                f"espn/{lid}_standings.json",
                refresh=refresh or refresh_standings_only,
            )
            entries = (st_resp.get("children") or [{}])[0].get("standings", {}).get("entries", [])
            for idx, ent in enumerate(entries, start=1):
                tid = str(ent.get("team", {}).get("id", ""))
                sdict = {s["name"]: int(round(float(s.get("value", 0)))) for s in ent.get("stats", []) if "name" in s}
                standings_map[tid] = {
                    "rank": int(sdict.get("rank") or idx),
                    "points": sdict.get("points", 0),
                    "played": sdict.get("gamesPlayed", 0),
                    "wins": sdict.get("wins", 0),
                    "draws": sdict.get("ties", 0),
                    "losses": sdict.get("losses", 0),
                    "gf": sdict.get("pointsFor", 0),
                    "ga": sdict.get("pointsAgainst", 0),
                }
        except Exception as err:
            print(f"  [WARN] Standings fallback for {lid}: {err}")

        raw_teams = (
            teams_resp.get("sports", [{}])[0]
            .get("leagues", [{}])[0]
            .get("teams", [])
        )
        clubs_list: list[dict[str, Any]] = []
        for idx, wrapper in enumerate(raw_teams, start=1):
            t = wrapper.get("team", {})
            tid = str(t.get("id"))
            dname = t.get("displayName") or t.get("name") or f"Club {tid}"
            reg_info = coaches_reg.get(dname, {})
            logos = t.get("logos") or []
            logo_url = logos[0]["href"] if logos else ""
            raw_color = (t.get("color") or "1e293b").lstrip("#")
            st = standings_map.get(
                tid,
                {"rank": idx, "points": 0, "played": 0, "wins": 0, "draws": 0, "losses": 0, "gf": 0, "ga": 0},
            )
            clubs_list.append(
                {
                    "id": f"{lid}_{tid}",
                    "espnId": tid,
                    "name": dname,
                    "nameZh": reg_info.get("clubNameZh") or dname,
                    "abbreviation": t.get("abbreviation") or dname[:3].upper(),
                    "leagueId": lid,
                    "leagueName": lg["name"],
                    "logo": logo_url,
                    "primaryColor": f"#{raw_color}",
                    "standing": st,
                }
            )
        clubs_list.sort(key=lambda c: c["standing"]["rank"])
        league_clubs[lid] = clubs_list

    all_clubs = [c for clist in league_clubs.values() for c in clist]
    print(f"[ESPN] Fetching squad rosters for all {len(all_clubs)} European clubs...")

    def pull_roster(club: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        lid = club["leagueId"]
        tid = club["espnId"]
        subpath = f"espn/rosters/{lid}_{tid}.json"
        cfile = CACHE_DIR / subpath
        roster_stale = (not cfile.exists()) or ((time.time() - cfile.stat().st_mtime) > 7 * 86400)
        data = fetch_cached(
            f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/teams/{tid}?enable=roster",
            subpath,
            refresh=refresh or (refresh_standings_only and roster_stale),
        )
        return club["id"], data

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        futs = [pool.submit(pull_roster, c) for c in all_clubs]
        for f in concurrent.futures.as_completed(futs):
            cid, rdata = f.result()
            rosters_by_club[cid] = rdata

    return league_clubs, rosters_by_club


def fetch_monthly_matches(month: str, is_latest_month: bool, refresh: bool = False) -> dict[str, Any]:
    """
    Fetches all completed league matches in `month` (YYYY-MM) across the 5 leagues
    and aggregates real club W-D-L-GF-GA-CS and player goals/assists/cards.
    """
    yyyymm = month.replace("-", "")
    club_month: dict[str, dict[str, int]] = defaultdict(
        lambda: {"played": 0, "wins": 0, "draws": 0, "losses": 0, "gf": 0, "ga": 0, "points": 0, "cs": 0}
    )
    player_events: dict[str, dict[str, int]] = defaultdict(
        lambda: {"goals": 0, "assists": 0, "yellow": 0, "red": 0, "eventMatches": 0}
    )
    player_name_events: dict[str, dict[str, int]] = defaultdict(
        lambda: {"goals": 0, "assists": 0, "yellow": 0, "red": 0}
    )

    total_matches = 0
    for lg in LEAGUES:
        lid = lg["id"]
        url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/scoreboard?dates={yyyymm}"
        sb = fetch_cached(url, f"espn/scoreboards/{lid}_{yyyymm}.json", refresh=refresh)
        for ev in sb.get("events", []):
            ev_month = (ev.get("date") or "")[:7]
            if ev_month and ev_month != month:
                continue
            comp = (ev.get("competitions") or [{}])[0]
            completed = comp.get("status", {}).get("type", {}).get("completed", False)
            if not completed:
                continue
            competitors = comp.get("competitors") or []
            if len(competitors) != 2:
                continue
            total_matches += 1

            c0, c1 = competitors[0], competitors[1]
            t0_id = f"{lid}_{c0.get('team', {}).get('id')}"
            t1_id = f"{lid}_{c1.get('team', {}).get('id')}"
            try:
                s0 = int(float(c0.get("score", 0)))
                s1 = int(float(c1.get("score", 0)))
            except Exception:
                s0, s1 = 0, 0

            for cid, my_s, op_s in [(t0_id, s0, s1), (t1_id, s1, s0)]:
                cm = club_month[cid]
                cm["played"] += 1
                cm["gf"] += my_s
                cm["ga"] += op_s
                if op_s == 0:
                    cm["cs"] += 1
                if my_s > op_s:
                    cm["wins"] += 1
                    cm["points"] += 3
                elif my_s == op_s:
                    cm["draws"] += 1
                    cm["points"] += 1
                else:
                    cm["losses"] += 1

            seen_in_match: set[str] = set()
            for det in comp.get("details") or []:
                athletes = det.get("athletesInvolved") or []
                if not athletes:
                    continue
                a0 = athletes[0]
                aid = str(a0.get("id") or "")
                aname = norm_text(a0.get("fullName") or a0.get("displayName") or "")
                is_goal = bool(det.get("scoringPlay")) and not bool(det.get("ownGoal")) and not bool(det.get("shootout"))
                is_yc = bool(det.get("yellowCard"))
                is_rc = bool(det.get("redCard"))

                if aid:
                    seen_in_match.add(aid)
                    if is_goal:
                        player_events[aid]["goals"] += 1
                    if is_yc:
                        player_events[aid]["yellow"] += 1
                    if is_rc:
                        player_events[aid]["red"] += 1
                if aname:
                    if is_goal:
                        player_name_events[aname]["goals"] += 1
                    if is_yc:
                        player_name_events[aname]["yellow"] += 1
                    if is_rc:
                        player_name_events[aname]["red"] += 1

                if is_goal and len(athletes) >= 2:
                    a1 = athletes[1]
                    aid1 = str(a1.get("id") or "")
                    aname1 = norm_text(a1.get("fullName") or a1.get("displayName") or "")
                    if aid1:
                        seen_in_match.add(aid1)
                        player_events[aid1]["assists"] += 1
                    if aname1:
                        player_name_events[aname1]["assists"] += 1

            for aid in seen_in_match:
                player_events[aid]["eventMatches"] += 1

    print(f"  [Matches {month}] Parsed {total_matches} completed European Top-5 League matches.")
    return {
        "totalMatches": total_matches,
        "clubMonth": club_month,
        "playerEvents": player_events,
        "playerNameEvents": player_name_events,
    }


def build_scout_report_player(
    name_zh: str,
    pos_group: str,
    stats: dict[str, Any],
    club_rec: dict[str, int],
    ovr_delta: int,
    rarity: str,
    month: str,
) -> str:
    apps = stats["appearances"]
    g = stats["goals"]
    a = stats["assists"]
    cs = stats["cleanSheets"]
    saves = stats["saves"]
    rating = stats["matchRating"]

    prefix = f"【{month} 月度最佳】" if rarity == "potm" else ("【月度黑卡 IF】" if rarity == "totw" else "")
    if apps == 0:
        return f"{name_zh}本月处于轮换待命状态，维持基础竞技水准。"

    if pos_group == "GK":
        trend = "门线反应与选位获动态上调。" if ovr_delta > 0 else ("受防线失球拖累评分微调。" if ovr_delta < 0 else "发挥稳健维持底盘评级。")
        return f"{prefix}本月代表球队镇守球门 {apps} 场，完成 {cs} 次零封与 {saves} 次关键扑救（场均 {rating:.1f} 分），{trend}"

    if pos_group == "DEF":
        contrib = f"并带刀贡献 {g} 球 {a} 助，" if (g + a) > 0 else ""
        trend = "防守对抗与意识属性获得加成。" if ovr_delta > 0 else ("防线承压导致能力值小幅回落。" if ovr_delta < 0 else "防线表现中规中矩。")
        return f"{prefix}本月出战 {apps} 场联赛，{contrib}协助防线拿到 {cs} 场零封（场均 {rating:.1f} 分），{trend}"

    if g + a >= 3:
        return f"{prefix}本月进攻端火力全开！{apps} 场斩获 {g} 球 {a} 助攻（场均 {rating:.1f} 分），终结与创造力属性显著提升。"
    if g + a >= 1:
        trend = "状态上扬获得能力值加成。" if ovr_delta > 0 else "整体维持稳定输出。"
        return f"{prefix}本月出战 {apps} 场贡献 {g} 球 {a} 助（场均 {rating:.1f} 分），{trend}"

    if ovr_delta < 0:
        return f"本月出战 {apps} 场暂未收获进球助攻，球队单月 {club_rec['wins']}胜{club_rec['draws']}平{club_rec['losses']}负，动态能力值下调 {abs(ovr_delta)} 点。"
    return f"{prefix}本月出战 {apps} 场完成战术串联任务（场均 {rating:.1f} 分），保持健康竞技状态。"


def build_scout_report_coach(
    coach_zh: str,
    club_zh: str,
    rec: dict[str, int],
    formation: str,
    ovr_delta: int,
    rarity: str,
    month: str,
) -> str:
    p = rec["played"]
    w, d, l = rec["wins"], rec["draws"], rec["losses"]
    gf, ga = rec["goalsFor"], rec["goalsAgainst"]
    prefix = f"【{month} 最佳主帅】" if rarity == "potm" else ("【月度名帅黑卡】" if rarity == "totw" else "")
    if p == 0:
        return f"{coach_zh}率领{club_zh}处于休赛备战期，主打 {formation} 体系。"
    if ovr_delta >= 2:
        return f"{prefix}率领{club_zh}本月打出 {p}战 {w}胜{d}平{l}负（进{gf}球失{ga}球）的统治级战绩！{formation} 战术体系威力尽显。"
    if ovr_delta == 1:
        return f"{prefix}本月率队取得 {w}胜{d}平{l}负（净胜 {gf - ga} 球），{formation} 攻防组织稳中有升，执教评分上调。"
    if ovr_delta < 0:
        return f"本月{club_zh}战绩波动（{w}胜{d}平{l}负，失{ga}球），防线组织与临场应变评分暂下调 {abs(ovr_delta)} 点。"
    return f"本月率领{club_zh}交出 {w}胜{d}平{l}负（进{gf}球失{ga}球）答卷，{formation} 体系运转平稳。"


def is_transfer_window_roster_stale() -> bool:
    """During Summer (Aug 1 - Sep 5) and Winter (Jan 1 - Feb 5) windows, refresh rosters every 3 days."""
    now = datetime.now()
    in_summer = (now.month == 8) or (now.month == 9 and now.day <= 5)
    in_winter = (now.month == 1) or (now.month == 2 and now.day <= 5)
    if not (in_summer or in_winter):
        return False
    roster_dir = CACHE_DIR / "espn" / "rosters"
    sample = next(roster_dir.glob("*.json"), None) if roster_dir.exists() else None
    if not sample:
        return True
    return (time.time() - sample.stat().st_mtime) > (3 * 86400)


def is_ea_baseline_stale(max_age_days: int = 90) -> bool:
    """Quarterly TTL (90 days) for the 16,000+ EA Sports FC baseline ratings database."""
    compact = CACHE_DIR / "ea_fc_men_compact.json"
    if not compact.exists():
        return True
    return (time.time() - compact.stat().st_mtime) > (max_age_days * 86400)


def generate_months(
    months: list[str],
    refresh: bool = False,
    weekly_sync: bool = False,
    refresh_ea: bool = False,
) -> None:
    coaches_reg: dict[str, Any] = json.loads(COACHES_FILE.read_text(encoding="utf-8"))
    portraits_reg = load_portraits_registry()
    ea_db = load_ea_fc_index(refresh=refresh_ea or is_ea_baseline_stale(90))
    matcher = PlayerMatcher(ea_db["players"])
    transfer_roster_refresh = is_transfer_window_roster_stale()
    league_clubs, rosters_by_club = fetch_league_clubs_and_rosters(
        coaches_reg,
        refresh=refresh or transfer_roster_refresh,
        refresh_standings_only=weekly_sync and not (refresh or transfer_roster_refresh),
    )

    # Track cumulative dynamic OVR & attribute offsets across sequential months
    prev_ovr_map: dict[str, int] = {}
    prev_attr_offset_map: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0, 0, 0, 0])
    history_tracker: dict[str, list[dict[str, Any]]] = defaultdict(list)

    # Preload any earlier months already on disk before months[0]
    MONTHS_DIR.mkdir(parents=True, exist_ok=True)
    existing_files = sorted(MONTHS_DIR.glob("*.json"))
    for ef in existing_files:
        m_name = ef.stem
        if m_name < months[0]:
            try:
                old_ds = json.loads(ef.read_text(encoding="utf-8"))
                for c in old_ds.get("cards", []):
                    cid = c["id"]
                    prev_ovr_map[cid] = c["ovr"]
                    history_tracker[cid] = list(c.get("history") or [])
            except Exception:
                pass

    monthly_datasets: dict[str, dict[str, Any]] = {}

    for m_idx, month in enumerate(months):
        is_latest = m_idx == len(months) - 1
        print(f"\n=== Generating FIFA Cards Snapshot for {month} ===")
        match_data = fetch_monthly_matches(
            month,
            is_latest_month=is_latest,
            refresh=refresh or (weekly_sync and is_latest),
        )
        club_month_map = match_data["clubMonth"]
        p_events = match_data["playerEvents"]
        p_name_events = match_data["playerNameEvents"]

        raw_cards_by_league: dict[str, list[dict[str, Any]]] = defaultdict(list)
        raw_coaches_by_league: dict[str, list[dict[str, Any]]] = defaultdict(list)
        club_summaries: list[dict[str, Any]] = []

        for lg in LEAGUES:
            lid = lg["id"]
            seen_league_card_ids: set[str] = set()
            for club in league_clubs[lid]:
                cid = club["id"]
                c_name = club["name"]
                c_zh = club["nameZh"]
                reg = coaches_reg.get(c_name, {})
                standing = club["standing"]

                # Monthly team match stats (if month has 0 matches e.g. early Dec before weekend, blend season PPG)
                cm = dict(club_month_map.get(cid) or {"played": 0, "wins": 0, "draws": 0, "losses": 0, "gf": 0, "ga": 0, "points": 0, "cs": 0})
                if cm["played"] == 0 and standing["played"] > 0:
                    # Early days of a new month: derive recent form window (last ~3 games proportional)
                    est_p = min(3, standing["played"])
                    win_ratio = standing["wins"] / max(1, standing["played"])
                    draw_ratio = standing["draws"] / max(1, standing["played"])
                    w = clamp(est_p * win_ratio, 0, est_p)
                    d = clamp((est_p - w) * draw_ratio, 0, est_p - w)
                    l = est_p - w - d
                    gf = max(w, int(round(standing["gf"] / max(1, standing["played"]) * est_p)))
                    ga = max(l, int(round(standing["ga"] / max(1, standing["played"]) * est_p)))
                    cm = {
                        "played": est_p,
                        "wins": w,
                        "draws": d,
                        "losses": l,
                        "gf": gf,
                        "ga": ga,
                        "points": w * 3 + d,
                        "cs": 1 if ga <= 1 else 0,
                    }

                ppg = cm["points"] / max(1, cm["played"])

                # Build Squad Players
                rdata = rosters_by_club.get(cid) or {}
                athletes = rdata.get("team", {}).get("athletes") or []

                club_tier_ovr = 82 if standing["rank"] <= 4 else (78 if standing["rank"] <= 10 else 74)
                squad_prelim: list[dict[str, Any]] = []
                used_names: set[str] = set()

                for ath in athletes:
                    if not ath.get("active", True):
                        continue
                    aid = str(ath.get("id") or "")
                    full_name = (ath.get("fullName") or ath.get("displayName") or "").strip()
                    if not full_name:
                        continue
                    used_names.add(norm_text(full_name))
                    last_name = (ath.get("lastName") or "").strip()
                    short_name = (ath.get("shortName") or last_name or full_name).strip()
                    age = int(ath.get("age") or 24)
                    dob = ath.get("dateOfBirth") or ""
                    byear = int(dob[:4]) if len(dob) >= 4 and dob[:4].isdigit() else (2026 - age)
                    jersey = str(ath.get("jersey") or "")
                    pos_abbr = (ath.get("position") or {}).get("abbreviation") or "M"
                    citizenship = ath.get("citizenship") or "Europe"
                    nat_code = (ath.get("citizenshipCountry") or {}).get("abbreviation") or citizenship[:3].upper()
                    espn_flag = (ath.get("flag") or {}).get("href") or ""

                    ea_match = matcher.match(full_name, short_name, last_name, byear, c_zh, pos_abbr)
                    tm_player_avatar = (
                        portraits_reg["players"].get(norm_text(full_name))
                        or portraits_reg["players"].get(f"{cid}:{norm_text(full_name)}")
                        or ""
                    )
                    if ea_match:
                        pos = ea_match["pos"]
                        is_gk = ea_match["isGK"]
                        base_ovr = ea_match["ovr"]
                        base_six = list(ea_match["six"])
                        avatar_url = ea_match["avatarUrl"] or tm_player_avatar
                        flag_url = espn_flag or ea_match["flagUrl"]
                        nat_zh = ea_match["natZh"] or COUNTRY_ZH_FALLBACK.get(citizenship, citizenship)
                        play_styles = list(ea_match["playStyles"])
                        skill_moves = ea_match["skillMoves"]
                        weak_foot = ea_match["weakFoot"]
                        pref_foot = ea_match["preferredFoot"]
                    else:
                        pos = infer_fallback_position(pos_abbr, f"{cid}_{aid}_{full_name}")
                        is_gk = pos == "GK"
                        base_ovr, base_six = synthesize_ea_baseline(pos, age, club_tier_ovr, f"{cid}_{aid}_{full_name}")
                        avatar_url = tm_player_avatar
                        flag_url = espn_flag
                        nat_zh = COUNTRY_ZH_FALLBACK.get(citizenship, citizenship)
                        play_styles = []
                        skill_moves = 1 if is_gk else (3 if POS_GROUP_MAP.get(pos) in ("FWD", "MID") else 2)
                        weak_foot = 3
                        pref_foot = "Left" if stable_int(full_name, 5) == 0 else "Right"

                    name_zh = resolve_player_name_zh(full_name, short_name)
                    raw_card_id = f"p_{lid}_{aid or norm_text(full_name).replace(' ', '_')}"
                    if raw_card_id in seen_league_card_ids:
                        continue
                    seen_league_card_ids.add(raw_card_id)
                    squad_prelim.append(
                        {
                            "cardId": raw_card_id,
                            "espnAthleteId": aid,
                            "fullName": full_name,
                            "nameZh": name_zh,
                            "shortName": short_name,
                            "age": age,
                            "jersey": jersey,
                            "pos": pos,
                            "posGroup": POS_GROUP_MAP.get(pos, "MID"),
                            "isGK": is_gk,
                            "baseOvr": base_ovr,
                            "baseSix": base_six,
                            "avatarUrl": avatar_url,
                            "flagUrl": flag_url,
                            "natZh": nat_zh,
                            "natCode": nat_code,
                            "playStyles": play_styles,
                            "skillMoves": skill_moves,
                            "weakFoot": weak_foot,
                            "preferredFoot": pref_foot,
                        }
                    )

                # Supplement from EA FC club roster if ESPN returned fewer than 18 players
                if len(squad_prelim) < 18 and c_zh in matcher.by_team_zh:
                    for ep in matcher.by_team_zh[c_zh]:
                        nk = norm_text(ep["fullName"])
                        if nk in used_names:
                            continue
                        used_names.add(nk)
                        age = (2026 - ep["birthYear"]) if ep["birthYear"] else 24
                        ea_cid = f"p_{lid}_ea_{ep['eaId']}"
                        if ea_cid in seen_league_card_ids:
                            continue
                        seen_league_card_ids.add(ea_cid)
                        squad_prelim.append(
                            {
                                "cardId": ea_cid,
                                "espnAthleteId": "",
                                "fullName": ep["fullName"],
                                "nameZh": resolve_player_name_zh(
                                    ep["fullName"],
                                    ep["commonName"] or ep["lastName"] or ep["fullName"],
                                ),
                                "shortName": ep["commonName"] or ep["lastName"] or ep["fullName"],
                                "age": age,
                                "jersey": "",
                                "pos": ep["pos"],
                                "posGroup": POS_GROUP_MAP.get(ep["pos"], "MID"),
                                "isGK": ep["isGK"],
                                "baseOvr": ep["ovr"],
                                "baseSix": list(ep["six"]),
                                "avatarUrl": ep["avatarUrl"],
                                "flagUrl": ep["flagUrl"],
                                "natZh": ep["natZh"] or "欧洲",
                                "natCode": "EUR",
                                "playStyles": list(ep["playStyles"]),
                                "skillMoves": ep["skillMoves"],
                                "weakFoot": ep["weakFoot"],
                                "preferredFoot": ep["preferredFoot"],
                            }
                        )

                # Rank squad by baseOvr per position group to identify starters vs rotation
                squad_prelim.sort(key=lambda x: x["baseOvr"], reverse=True)
                gk_rank = [p["cardId"] for p in squad_prelim if p["isGK"]]
                outfield_rank = [p["cardId"] for p in squad_prelim if not p["isGK"]]
                starter_ids = set(gk_rank[:1] + outfield_rank[:10])
                rotation_ids = set(gk_rank[1:2] + outfield_rank[10:17])

                club_cards: list[dict[str, Any]] = []
                for p in squad_prelim:
                    ev = p_events.get(p["espnAthleteId"]) or p_name_events.get(norm_text(p["fullName"])) or {
                        "goals": 0,
                        "assists": 0,
                        "yellow": 0,
                        "red": 0,
                    }
                    goals = int(ev.get("goals", 0))
                    assists = int(ev.get("assists", 0))
                    yellow = int(ev.get("yellow", 0))
                    red = int(ev.get("red", 0))

                    t_played = cm["played"]
                    is_starter = p["cardId"] in starter_ids
                    is_rot = p["cardId"] in rotation_ids

                    if t_played == 0:
                        apps = 0
                        mins = 0
                    elif goals + assists + yellow + red > 0 or is_starter:
                        apps = max(1, t_played - (1 if (not is_starter and t_played >= 3) else 0))
                        mins = apps * (86 if is_starter else 62)
                    elif is_rot:
                        apps = max(1, t_played - 1 - stable_int(p["cardId"] + month, 2))
                        mins = apps * 34
                    else:
                        apps = 1 if (t_played >= 4 and stable_int(p["cardId"] + month, 3) == 0) else 0
                        mins = apps * 18

                    clean_sheets = cm["cs"] if (apps > 0 and p["posGroup"] in ("GK", "DEF") and is_starter) else (
                        min(apps, cm["cs"]) if (apps > 0 and p["posGroup"] == "DEF") else 0
                    )
                    saves = (apps * 3 + clean_sheets * 2 + stable_int(p["cardId"] + month, 4)) if (p["isGK"] and apps > 0) else 0

                    # Synthesize supplementary assists when team scored multiple goals & midfielder/winger started
                    if apps >= 2 and assists == 0 and cm["gf"] >= 5 and is_starter and p["posGroup"] in ("MID", "FWD"):
                        if stable_int(p["cardId"] + month + ":ast", 100) < 28:
                            assists = 1

                    # Form score (0 - 99)
                    pos_g = p["posGroup"]
                    goal_weight = 14 if pos_g == "DEF" else (11 if pos_g == "MID" else 9)
                    assist_weight = 8 if pos_g == "DEF" else 7
                    cs_weight = 8 if pos_g == "GK" else (6 if pos_g == "DEF" else 1.5)

                    raw_form = (
                        55.0
                        + (ppg - 1.35) * 9.5
                        + goals * goal_weight
                        + assists * assist_weight
                        + clean_sheets * cs_weight
                        + (2.5 if is_starter and apps >= 2 else 0.0)
                        - red * 12.0
                        - yellow * 1.2
                        + (stable_int(p["cardId"] + month + ":f", 7) - 3)
                    )
                    if apps == 0:
                        raw_form = 54.0
                    form_score = clamp(raw_form, 35, 99)
                    match_rating = round(min(9.8, max(5.6, 6.1 + (form_score - 50) * 0.062)), 1) if apps > 0 else 0.0

                    # Monthly OVR step delta (-2 to +2 before POTM bonus)
                    if apps == 0:
                        step_delta = 0
                    elif form_score >= 87:
                        step_delta = 2
                    elif form_score >= 76:
                        step_delta = 1
                    elif form_score <= 43:
                        step_delta = -2
                    elif form_score <= 49 and is_starter:
                        step_delta = -1
                    else:
                        step_delta = 0

                    prev_ovr = prev_ovr_map.get(p["cardId"], p["baseOvr"])
                    new_ovr = clamp(prev_ovr + step_delta, max(50, p["baseOvr"] - 3), min(97, p["baseOvr"] + 4))
                    actual_delta = new_ovr - prev_ovr

                    # Targeted 6-attribute delta distribution
                    prev_offsets = list(prev_attr_offset_map[p["cardId"]])
                    attr_step = [0, 0, 0, 0, 0, 0]
                    if actual_delta != 0:
                        if p["isGK"]:
                            attr_step = [actual_delta, actual_delta, 0, actual_delta, 0, actual_delta]
                        elif pos_g == "FWD":
                            attr_step = [
                                1 if actual_delta > 0 else 0,
                                actual_delta + (1 if goals >= 2 and actual_delta > 0 else 0),
                                actual_delta,
                                actual_delta,
                                0,
                                1 if actual_delta > 1 else (actual_delta if actual_delta < 0 else 0),
                            ]
                        elif pos_g == "MID":
                            attr_step = [
                                0,
                                actual_delta if goals > 0 else 0,
                                actual_delta + (1 if assists >= 1 and actual_delta > 0 else 0),
                                actual_delta,
                                actual_delta if p["pos"] == "CDM" else 0,
                                actual_delta,
                            ]
                        else:  # DEF
                            attr_step = [
                                1 if actual_delta > 1 else 0,
                                1 if goals > 0 else 0,
                                actual_delta if actual_delta > 0 else 0,
                                0,
                                actual_delta + (1 if clean_sheets >= 2 and actual_delta > 0 else 0),
                                actual_delta,
                            ]

                    new_offsets = [clamp(prev_offsets[i] + attr_step[i], -4, 6) for i in range(6)]
                    cur_six = [clamp(p["baseSix"][i] + new_offsets[i], 20, 99) for i in range(6)]

                    card_obj = {
                        "id": p["cardId"],
                        "role": "player",
                        "name": p["fullName"],
                        "nameZh": p["nameZh"],
                        "shortName": p["shortName"],
                        "leagueId": lid,
                        "leagueName": lg["name"],
                        "clubId": cid,
                        "clubName": c_name,
                        "clubNameZh": c_zh,
                        "clubLogo": club["logo"],
                        "clubColor": club["primaryColor"],
                        "nationality": p["natZh"],
                        "nationalityCode": p["natCode"],
                        "flagUrl": p["flagUrl"],
                        "avatarUrl": p["avatarUrl"],
                        "age": p["age"],
                        "jersey": p["jersey"],
                        "position": p["pos"],
                        "positionGroup": pos_g,
                        "isGK": p["isGK"],
                        "baseOvr": p["baseOvr"],
                        "ovr": new_ovr,
                        "ovrDelta": actual_delta,
                        "baseDelta": new_ovr - p["baseOvr"],
                        "rarity": "gold_common",  # finalized after league POTM/TOTW selection
                        "attributes": {f"s{i+1}": cur_six[i] for i in range(6)},
                        "attributeDeltas": {f"s{i+1}": attr_step[i] for i in range(6)},
                        "playStyles": p["playStyles"],
                        "weakFoot": p["weakFoot"],
                        "skillMoves": p["skillMoves"],
                        "preferredFoot": p["preferredFoot"],
                        "month": month,
                        "playerStats": {
                            "appearances": apps,
                            "minutes": mins,
                            "goals": goals,
                            "assists": assists,
                            "cleanSheets": clean_sheets,
                            "saves": saves,
                            "yellowCards": yellow,
                            "redCards": red,
                            "matchRating": match_rating,
                        },
                        "formScore": form_score,
                        "scoutReport": "",
                        "history": [],
                        "_newOffsets": new_offsets,
                        "_baseSix": p["baseSix"],
                    }
                    club_cards.append(card_obj)
                    raw_cards_by_league[lid].append(card_obj)

                # Build Head Coach Card for this Club
                coach_en = reg.get("coach") or f"{c_name} Manager"
                coach_zh = reg.get("coachZh") or coach_en
                coach_id = f"c_{cid}"
                c_base_ovr = int(reg.get("baseOvr") or clamp(club_tier_ovr + 1, 75, 86))
                c_base_six = list(reg.get("attrs") or [c_base_ovr] * 6)
                formation = reg.get("formation") or "4-2-3-1"
                tac_style = reg.get("tacticalStyle") or "均衡攻防体系"
                flag_code = reg.get("flagCode") or "eng"
                coach_flag = f"https://a.espncdn.com/i/teamlogos/countries/500/{flag_code}.png"

                avg_squad_ovr = round(
                    sum(x["ovr"] for x in sorted(club_cards, key=lambda k: k["ovr"], reverse=True)[:14])
                    / max(1, min(14, len(club_cards))),
                    1,
                )
                # Underdog overperformance bonus
                expectation_ppg = 2.05 if avg_squad_ovr >= 83 else (1.55 if avg_squad_ovr >= 78 else 1.1)
                gd_per_game = (cm["gf"] - cm["ga"]) / max(1, cm["played"])
                coach_form = clamp(
                    60.0 + (ppg - expectation_ppg) * 18.5 + gd_per_game * 7.5 + (4 if cm["losses"] == 0 and cm["played"] >= 2 else 0),
                    36,
                    99,
                )
                if cm["played"] == 0:
                    c_step = 0
                elif coach_form >= 88:
                    c_step = 2
                elif coach_form >= 76:
                    c_step = 1
                elif coach_form <= 42:
                    c_step = -2
                elif coach_form <= 50:
                    c_step = -1
                else:
                    c_step = 0

                c_prev_ovr = prev_ovr_map.get(coach_id, c_base_ovr)
                c_new_ovr = clamp(c_prev_ovr + c_step, max(70, c_base_ovr - 3), min(96, c_base_ovr + 4))
                c_delta = c_new_ovr - c_prev_ovr
                c_prev_off = list(prev_attr_offset_map[coach_id])
                c_attr_step = [
                    c_delta,
                    c_delta + (1 if cm["gf"] >= cm["played"] * 2 and c_delta >= 0 else 0),
                    c_delta + (1 if cm["cs"] >= 2 and c_delta >= 0 else 0),
                    c_delta,
                    c_delta,
                    1 if c_delta > 0 else 0,
                ]
                c_new_off = [clamp(c_prev_off[i] + c_attr_step[i], -4, 6) for i in range(6)]
                c_cur_six = [clamp(c_base_six[i] + c_new_off[i], 60, 99) for i in range(6)]

                coach_card = {
                    "id": coach_id,
                    "role": "coach",
                    "name": coach_en,
                    "nameZh": coach_zh,
                    "shortName": format_coach_short_name(coach_en),
                    "leagueId": lid,
                    "leagueName": lg["name"],
                    "clubId": cid,
                    "clubName": c_name,
                    "clubNameZh": c_zh,
                    "clubLogo": club["logo"],
                    "clubColor": club["primaryColor"],
                    "nationality": reg.get("nationality") or "欧洲",
                    "nationalityCode": reg.get("nationalityCode") or "EUR",
                    "flagUrl": coach_flag,
                    "avatarUrl": reg.get("avatarUrl") or portraits_reg["coaches"].get(coach_en) or portraits_reg["coaches"].get(norm_text(coach_en)) or "",
                    "age": int(reg.get("age") or 48),
                    "position": "MGR",
                    "positionGroup": "COACH",
                    "isGK": False,
                    "baseOvr": c_base_ovr,
                    "ovr": c_new_ovr,
                    "ovrDelta": c_delta,
                    "baseDelta": c_new_ovr - c_base_ovr,
                    "rarity": "coach_pro",
                    "attributes": {f"s{i+1}": c_cur_six[i] for i in range(6)},
                    "attributeDeltas": {f"s{i+1}": c_attr_step[i] for i in range(6)},
                    "playStyles": list(reg.get("playStyles") or ["战术部署"]),
                    "formation": formation,
                    "tacticalStyle": tac_style,
                    "month": month,
                    "coachRecord": {
                        "played": cm["played"],
                        "wins": cm["wins"],
                        "draws": cm["draws"],
                        "losses": cm["losses"],
                        "goalsFor": cm["gf"],
                        "goalsAgainst": cm["ga"],
                        "points": cm["points"],
                        "leagueRank": standing["rank"],
                    },
                    "formScore": coach_form,
                    "scoutReport": "",
                    "history": [],
                    "_newOffsets": c_new_off,
                    "_baseSix": c_base_six,
                }
                raw_coaches_by_league[lid].append(coach_card)

                # Club tactical unit ratings
                fwds = sorted([x["ovr"] for x in club_cards if x["positionGroup"] == "FWD"], reverse=True)[:3]
                mids = sorted([x["ovr"] for x in club_cards if x["positionGroup"] == "MID"], reverse=True)[:4]
                defs = sorted([x["ovr"] for x in club_cards if x["positionGroup"] in ("DEF", "GK")], reverse=True)[:5]
                top_player = max(club_cards, key=lambda x: x["ovr"]) if club_cards else None

                club_summaries.append(
                    {
                        "id": cid,
                        "name": c_name,
                        "nameZh": c_zh,
                        "abbreviation": club["abbreviation"],
                        "leagueId": lid,
                        "leagueName": lg["name"],
                        "logo": club["logo"],
                        "primaryColor": club["primaryColor"],
                        "rank": standing["rank"],
                        "points": standing["points"],
                        "played": standing["played"],
                        "wins": standing["wins"],
                        "draws": standing["draws"],
                        "losses": standing["losses"],
                        "goalsFor": standing["gf"],
                        "goalsAgainst": standing["ga"],
                        "avgSquadOvr": avg_squad_ovr,
                        "attRating": round(sum(fwds) / max(1, len(fwds))),
                        "midRating": round(sum(mids) / max(1, len(mids))),
                        "defRating": round(sum(defs) / max(1, len(defs))),
                        "coachId": coach_id,
                        "coachName": coach_zh,
                        "formation": formation,
                        "topPlayerId": top_player["id"] if top_player else "",
                        "playerCount": len(club_cards),
                    }
                )

        # Select POTM & TOTW per league and finalize rarities + scout reports
        league_summaries: list[dict[str, Any]] = []
        all_final_cards: list[dict[str, Any]] = []

        for lg in LEAGUES:
            lid = lg["id"]
            l_players = raw_cards_by_league[lid]
            l_coaches = raw_coaches_by_league[lid]

            # Rank players by monthly performance for POTM & TOTW (18 In-Form players per league)
            perf_sorted = sorted(
                l_players,
                key=lambda c: (
                    c["formScore"],
                    c["playerStats"]["goals"] * 2 + c["playerStats"]["assists"],
                    c["ovrDelta"],
                    c["ovr"],
                ),
                reverse=True,
            )
            potm_player_id = perf_sorted[0]["id"] if perf_sorted else ""
            totw_player_ids = {c["id"] for c in perf_sorted[1:19] if c["formScore"] >= 76}

            coach_sorted = sorted(
                l_coaches,
                key=lambda c: (
                    c["formScore"],
                    c["coachRecord"]["points"],
                    c["coachRecord"]["goalsFor"] - c["coachRecord"]["goalsAgainst"],
                    c["ovr"],
                ),
                reverse=True,
            )
            potm_coach_id = coach_sorted[0]["id"] if coach_sorted else ""
            totw_coach_ids = {c["id"] for c in coach_sorted[1:3] if c["formScore"] >= 78}

            for c in l_players:
                is_potm = c["id"] == potm_player_id
                is_totw = c["id"] in totw_player_ids
                if is_potm and c["ovrDelta"] < 2:
                    boost = 2 - c["ovrDelta"]
                    c["ovr"] = clamp(c["ovr"] + boost, 55, 98)
                    c["ovrDelta"] += boost
                    c["baseDelta"] = c["ovr"] - c["baseOvr"]
                c["rarity"] = classify_player_rarity(c["ovr"], is_potm, is_totw)
                cm = club_month_map.get(c["clubId"]) or {"wins": 0, "draws": 0, "losses": 0}
                c["scoutReport"] = build_scout_report_player(
                    c["nameZh"] or c["shortName"],
                    c["positionGroup"],
                    c["playerStats"],
                    cm,
                    c["ovrDelta"],
                    c["rarity"],
                    month,
                )

                prev_ovr_map[c["id"]] = c["ovr"]
                prev_attr_offset_map[c["id"]] = c.pop("_newOffsets")
                c.pop("_baseSix", None)

                history_tracker[c["id"]].append(
                    {
                        "month": month,
                        "ovr": c["ovr"],
                        "delta": c["ovrDelta"],
                        "rarity": c["rarity"],
                        "formScore": c["formScore"],
                    }
                )
                c["history"] = list(history_tracker[c["id"]])
                all_final_cards.append(c)

            for cc in l_coaches:
                is_potm = cc["id"] == potm_coach_id
                is_totw = cc["id"] in totw_coach_ids
                if is_potm and cc["ovrDelta"] < 2:
                    boost = 2 - cc["ovrDelta"]
                    cc["ovr"] = clamp(cc["ovr"] + boost, 72, 97)
                    cc["ovrDelta"] += boost
                    cc["baseDelta"] = cc["ovr"] - cc["baseOvr"]
                cc["rarity"] = classify_coach_rarity(cc["ovr"], is_potm, is_totw)
                cc["scoutReport"] = build_scout_report_coach(
                    cc["nameZh"] or cc["name"],
                    cc["clubNameZh"],
                    cc["coachRecord"],
                    cc["formation"],
                    cc["ovrDelta"],
                    cc["rarity"],
                    month,
                )

                prev_ovr_map[cc["id"]] = cc["ovr"]
                prev_attr_offset_map[cc["id"]] = cc.pop("_newOffsets")
                cc.pop("_baseSix", None)

                history_tracker[cc["id"]].append(
                    {
                        "month": month,
                        "ovr": cc["ovr"],
                        "delta": cc["ovrDelta"],
                        "rarity": cc["rarity"],
                        "formScore": cc["formScore"],
                    }
                )
                cc["history"] = list(history_tracker[cc["id"]])
                all_final_cards.append(cc)

            league_summaries.append(
                {
                    "id": lid,
                    "name": lg["name"],
                    "nameEn": lg["nameEn"],
                    "country": lg["country"],
                    "countryCode": lg["countryCode"],
                    "clubCount": len(league_clubs[lid]),
                    "playerCount": len(l_players),
                    "potmPlayerId": potm_player_id,
                    "potmCoachId": potm_coach_id,
                }
            )

        weekly_meta: dict[str, Any] | None = None
        if is_latest:
            def _fetch_sb_for_disc(lid: str, yyyymm: str, do_ref: bool) -> Any:
                return fetch_cached(
                    f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/scoreboard?dates={yyyymm}",
                    f"espn/scoreboards/{lid}_{yyyymm}.json",
                    refresh=do_ref,
                )

            weekly_meta = enrich_dataset_with_weekly_intel(
                cards=all_final_cards,
                club_summaries=club_summaries,
                league_clubs=league_clubs,
                coaches_reg=coaches_reg,
                target_month=month,
                leagues=LEAGUES,
                cache_dir=CACHE_DIR,
                fetch_scoreboard_fn=_fetch_sb_for_disc,
                refresh=refresh or weekly_sync,
            )

        all_final_cards.sort(key=lambda x: (x["ovr"], x["formScore"]), reverse=True)

        ds = {
            "month": month,
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "season": "2026-27",
            "dataSourceNote": "EA Sports FC Official Ratings Base + ESPN Match Events + Weekly Injury/Discipline/Locker-Room Intel",
            "weeklyIntel": weekly_meta,
            "totalClubs": len(club_summaries),
            "totalPlayers": sum(1 for x in all_final_cards if x["role"] == "player"),
            "totalCoaches": sum(1 for x in all_final_cards if x["role"] == "coach"),
            "leagues": league_summaries,
            "clubs": club_summaries,
            "cards": all_final_cards,
        }
        monthly_datasets[month] = ds

        out_file = MONTHS_DIR / f"{month}.json"
        out_file.write_text(json.dumps(ds, ensure_ascii=False), encoding="utf-8")
        print(
            f"  [SAVED] {out_file} -> {ds['totalClubs']} clubs, {ds['totalPlayers']} players, {ds['totalCoaches']} coaches."
        )

    # Backfill complete multi-month history into earlier generated datasets so viewing any month shows full trend
    for month, ds in monthly_datasets.items():
        for c in ds["cards"]:
            c["history"] = list(history_tracker[c["id"]])
        (MONTHS_DIR / f"{month}.json").write_text(json.dumps(ds, ensure_ascii=False), encoding="utf-8")

    # Rebuild public/data/index.json from all files in MONTHS_DIR
    all_month_files = sorted(MONTHS_DIR.glob("*.json"))
    avail_months = []
    for mf in all_month_files:
        mds = json.loads(mf.read_text(encoding="utf-8"))
        m_str = mds["month"]
        yr, mo = m_str.split("-")
        potm_cnt = sum(1 for x in mds["cards"] if x["rarity"] == "potm")
        totw_cnt = sum(1 for x in mds["cards"] if x["rarity"] == "totw")
        avail_months.append(
            {
                "month": m_str,
                "label": f"{yr}年{int(mo)}月刊",
                "totalCards": len(mds["cards"]),
                "potmCount": potm_cnt,
                "totwCount": totw_cnt,
                "generatedAt": mds["generatedAt"],
                "weeklyIntel": mds.get("weeklyIntel"),
            }
        )

    avail_months.sort(key=lambda x: x["month"], reverse=True)
    idx_file = OUTPUT_DIR / "index.json"
    existing_idx: dict[str, Any] = {}
    if idx_file.exists():
        try:
            parsed_idx = json.loads(idx_file.read_text(encoding="utf-8"))
            if isinstance(parsed_idx, dict):
                existing_idx = parsed_idx
        except Exception:
            pass
    existing_hub_ts: str | None = existing_idx.get("matchHubGeneratedAt")
    if not existing_hub_ts and (OUTPUT_DIR / "match_hub.json").exists():
        try:
            existing_hub_ts = json.loads((OUTPUT_DIR / "match_hub.json").read_text(encoding="utf-8")).get("generatedAt")
        except Exception:
            pass

    index_payload: dict[str, Any] = {
        "latestMonth": avail_months[0]["month"] if avail_months else months[-1],
        "matchHubGeneratedAt": existing_hub_ts,
        "availableMonths": avail_months,
    }
    for keep_key in ("aiReviewGeneratedAt", "teamFormationsGeneratedAt", "historicalLineupsGeneratedAt", "systemLogsGeneratedAt"):
        if existing_idx.get(keep_key):
            index_payload[keep_key] = existing_idx[keep_key]
    idx_file.write_text(json.dumps(index_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[DONE] Updated {OUTPUT_DIR / 'index.json'} ({len(avail_months)} monthly editions available).")

    # Record structured pipeline logs for monthly cards & weekly intel API fetches
    finished_iso = now_utc_iso()
    latest_ds = monthly_datasets.get(months[-1]) if months else None
    card_logs: list[dict[str, Any]] = []
    if latest_ds:
        card_logs.append(
            make_log_entry(
                category="api_fetch",
                level="success",
                source="EA Sports FC + ESPN 球员大名单管线",
                action="MONTHLY_CARDS_PIPELINE_SYNC",
                title=f"{latest_ds['month']} 月度角色卡与评分底盘同步完成（{len(latest_ds['cards'])} 张）",
                summary=f"同步五大联赛 {latest_ds['totalClubs']} 队：{latest_ds['totalPlayers']} 球员 + {latest_ds['totalCoaches']} 主帅（refresh={refresh}, weekly_sync={weekly_sync}, refresh_ea={refresh_ea}）",
                timestamp=finished_iso,
                league_id="all",
                league_name="五大联赛",
                endpoint="https://drop-api.ea.com/rating/ea-sports-fc & https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams",
                http_status=200,
                cache_hit=not (refresh or refresh_ea or weekly_sync),
                record_count=len(latest_ds["cards"]),
                details={
                    "monthsGenerated": months,
                    "totalClubs": latest_ds["totalClubs"],
                    "totalPlayers": latest_ds["totalPlayers"],
                    "totalCoaches": latest_ds["totalCoaches"],
                },
            )
        )
        wi = latest_ds.get("weeklyIntel")
        if isinstance(wi, dict):
            card_logs.append(
                make_log_entry(
                    category="api_fetch",
                    level="success",
                    source="Transfermarkt / FPL / Google News 情报雷达",
                    action="WEEKLY_INTEL_MULTI_API_SYNC",
                    title=f"每周伤停、停赛与更衣室情报抓取完成（{wi.get('weekLabel', '')}）",
                    summary=f"伤缺 {wi.get('totalInjured', 0)} 人 · 存疑 {wi.get('totalDoubtful', 0)} 人 · 停赛 {wi.get('totalSuspended', 0)} 人 · 黄牌预警 {wi.get('totalYellowWarning', 0)} 人 · 更衣室风波 {wi.get('conflictClubsCount', 0)} 队({wi.get('conflictItemsCount', 0)} 条)",
                    timestamp=wi.get("syncedAt") or finished_iso,
                    league_id="all",
                    league_name="五大联赛",
                    endpoint="https://www.transfermarkt.com / https://fantasy.premierleague.com/api/bootstrap-static/ / https://news.google.com/rss/search",
                    http_status=200,
                    record_count=int(wi.get("totalInjured", 0))
                    + int(wi.get("totalDoubtful", 0))
                    + int(wi.get("totalSuspended", 0))
                    + int(wi.get("conflictItemsCount", 0)),
                    details=dict(wi),
                )
            )
        append_system_logs(
            output_dir=OUTPUT_DIR,
            new_entries=card_logs,
            run_summary=make_pipeline_run(
                pipeline="weekly_intel" if weekly_sync else "monthly_cards",
                started_at=latest_ds["generatedAt"],
                finished_at=finished_iso,
                duration_ms=0,
                status="success",
                summary=f"生成 {','.join(months)} 角色卡（{len(latest_ds['cards'])} 张）"
                + (
                    f"，伤停 {latest_ds['weeklyIntel']['totalInjured']} / 停赛 {latest_ds['weeklyIntel']['totalSuspended']}"
                    if isinstance(latest_ds.get("weeklyIntel"), dict)
                    else ""
                ),
                counts={
                    "totalCards": len(latest_ds["cards"]),
                    "totalClubs": latest_ds["totalClubs"],
                },
            ),
        )


def default_season_backfill_months() -> list[str]:
    now = datetime.now()
    cur_ym = now.strftime("%Y-%m")
    season_start_year = now.year if now.month >= 8 else now.year - 1
    candidates = [
        f"{season_start_year}-09",
        f"{season_start_year}-10",
        f"{season_start_year}-11",
        f"{season_start_year}-12",
        f"{season_start_year + 1}-01",
        f"{season_start_year + 1}-02",
        f"{season_start_year + 1}-03",
        f"{season_start_year + 1}-04",
        f"{season_start_year + 1}-05",
    ]
    selected = [m for m in candidates if m <= cur_ym]
    return selected if selected else [cur_ym]


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate monthly FIFA cards for European Top-5 Leagues")
    parser.add_argument("--month", type=str, help="Target month in YYYY-MM format (default: current month)")
    parser.add_argument("--months", type=str, help="Comma-separated list of months e.g. 2026-09,2026-10,2026-11,2026-12")
    parser.add_argument("--backfill", action="store_true", help="Backfill all active season months up to current month")
    parser.add_argument(
        "--auto-sync",
        action="store_true",
        help="Unattended scheduled mode: refreshes previous + current month at start of month, or current month mid-month",
    )
    parser.add_argument(
        "--weekly-sync",
        action="store_true",
        help="Weekly intelligence sync: refreshes current month match cards, live injuries, suspensions, and locker-room conflict news",
    )
    parser.add_argument("--refresh", action="store_true", help="Force re-fetch live rosters and current month matches")
    parser.add_argument("--refresh-ea", action="store_true", help="Force refresh quarterly EA Sports FC baseline database")
    parser.add_argument("--timeout", type=int, default=20, help="HTTP request timeout in seconds")
    parser.add_argument("--retries", type=int, default=4, help="HTTP retry count")
    args = parser.parse_args()

    global DEFAULT_TIMEOUT, DEFAULT_RETRIES
    DEFAULT_TIMEOUT = args.timeout
    DEFAULT_RETRIES = args.retries

    if args.months:
        target_months = [m.strip() for m in args.months.split(",") if m.strip()]
    elif args.weekly_sync:
        target_months = [datetime.now().strftime("%Y-%m")]
    elif args.auto_sync:
        now = datetime.now()
        curr_ym = now.strftime("%Y-%m")
        first_of_this_month = now.replace(day=1)
        prev_ym = (first_of_this_month - timedelta(days=1)).strftime("%Y-%m")
        if now.day <= 7 and prev_ym != curr_ym:
            target_months = [prev_ym, curr_ym]
        else:
            target_months = [curr_ym]
        args.refresh = True
    elif args.backfill:
        target_months = default_season_backfill_months()
    elif args.month:
        target_months = [args.month.strip()]
    else:
        target_months = [datetime.now().strftime("%Y-%m")]

    generate_months(
        target_months,
        refresh=args.refresh,
        weekly_sync=args.weekly_sync,
        refresh_ea=args.refresh_ea,
    )


if __name__ == "__main__":
    main()
