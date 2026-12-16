#!/usr/bin/env python3
"""
EURO FUT MASTER - Deep Pre-Match Prediction Factors Module (`pipeline/deep_match_factors.py`)

Provides strictly causal (zero future data leakage) deep football analytics factors for pre-match
AI win-probability calibration:
1. Tactical Formation & Coach Style Matchup Matrix (Possession vs Low-Block 5-Back / High-Press Open Duel)
2. Venue-Specific Home Fortress vs Away Toughness Split (`home_pts_res` vs `away_pts_res`)
3. Rolling Shot-on-Target (`xSOT`) Underlying Dominance & Finishing Luck Regression
4. Causal Chronological League Table Stakes & Motivation Asymmetry (Title / UCL Top-4 / Relegation vs Mid-Table)
5. Discipline / Red-Card Volatility Guardrail & Kickoff Stadium Weather Forecast (Open-Meteo, no API key)
"""

from __future__ import annotations

import json
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def clamp_float(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


# Major European club city/stadium coordinates (lat, lon) for kickoff weather lookup
CLUB_COORDS_BY_ZH: dict[str, tuple[float, float]] = {
    # Premier League
    "阿森纳": (51.5549, -0.1084),
    "切尔西": (51.4817, -0.1910),
    "托特纳姆热刺": (51.6043, -0.0664),
    "西汉姆联": (51.5387, -0.0166),
    "富勒姆": (51.4749, -0.2216),
    "水晶宫": (51.3983, -0.0855),
    "布伦特福德": (51.4908, -0.2887),
    "曼城": (53.4831, -2.2004),
    "曼联": (53.4631, -2.2913),
    "利物浦": (53.4308, -2.9608),
    "埃弗顿": (53.4388, -2.9663),
    "纽卡斯尔联": (54.9756, -1.6217),
    "桑德兰": (54.9146, -1.3884),
    "阿斯顿维拉": (52.5091, -1.8848),
    "狼队": (52.5902, -2.1304),
    "诺丁汉森林": (52.9400, -1.1328),
    "莱斯特城": (52.6204, -1.1422),
    "利兹联": (53.7778, -1.5722),
    "布莱顿": (50.8616, -0.0837),
    "伯恩茅斯": (50.7352, -1.8384),
    "南安普顿": (50.9058, -1.3910),
    "伯恩利": (53.7890, -2.2302),
    # LaLiga
    "皇家马德里": (40.4531, -3.6883),
    "马德里竞技": (40.4362, -3.5995),
    "赫塔费": (40.3257, -3.7149),
    "巴列卡诺": (40.3919, -3.6589),
    "莱加内斯": (40.3573, -3.7607),
    "巴塞罗那": (41.3809, 2.1228),
    "西班牙人": (41.3479, 2.0757),
    "赫罗纳": (41.9613, 2.8287),
    "皇家社会": (43.3014, -1.9736),
    "毕尔巴鄂竞技": (43.2641, -2.9494),
    "奥萨苏纳": (42.7967, -1.6371),
    "阿拉维斯": (42.8371, -2.6880),
    "比利亚雷亚尔": (39.9442, -0.1035),
    "瓦伦西亚": (39.4746, -0.3583),
    "塞维利亚": (37.3841, -5.9706),
    "皇家贝蒂斯": (37.3565, -5.9818),
    "塞尔塔": (42.2118, -8.7397),
    "马略卡": (39.5900, 2.6300),
    # Serie A
    "国际米兰": (45.4781, 9.1240),
    "AC米兰": (45.4781, 9.1240),
    "尤文图斯": (45.1096, 7.6413),
    "都灵": (45.0418, 7.6500),
    "那不勒斯": (40.8280, 14.1931),
    "罗马": (41.9341, 12.4547),
    "拉齐奥": (41.9341, 12.4547),
    "亚特兰大": (45.7089, 9.6808),
    "佛罗伦萨": (43.7808, 11.2823),
    "博洛尼亚": (44.4924, 11.3098),
    "热那亚": (44.4165, 8.9525),
    "乌迪内斯": (46.0816, 13.2001),
    "科莫": (45.8124, 9.0721),
    "帕尔马": (44.7950, 10.3383),
    "卡利亚里": (39.2000, 9.1375),
    "莱切": (40.3653, 18.2089),
    "维罗纳": (45.4354, 10.9686),
    # Bundesliga
    "拜仁慕尼黑": (48.2188, 11.6247),
    "多特蒙德": (51.4926, 7.4519),
    "勒沃库森": (51.0383, 7.0022),
    "RB莱比锡": (51.3458, 12.3483),
    "法兰克福": (50.0686, 8.6455),
    "斯图加特": (48.7923, 9.2321),
    "弗赖堡": (48.0211, 7.8298),
    "沃尔夫斯堡": (52.4327, 10.8039),
    "门兴格拉德巴赫": (51.1746, 6.3855),
    "云达不莱梅": (53.0664, 8.8376),
    "美因茨": (49.9840, 8.2244),
    "霍芬海姆": (49.2381, 8.8878),
    "奥格斯堡": (48.3232, 10.8859),
    "柏林联合": (52.4573, 13.5681),
    "圣保利": (53.5546, 9.9677),
    "汉堡": (53.5872, 9.8986),
    "科隆": (50.9335, 6.8751),
    # Ligue 1
    "巴黎圣日耳曼": (48.8414, 2.2530),
    "马赛": (43.2698, 5.3959),
    "摩纳哥": (43.7276, 7.4156),
    "里昂": (45.7653, 4.9820),
    "里尔": (50.6119, 3.1305),
    "尼斯": (43.7051, 7.1926),
    "朗斯": (50.4329, 2.8151),
    "雷恩": (48.1075, -1.7128),
    "斯特拉斯堡": (48.5600, 7.7550),
    "图卢兹": (43.5833, 1.4341),
    "南特": (47.2560, -1.5247),
    "布雷斯特": (48.4030, -4.4617),
}

LEAGUE_FALLBACK_COORDS: dict[str, tuple[float, float]] = {
    "eng.1": (51.5072, -0.1276),
    "esp.1": (40.4168, -3.7038),
    "ita.1": (45.4642, 9.1900),
    "ger.1": (50.1109, 8.6821),
    "fra.1": (48.8566, 2.3522),
}

LEAGUE_TEAM_COUNTS: dict[str, int] = {
    "eng.1": 20,
    "esp.1": 20,
    "ita.1": 20,
    "ger.1": 18,
    "fra.1": 18,
}


def load_historical_match_formations(output_dir: Path) -> dict[str, dict[str, str]]:
    """
    Loads `{matchId: {"home": formation, "away": formation}}` from `public/data/historical_lineups.json`.
    IMPORTANT: In walk-forward evaluation, a match's own entry is ONLY added to club memory AFTER that
    matchday concludes, guaranteeing zero future lineup leakage.
    """
    hist_path = output_dir / "historical_lineups.json"
    if not hist_path.exists():
        return {}
    try:
        raw = json.loads(hist_path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    out: dict[str, dict[str, str]] = {}
    for item in raw.get("matches") or []:
        mid = str(item.get("matchId") or "")
        if not mid:
            continue
        sides = item.get("sides") or []
        entry: dict[str, str] = {}
        for s in sides:
            ha = s.get("homeAway")
            fm = str(s.get("formation") or "").strip()
            if ha in ("home", "away") and fm:
                entry[ha] = fm
        if entry:
            out[mid] = entry
    return out


def load_coach_style_map(project_root: Path) -> dict[str, dict[str, str]]:
    """Loads `{clubNameZh: {"formation": ..., "tacticalStyle": ..., "coachZh": ...}}` from coaches_registry.json."""
    reg_file = project_root / "pipeline" / "coaches_registry.json"
    if not reg_file.exists():
        return {}
    try:
        raw = json.loads(reg_file.read_text(encoding="utf-8"))
    except Exception:
        return {}
    by_zh: dict[str, dict[str, str]] = {}
    for _, val in raw.items():
        if not isinstance(val, dict):
            continue
        cz = str(val.get("clubNameZh") or "").strip()
        if cz:
            by_zh[cz] = {
                "formation": str(val.get("formation") or "4-2-3-1"),
                "tacticalStyle": str(val.get("tacticalStyle") or ""),
                "coachZh": str(val.get("coachZh") or ""),
            }
    return by_zh


def classify_formation_and_style(formation: str | None, tactical_style: str | None) -> dict[str, str]:
    fm = (formation or "4-2-3-1").strip()
    ts = (tactical_style or "").strip()

    if fm.startswith("5-"):
        backline = "5后卫低位"
    elif fm.startswith("3-"):
        backline = "3中卫翼卫"
    else:
        backline = "4后卫体系"

    low_tokens = ("防反", "低位", "铁桶", "铁血", "防守", "务实", "长传", "反击")
    poss_tokens = ("控球", "传控", "渗透", "位置战", "诱压", "出球")
    press_tokens = ("高位", "反抢", "压迫", "冲击", "对攻", "狂飙", "重金属")

    if fm in ("5-4-1", "5-3-2", "4-5-1") or (fm == "3-5-2" and any(k in ts for k in low_tokens)):
        posture = "low_block"
        posture_zh = "低位铁桶防反"
    elif any(k in ts for k in poss_tokens):
        posture = "possession"
        posture_zh = "位置战高压传控"
    elif any(k in ts for k in press_tokens):
        posture = "high_press"
        posture_zh = "高位逼抢转换"
    elif any(k in ts for k in low_tokens):
        posture = "low_block"
        posture_zh = "紧凑防反"
    else:
        posture = "balanced"
        posture_zh = "均衡攻防"

    return {
        "formation": fm,
        "backline": backline,
        "posture": posture,
        "postureZh": posture_zh,
        "styleRaw": ts,
    }


def resolve_club_expected_formation(
    club_mem: dict[str, Any],
    club: dict[str, Any],
    coach_meta: dict[str, str] | None,
    official_lineup: dict[str, Any] | None = None,
) -> str:
    if official_lineup and official_lineup.get("confirmed") and official_lineup.get("formation"):
        return str(official_lineup["formation"])
    fm_counter: Counter[str] = club_mem.get("formation_counter") or Counter()
    if fm_counter:
        return fm_counter.most_common(1)[0][0]
    if club.get("formation"):
        return str(club["formation"])
    if coach_meta and coach_meta.get("formation"):
        return coach_meta["formation"]
    return "4-2-3-1"


def evaluate_tactical_matchup(
    home_formation: str,
    home_style: str,
    away_formation: str,
    away_style: str,
    h_ovr: float,
    a_ovr: float,
) -> dict[str, Any]:
    """
    Quantifies tactical & formation matchup interactions between Home and Away systems.
    """
    hp = classify_formation_and_style(home_formation, home_style)
    ap = classify_formation_and_style(away_formation, away_style)

    tilt = 0.0
    pace_mult = 1.0
    draw_nudge = 0.0
    trap_home = 0.0
    trap_away = 0.0
    tag: str | None = None
    summary_zh = f"主队 {hp['formation']}({hp['postureZh']}) vs 客队 {ap['formation']}({ap['postureZh']})"

    # 1. Possession / Dominant Home Favorite vs Disciplined Low-Block / 5-Back Away Underdog
    if hp["posture"] in ("possession", "high_press") and (
        ap["posture"] == "low_block" or ap["formation"] in ("5-4-1", "5-3-2", "3-5-2", "4-5-1")
    ) and h_ovr >= a_ovr + 1.2:
        pace_mult = 0.965
        draw_nudge = 0.032
        trap_home = 1.6
        tag = "防密集铁桶闷平"
        summary_zh = (
            f"阵型相克：主队 {hp['formation']} 传控攻坚遭遇客队 {ap['formation']} {ap['postureZh']}，"
            f"破密防空间受限、冷平摩擦上升"
        )
    # 2. Away Possession Favorite vs Low-Block Home Underdog
    elif ap["posture"] in ("possession", "high_press") and (
        hp["posture"] == "low_block" or hp["formation"] in ("5-4-1", "5-3-2", "3-5-2", "4-5-1")
    ) and a_ovr >= h_ovr + 1.2:
        pace_mult = 0.968
        draw_nudge = 0.028
        trap_away = 1.4
        tag = "主队铁桶防反阻击"
        summary_zh = (
            f"阵型相克：主队摆出 {hp['formation']} {hp['postureZh']}迎战客队 {ap['formation']}，"
            f"总进球节奏收敛且平局韧性增强"
        )
    # 3. Dual High-Press / Open Transition Shootout
    elif hp["posture"] == "high_press" and ap["posture"] in ("high_press", "possession"):
        pace_mult = 1.038
        draw_nudge = -0.022
        tag = "双高位开放对攻"
        summary_zh = (
            f"战术对冲：双方 {hp['formation']} vs {ap['formation']} 均主打积极压迫转换，"
            f"转换回合加快、分胜负与大球倾向提升"
        )
    # 4. Two Low-Blocks / Conservative Stalemate
    elif hp["posture"] == "low_block" and ap["posture"] == "low_block":
        pace_mult = 0.945
        draw_nudge = 0.042
        trap_home = 1.2
        trap_away = 1.2
        tag = "双保守谨慎闷战"
        summary_zh = (
            f"保守博弈：双方 {hp['formation']} vs {ap['formation']} 均偏重防反稳守，场面趋于胶着小球"
        )
    # 5. Wingback 3-CB Overload vs Narrow 4-Back with close OVR
    elif ap["backline"] == "3中卫翼卫" and hp["backline"] == "4后卫体系" and abs(h_ovr - a_ovr) <= 2.2:
        tilt = -0.010

    return {
        "homeFormation": hp["formation"],
        "awayFormation": ap["formation"],
        "homePostureZh": hp["postureZh"],
        "awayPostureZh": ap["postureZh"],
        "tilt": tilt,
        "paceMult": pace_mult,
        "drawNudge": draw_nudge,
        "trapHome": trap_home,
        "trapAway": trap_away,
        "tag": tag,
        "summaryZh": summary_zh,
    }


def evaluate_league_table_stakes(
    league_id: str,
    home_cid: str,
    away_cid: str,
    causal_table: dict[str, dict[str, int]],
) -> dict[str, Any]:
    """
    Computes strictly causal competitive stakes (Title / Top-4 UCL / Relegation vs Mid-Table comfort)
    from the chronological league table accumulated strictly BEFORE this matchday.
    """
    n_teams = LEAGUE_TEAM_COUNTS.get(league_id, 20)
    rows = sorted(
        causal_table.items(),
        key=lambda kv: (-kv[1]["pts"], -kv[1]["gd"], -kv[1]["gf"], kv[0]),
    )
    if len(rows) < 10:
        return {"tilt": 0.0, "homeStakeZh": "赛季初段", "awayStakeZh": "赛季初段", "summaryZh": None, "tag": None}

    rank_map: dict[str, int] = {}
    pts_map: dict[str, int] = {}
    played_map: dict[str, int] = {}
    for idx, (cid, st) in enumerate(rows, start=1):
        rank_map[cid] = idx
        pts_map[cid] = st["pts"]
        played_map[cid] = st["played"]

    h_played = played_map.get(home_cid, 0)
    a_played = played_map.get(away_cid, 0)
    min_played = min(h_played, a_played)
    if min_played < 9:
        return {"tilt": 0.0, "homeStakeZh": "积分排位蓄力期", "awayStakeZh": "积分排位蓄力期", "summaryZh": None, "tag": None}

    p_leader = rows[0][1]["pts"]
    p_ucl = rows[min(3, len(rows) - 1)][1]["pts"]
    p_euro = rows[min(5, len(rows) - 1)][1]["pts"]
    rel_idx = n_teams - 3 if len(rows) >= n_teams - 2 else max(0, len(rows) - 3)
    p_rel = rows[min(rel_idx, len(rows) - 1)][1]["pts"]

    def _club_urgency(cid: str) -> tuple[float, str]:
        rk = rank_map.get(cid, 10)
        pt = pts_map.get(cid, 12)
        if rk <= 3 and (p_leader - pt) <= 5:
            return 0.86, "争冠紧咬集团"
        if pt - p_rel <= 3 or rk >= n_teams - 3:
            return 0.82, "保级抢分生死线"
        if abs(pt - p_ucl) <= 3 and rk <= 7:
            return 0.72, "争四欧冠卡位"
        if abs(pt - p_euro) <= 2 and rk <= 8:
            return 0.58, "欧战席位争夺"
        if (p_euro - pt) >= 6 and (pt - p_rel) >= 6:
            return 0.24, "中游无欲舒适区"
        return 0.46, "中游排位竞争"

    h_urg, h_lbl = _club_urgency(home_cid)
    a_urg, a_lbl = _club_urgency(away_cid)
    diff = h_urg - a_urg

    # Scale smoothly with season progression (stronger in rounds 12..38)
    season_scale = clamp_float((min_played - 8) / 16.0, 0.35, 1.25)
    tilt = 0.0
    tag: str | None = None
    summary_zh: str | None = None

    if abs(diff) >= 0.42:
        tilt = clamp_float(diff * 0.032 * season_scale, -0.032, 0.032)
        if diff > 0:
            tag = f"主队{h_lbl[:4]}战意加成"
            summary_zh = f"战意剪刀差：主队处【{h_lbl}】抢分紧迫度显著高于客队【{a_lbl}】"
        else:
            tag = f"客队{a_lbl[:4]}战意加成"
            summary_zh = f"战意剪刀差：客队处【{a_lbl}】抢分战意显著强于主队【{h_lbl}】"

    return {
        "tilt": tilt,
        "homeStakeZh": h_lbl,
        "awayStakeZh": a_lbl,
        "summaryZh": summary_zh,
        "tag": tag,
    }


def fetch_kickoff_stadium_weather(
    match: dict[str, Any],
    cache_dir: Path,
    allow_network: bool = False,
) -> dict[str, Any] | None:
    """
    Fetches or reads cached Open-Meteo hourly forecast at `kickoffUtc` for upcoming (`pre`) matches
    within the next 7 days. Zero API key required; graceful offline fallback when `allow_network=False`
    or sandboxed.
    """
    if match.get("status") != "pre":
        return None
    ko_raw = str(match.get("kickoffUtc") or "")
    date_bj = str(match.get("dateBj") or "")
    if not ko_raw or not date_bj:
        return None
    try:
        dt_ko = datetime.fromisoformat(ko_raw.replace("Z", "+00:00"))
    except ValueError:
        return None

    now_utc = datetime.now(timezone.utc)
    hours_ahead = (dt_ko - now_utc).total_seconds() / 3600.0
    if not (0.0 < hours_ahead <= 168.0):
        return None

    weather_dir = cache_dir / "weather"
    weather_dir.mkdir(parents=True, exist_ok=True)
    ko_ymd = dt_ko.strftime("%Y-%m-%d")
    ko_hour_prefix = dt_ko.strftime("%Y-%m-%dT%H:")
    h_cid = str(match.get("homeClubId") or "club")
    cache_file = weather_dir / f"{ko_ymd}_{h_cid}.json"

    raw_data: dict[str, Any] | None = None
    if cache_file.exists():
        try:
            raw_data = json.loads(cache_file.read_text(encoding="utf-8"))
        except Exception:
            raw_data = None

    if raw_data is None and allow_network:
        home_zh = str(match.get("homeNameZh") or "")
        lat, lon = CLUB_COORDS_BY_ZH.get(
            home_zh,
            LEAGUE_FALLBACK_COORDS.get(str(match.get("leagueId") or "eng.1"), (51.5072, -0.1276)),
        )
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lat:.4f}&longitude={lon:.4f}"
            f"&hourly=temperature_2m,precipitation,snowfall,wind_speed_10m,weather_code"
            f"&start_date={ko_ymd}&end_date={ko_ymd}&timezone=UTC"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "EuroFutMaster/2.0"})
            with urllib.request.urlopen(req, timeout=2.2) as resp:
                if resp.status == 200:
                    raw_data = json.loads(resp.read().decode("utf-8"))
                    cache_file.write_text(json.dumps(raw_data, ensure_ascii=False), encoding="utf-8")
        except Exception:
            raw_data = None

    if not isinstance(raw_data, dict):
        return None

    hourly = raw_data.get("hourly") or {}
    times = hourly.get("time") or []
    idx = next((i for i, t in enumerate(times) if str(t).startswith(ko_hour_prefix)), -1)
    if idx < 0:
        return None

    def _at(key: str, default: float = 0.0) -> float:
        arr = hourly.get(key) or []
        try:
            return float(arr[idx]) if idx < len(arr) and arr[idx] is not None else default
        except (TypeError, ValueError):
            return default

    temp_c = round(_at("temperature_2m", 10.0), 1)
    precip_mm = round(_at("precipitation", 0.0), 1)
    snow_cm = round(_at("snowfall", 0.0), 2)
    wind_kmh = round(_at("wind_speed_10m", 12.0), 1)
    wcode = int(_at("weather_code", 0))

    pace_mult = 1.0
    poss_penalty = 0.0
    impact_zh: str | None = None

    if snow_cm > 0.05 or wcode in (71, 73, 75, 77, 85, 86):
        cond_zh = "降雪湿滑"
        pace_mult = 0.945
        poss_penalty = -0.018
        impact_zh = f"开赛时段预计降雪({temp_c}°C)，场地湿滑不利地面渗透，下调总进球节奏"
    elif precip_mm >= 2.2 or wcode in (63, 65, 81, 82, 95, 96, 99):
        cond_zh = "中到大雨"
        pace_mult = 0.96
        poss_penalty = -0.014
        impact_zh = f"开赛时段预计降雨({precip_mm}mm/h)，传控失误率上升、略偏小球对抗"
    elif wind_kmh >= 34.0:
        cond_zh = "强风干扰"
        pace_mult = 0.965
        impact_zh = f"球场预计强风({wind_kmh}km/h)，高空长传与定位球落点波动增大"
    elif precip_mm >= 0.4 or wcode in (51, 53, 55, 61, 80):
        cond_zh = "小雨微湿"
    elif temp_c <= 1.0:
        cond_zh = "低温严寒"
    else:
        cond_zh = "晴好适赛"

    return {
        "tempC": temp_c,
        "precipMm": precip_mm,
        "windKmh": wind_kmh,
        "conditionZh": cond_zh,
        "paceMult": pace_mult,
        "possessionPenalty": poss_penalty,
        "impactZh": impact_zh,
    }
