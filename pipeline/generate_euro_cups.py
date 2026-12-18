#!/usr/bin/env python3
"""
EURO FUT MASTER - UEFA Champions League, Europa League & Conference League Pipeline
(`pipeline/generate_euro_cups.py`)

Builds `public/data/euro_cups.json` from cached/live ESPN European Cup scoreboards
(`uefa.champions`, `uefa.europa`, `uefa.europa.conf`), cross-referencing all 96 Top-5
European League clubs' dynamic FIFA ratings while estimating calibrated ratings & Chinese
names for non-Top-5 European contenders (Benfica, Sporting CP, Porto, Ajax, PSV, Feyenoord,
Celtic, Club Brugge, Galatasaray, Bodø/Glimt, Shakhtar, Salzburg, etc.).

Enforces STRICT PRE-KICKOFF SNAPSHOT LOCKING:
Once a match kicks off (`now_utc >= kickoff_utc` or `status != 'pre'`), its pre-match AI
win-probability prediction and sportsbook closing odds are permanently frozen in
`prematchSnapshots` and NEVER modified in-play or post-match.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from generate_monthly_cards import (  # noqa: E402
    CACHE_DIR,
    COACHES_FILE,
    MONTHS_DIR,
    OUTPUT_DIR,
    fetch_cached,
    norm_text,
)

BJ_TZ = timezone(timedelta(hours=8))

EURO_COMPETITIONS: list[dict[str, Any]] = [
    {
        "id": "uefa.champions",
        "name": "欧冠",
        "fullName": "欧洲冠军联赛",
        "nameEn": "UEFA Champions League",
        "short": "UCL",
        "tierBoost": 0.0,
    },
    {
        "id": "uefa.europa",
        "name": "欧联杯",
        "fullName": "欧足联欧洲联赛",
        "nameEn": "UEFA Europa League",
        "short": "UEL",
        "tierBoost": -2.2,
    },
    {
        "id": "uefa.europa.conf",
        "name": "欧协联",
        "fullName": "欧足联欧洲协会联赛",
        "nameEn": "UEFA Conference League",
        "short": "UECL",
        "tierBoost": -4.5,
    },
]

# Non-Top-5 European Challengers Chinese Names, Country/League tags & Baseline OVR
NON_TOP5_EURO_CLUBS: dict[str, tuple[str, str, float]] = {
    "benfica": ("本菲卡", "葡超", 81.5),
    "sl benfica": ("本菲卡", "葡超", 81.5),
    "sporting cp": ("葡萄牙体育", "葡超", 82.0),
    "fc porto": ("波尔图", "葡超", 81.0),
    "porto": ("波尔图", "葡超", 81.0),
    "sc braga": ("布拉加", "葡超", 77.5),
    "braga": ("布拉加", "葡超", 77.5),
    "vitoria de guimaraes": ("吉马良斯维多利亚", "葡超", 75.5),
    "ajax": ("阿贾克斯", "荷甲", 79.5),
    "ajax amsterdam": ("阿贾克斯", "荷甲", 79.5),
    "psv eindhoven": ("埃因霍温", "荷甲", 81.0),
    "psv": ("埃因霍温", "荷甲", 81.0),
    "feyenoord": ("费耶诺德", "荷甲", 79.8),
    "feyenoord rotterdam": ("费耶诺德", "荷甲", 79.8),
    "az alkmaar": ("阿尔克马尔", "荷甲", 76.8),
    "fc twente": ("特温特", "荷甲", 76.0),
    "club brugge": ("布鲁日", "比甲", 78.8),
    "anderlecht": ("安德莱赫特", "比甲", 76.5),
    "union st. gilloise": ("圣吉罗斯", "比甲", 77.0),
    "union saint gilloise": ("圣吉罗斯", "比甲", 77.0),
    "gent": ("根特", "比甲", 75.5),
    "kaa gent": ("根特", "比甲", 75.5),
    "cercle brugge": ("色格拉布鲁日", "比甲", 74.0),
    "celtic": ("凯尔特人", "苏超", 78.5),
    "rangers": ("流浪者", "苏超", 77.2),
    "hearts": ("哈茨", "苏超", 72.5),
    "galatasaray": ("加拉塔萨雷", "土超", 80.5),
    "fenerbahce": ("费内巴切", "土超", 79.8),
    "besiktas": ("贝西克塔斯", "土超", 77.5),
    "trabzonspor": ("特拉布宗体育", "土超", 76.0),
    "basaksehir": ("伊斯坦布尔巴萨克赛尔", "土超", 74.5),
    "rb salzburg": ("萨尔茨堡红牛", "奥超", 77.5),
    "red bull salzburg": ("萨尔茨堡红牛", "奥超", 77.5),
    "sturm graz": ("格拉茨风暴", "奥超", 75.8),
    "rapid vienna": ("维也纳快速", "奥超", 74.8),
    "lask": ("林茨", "奥超", 74.2),
    "shakhtar donetsk": ("顿涅茨克矿工", "乌超", 77.8),
    "dynamo kyiv": ("基辅迪纳摩", "乌超", 76.0),
    "sparta prague": ("布拉格斯巴达", "捷甲", 77.2),
    "slavia prague": ("布拉格斯拉维亚", "捷甲", 77.5),
    "viktoria plzen": ("比尔森胜利", "捷甲", 76.0),
    "young boys": ("伯尔尼年轻人", "瑞士超", 76.2),
    "bsc young boys": ("伯尔尼年轻人", "瑞士超", 76.2),
    "lugano": ("卢加诺", "瑞士超", 74.2),
    "st. gallen": ("圣加仑", "瑞士超", 73.8),
    "dinamo zagreb": ("萨格勒布迪纳摩", "克亚甲", 76.8),
    "red star belgrade": ("贝尔格莱德红星", "塞超", 76.5),
    "crvena zvezda": ("贝尔格莱德红星", "塞超", 76.5),
    "bodo/glimt": ("博德闪耀", "挪超", 77.5),
    "bodo glimt": ("博德闪耀", "挪超", 77.5),
    "molde": ("莫尔德", "挪超", 75.0),
    "viking fk": ("维京", "挪超", 74.5),
    "fc copenhagen": ("哥本哈根", "丹超", 77.2),
    "f.c. copenhagen": ("哥本哈根", "丹超", 77.2),
    "fc midtjylland": ("中日德兰", "丹超", 76.5),
    "midtjylland": ("中日德兰", "丹超", 76.5),
    "malmo ff": ("马尔默", "瑞超", 75.5),
    "djurgarden": ("尤尔加登", "瑞超", 73.8),
    "elfsborg": ("埃尔夫斯堡", "瑞超", 74.0),
    "olympiacos": ("奥林匹亚科斯", "希超", 78.5),
    "paok": ("塞萨洛尼基", "希超", 76.8),
    "paok salonika": ("塞萨洛尼基", "希超", 76.8),
    "panathinaikos": ("帕纳辛奈科斯", "希超", 76.2),
    "slovan bratislava": ("布拉迪斯拉发", "斯伐超", 74.2),
    "ferencvaros": ("费伦茨瓦罗斯", "匈甲", 75.8),
    "qarabag": ("卡拉巴赫", "阿塞超", 75.5),
    "maccabi tel aviv": ("特拉维夫马卡比", "以超", 75.2),
    "fcsb": ("布加勒斯特星", "罗甲", 74.5),
    "ludogorets": ("卢多戈雷茨", "保甲", 74.8),
    "legia warsaw": ("华沙莱吉亚", "波甲", 75.2),
    "jagiellonia bialystok": ("比亚韦斯托克", "波甲", 74.0),
    "apoel": ("阿波罗尔", "塞浦甲", 73.8),
    "pafos": ("帕福斯", "塞浦甲", 74.0),
    "omonia nicosia": ("奥莫尼亚", "塞浦甲", 73.2),
    "astana": ("阿斯塔纳", "哈萨超", 72.5),
    "aek athens": ("AEK雅典", "希超", 76.8),
    "ofi crete": ("克里特OFI", "希超", 73.5),
    "agf": ("奥胡斯", "丹超", 74.5),
    "f.c. kobenhavn": ("哥本哈根", "丹超", 77.2),
    "fc kobenhavn": ("哥本哈根", "丹超", 77.2),
    "fc nordsjaelland": ("北西兰", "丹超", 76.0),
    "nordsjaelland": ("北西兰", "丹超", 76.0),
    "ararat armenia": ("阿拉拉特亚美尼亚", "亚美超", 72.0),
    "borac banja luka": ("巴尼亚卢卡战士", "波黑超", 72.5),
    "cska sofia": ("索菲亚中央陆军", "保甲", 73.8),
    "levski sofia": ("索菲亚列夫斯基", "保甲", 73.8),
    "egnatia": ("埃格纳蒂亚", "阿尔巴超", 71.5),
    "fc thun": ("图恩", "瑞士超", 73.2),
    "hajduk split": ("斯普利特哈伊杜克", "克亚甲", 75.8),
    "heart of midlothian": ("哈茨", "苏超", 73.5),
    "iberia 1999": ("第比利斯伊比利亚", "格鲁甲", 71.8),
    "inter d escaldes": ("埃斯卡尔德斯国际", "安道超", 70.5),
    "jablonec": ("亚布洛内茨", "捷甲", 74.0),
    "kairat almaty": ("阿拉木图凯拉特", "哈萨超", 73.0),
    "kauno zalgiris": ("考纳斯萨尔基里斯", "立陶甲", 71.8),
    "kups kuopio": ("库奥皮奥", "芬超", 72.5),
    "lech poznan": ("波兹南莱赫", "波甲", 75.6),
    "lillestrom": ("利勒斯特罗姆", "挪超", 73.8),
    "sk brann": ("布兰", "挪超", 75.2),
    "lincoln red imps": ("林肯红魔", "直布超", 70.8),
    "mjallby aif": ("米亚尔比", "瑞超", 74.0),
    "nec nijmegen": ("奈梅亨", "荷甲", 75.6),
    "nk celje": ("采列", "斯诺甲", 73.2),
    "riga fc": ("里加FC", "拉脱超", 72.2),
    "sabah fk": ("萨巴赫", "阿塞超", 72.8),
    "sint truidense": ("圣图尔登", "比甲", 74.6),
    "union st. gilloise": ("圣吉罗斯", "比甲", 77.2),
    "union st gilloise": ("圣吉罗斯", "比甲", 77.2),
    "k benhavn": ("哥本哈根", "丹超", 77.2),
    "nordsj lland": ("北西兰", "丹超", 76.0),
    "torreense": ("托伦斯", "葡甲", 72.5),
    "universitatea craiova": ("克拉约瓦大学", "罗甲", 74.2),
}


def clamp_float(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def american_to_dec(raw: Any) -> float | None:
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
    return round(1.0 + v / 100.0, 2) if v > 0 else round(1.0 + 100.0 / abs(v), 2)


def poisson_pmf(k: int, lam: float) -> float:
    if lam <= 0:
        return 1.0 if k == 0 else 0.0
    return math.exp(-lam) * (lam**k) / math.factorial(k)


def dixon_coles_tau(x: int, y: int, lam_x: float, lam_y: float, rho: float = -0.06) -> float:
    if x == 0 and y == 0:
        return 1.0 - lam_x * lam_y * rho
    if x == 0 and y == 1:
        return 1.0 + lam_x * rho
    if x == 1 and y == 0:
        return 1.0 + lam_y * rho
    if x == 1 and y == 1:
        return 1.0 - rho
    return 1.0


def compute_euro_probs(home_xg: float, away_xg: float) -> dict[str, Any]:
    p_h = 0.0
    p_d = 0.0
    p_a = 0.0
    p_o25 = 0.0
    p_btts = 0.0
    tot = 0.0
    scores: list[dict[str, Any]] = []

    for h in range(7):
        ph = poisson_pmf(h, home_xg)
        for a in range(7):
            p = max(0.0, ph * poisson_pmf(a, away_xg) * dixon_coles_tau(h, a, home_xg, away_xg))
            tot += p
            if h > a:
                p_h += p
            elif h == a:
                p_d += p
            else:
                p_a += p
            if h + a >= 3:
                p_o25 += p
            if h >= 1 and a >= 1:
                p_btts += p
            scores.append({"score": f"{h}-{a}", "prob": p, "home": h, "away": a})

    norm = tot or 1.0
    hw = round(p_h / norm * 100.0, 1)
    dr = round(p_d / norm * 100.0, 1)
    aw = round(max(0.5, 100.0 - hw - dr), 1)
    scores.sort(key=lambda x: -x["prob"])
    top_scores = [
        {"score": s["score"], "prob": round(s["prob"] / norm * 100.0, 1), "home": s["home"], "away": s["away"]}
        for s in scores[:5]
    ]
    return {
        "homeWinProb": hw,
        "drawProb": dr,
        "awayWinProb": aw,
        "over25Prob": round(p_o25 / norm * 100.0, 1),
        "bttsProb": round(p_btts / norm * 100.0, 1),
        "topScores": top_scores,
    }


def load_top5_clubs_by_espn_id() -> tuple[str, dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    idx_file = OUTPUT_DIR / "index.json"
    latest_month = "2026-12"
    if idx_file.exists():
        try:
            latest_month = json.loads(idx_file.read_text(encoding="utf-8")).get("latestMonth") or "2026-12"
        except Exception:
            pass

    month_file = MONTHS_DIR / f"{latest_month}.json"
    by_espn_tid: dict[str, dict[str, Any]] = {}
    by_norm_name: dict[str, dict[str, Any]] = {}

    if month_file.exists():
        mdata = json.loads(month_file.read_text(encoding="utf-8"))
        for cl in mdata.get("clubs") or []:
            cid = str(cl.get("id") or "")
            if "_" in cid:
                by_espn_tid[cid.split("_", 1)[1]] = cl
            by_norm_name[norm_text(cl.get("name") or "")] = cl

    return latest_month, by_espn_tid, by_norm_name


def resolve_euro_team_profile(
    team_node: dict[str, Any],
    by_espn_tid: dict[str, dict[str, Any]],
    by_norm_name: dict[str, dict[str, Any]],
    coaches_reg: dict[str, Any],
    tier_boost: float,
) -> dict[str, Any]:
    tid = str(team_node.get("id") or "")
    raw_name = str(team_node.get("displayName") or team_node.get("name") or "European Club").strip()
    logo = str(team_node.get("logo") or "")
    nt = norm_text(raw_name)

    top5 = by_espn_tid.get(tid) or by_norm_name.get(nt)
    if top5:
        return {
            "espnTeamId": tid,
            "top5ClubId": top5["id"],
            "isTop5": True,
            "nameEn": raw_name,
            "nameZh": top5["nameZh"],
            "leagueTag": top5["leagueName"],
            "logo": top5.get("logo") or logo,
            "ovr": float(top5.get("avgSquadOvr") or 80.0),
            "att": float(top5.get("attRating") or 80.0),
            "mid": float(top5.get("midRating") or 80.0),
            "def": float(top5.get("defRating") or 80.0),
            "formation": str(top5.get("formation") or "4-2-3-1"),
            "coachName": str(top5.get("coachName") or ""),
        }

    if raw_name in coaches_reg:
        cr = coaches_reg[raw_name]
        base_o = float(cr.get("baseOvr") or 78.0)
        return {
            "espnTeamId": tid,
            "top5ClubId": None,
            "isTop5": False,
            "nameEn": raw_name,
            "nameZh": str(cr.get("clubNameZh") or raw_name),
            "leagueTag": "欧洲劲旅",
            "logo": logo,
            "ovr": base_o,
            "att": base_o,
            "mid": base_o,
            "def": base_o,
            "formation": str(cr.get("formation") or "4-2-3-1"),
            "coachName": str(cr.get("coachZh") or ""),
        }

    # Match against NON_TOP5_EURO_CLUBS dictionary
    matched_ext = NON_TOP5_EURO_CLUBS.get(nt)
    if not matched_ext:
        for k, val in NON_TOP5_EURO_CLUBS.items():
            if k in nt or nt in k:
                matched_ext = val
                break

    if matched_ext:
        zh, lg_tag, base_ovr = matched_ext
    else:
        zh = raw_name
        lg_tag = "欧战球队"
        base_ovr = clamp_float(76.8 + tier_boost * 0.45, 72.5, 78.5)

    return {
        "espnTeamId": tid,
        "top5ClubId": None,
        "isTop5": False,
        "nameEn": raw_name,
        "nameZh": zh,
        "leagueTag": lg_tag,
        "logo": logo,
        "ovr": round(base_ovr, 1),
        "att": round(base_ovr + 0.3, 1),
        "mid": round(base_ovr, 1),
        "def": round(base_ovr - 0.3, 1),
        "formation": "4-2-3-1",
        "coachName": "",
    }


def is_strictly_pre_kickoff(ts_raw: Any, kickoff_raw: Any) -> bool:
    if not ts_raw or not kickoff_raw:
        return False
    try:
        dt_ts = datetime.fromisoformat(str(ts_raw).replace("Z", "+00:00"))
        dt_ko = datetime.fromisoformat(str(kickoff_raw).replace("Z", "+00:00"))
        return dt_ts < dt_ko
    except ValueError:
        return False


def build_euro_cups_dataset(refresh: bool = False) -> None:
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    latest_month, by_espn_tid, by_norm_name = load_top5_clubs_by_espn_id()
    coaches_reg = json.loads(COACHES_FILE.read_text(encoding="utf-8")) if COACHES_FILE.exists() else {}

    out_file = OUTPUT_DIR / "euro_cups.json"
    saved_snapshots: dict[str, Any] = {}
    existing_settled: dict[str, dict[str, Any]] = {}
    if out_file.exists():
        try:
            ex = json.loads(out_file.read_text(encoding="utf-8"))
            saved_snapshots = dict(ex.get("prematchSnapshots") or {})
            for cm in ex.get("matches") or []:
                if isinstance(cm, dict) and cm.get("status") == "post" and cm.get("homeScore") is not None:
                    existing_settled[str(cm.get("id"))] = cm
        except Exception:
            pass

    cups_dir = CACHE_DIR / "espn" / "cups"
    cups_dir.mkdir(parents=True, exist_ok=True)

    if refresh:
        now_bj = datetime.now(BJ_TZ)
        cur_ym = now_bj.strftime("%Y%m")
        nxt_ym = (now_bj.replace(day=28) + timedelta(days=10)).strftime("%Y%m")
        for comp_meta in EURO_COMPETITIONS:
            slug = comp_meta["id"]
            for ym in (cur_ym, nxt_ym):
                try:
                    url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={ym}"
                    fetch_cached(url, f"espn/cups/{slug}_{ym}.json", refresh=True)
                except Exception as err:
                    print(f"[EuroCups] Warning refreshing {slug} {ym}: {err}")

    all_matches: list[dict[str, Any]] = []
    comp_summaries: dict[str, Any] = {}
    active_snapshots: dict[str, Any] = {}

    for comp_meta in EURO_COMPETITIONS:
        slug = comp_meta["id"]
        tier_boost = float(comp_meta["tierBoost"])
        seen_ids: set[str] = set()
        comp_matches: list[dict[str, Any]] = []

        standings_acc: dict[str, dict[str, Any]] = {}

        for cf in sorted(cups_dir.glob(f"{slug}_*.json")):
            try:
                cdata = json.loads(cf.read_text(encoding="utf-8"))
            except Exception:
                continue
            for ev in cdata.get("events") or []:
                raw_eid = str(ev.get("id") or "")
                if not raw_eid:
                    continue
                mid = f"{slug}_{raw_eid}"
                if mid in seen_ids:
                    continue
                seen_ids.add(mid)

                ccomp = (ev.get("competitions") or [{}])[0]
                competitors = ccomp.get("competitors") or []
                if len(competitors) != 2:
                    continue

                hn = next((c for c in competitors if c.get("homeAway") == "home"), competitors[0])
                an = next((c for c in competitors if c.get("homeAway") == "away"), competitors[1])

                h_prof = resolve_euro_team_profile(hn.get("team") or {}, by_espn_tid, by_norm_name, coaches_reg, tier_boost)
                a_prof = resolve_euro_team_profile(an.get("team") or {}, by_espn_tid, by_norm_name, coaches_reg, tier_boost)

                raw_dt = ccomp.get("date") or ev.get("date") or ""
                try:
                    dt_utc = datetime.fromisoformat(raw_dt.replace("Z", "+00:00"))
                except ValueError:
                    continue
                dt_bj = dt_utc.astimezone(BJ_TZ)

                st_type = (ccomp.get("status") or ev.get("status") or {}).get("type") or {}
                state = st_type.get("state") or "pre"
                if state not in ("pre", "in", "post"):
                    state = "post" if st_type.get("completed") else "pre"

                disp_clock = (ccomp.get("status") or ev.get("status") or {}).get("displayClock") or ""
                short_det = st_type.get("shortDetail") or ""
                status_label = "完" if state == "post" else ("中场" if "HT" in short_det.upper() else (disp_clock or "未"))

                if state in ("in", "post"):
                    try:
                        h_score: int | None = int(float(hn.get("score", 0)))
                        a_score: int | None = int(float(an.get("score", 0)))
                    except (TypeError, ValueError):
                        h_score, a_score = 0, 0
                else:
                    h_score, a_score = None, None

                if state != "post" and mid in existing_settled:
                    ex_m = existing_settled[mid]
                    state = "post"
                    status_label = "完"
                    h_score = ex_m.get("homeScore")
                    a_score = ex_m.get("awayScore")

                venue_obj = ccomp.get("venue") or {}
                venue_name = str(venue_obj.get("fullName") or "")

                # Dixon-Coles Cross-League Prediction
                h_edge = ((h_prof["att"] * 0.62 + h_prof["mid"] * 0.38) - (a_prof["def"] * 0.66 + a_prof["mid"] * 0.34)) / 13.8
                a_edge = ((a_prof["att"] * 0.62 + a_prof["mid"] * 0.38) - (h_prof["def"] * 0.66 + h_prof["mid"] * 0.34)) / 13.8
                home_xg = round(clamp_float(1.54 * math.exp(h_edge * 0.46), 0.48, 3.45), 2)
                away_xg = round(clamp_float(1.20 * math.exp(a_edge * 0.46), 0.36, 3.05), 2)

                probs = compute_euro_probs(home_xg, away_xg)
                hw_p, dr_p, aw_p = probs["homeWinProb"], probs["drawProb"], probs["awayWinProb"]

                # Parse ESPN Sportsbook Moneyline Odds if present
                raw_odds_list = ccomp.get("odds") or []
                euro_odds = [
                    round(clamp_float(94.5 / max(6.0, hw_p), 1.14, 15.0), 2),
                    round(clamp_float(94.5 / max(10.0, dr_p), 2.85, 8.5), 2),
                    round(clamp_float(94.5 / max(6.0, aw_p), 1.16, 17.0), 2),
                ]
                odds_source = "model_calibrated"
                if raw_odds_list and isinstance(raw_odds_list[0], dict):
                    ml = raw_odds_list[0].get("moneyline") or {}
                    hc = american_to_dec(((ml.get("home") or {}).get("close") or {}).get("odds"))
                    dc = american_to_dec(((ml.get("draw") or {}).get("close") or {}).get("odds"))
                    ac = american_to_dec(((ml.get("away") or {}).get("close") or {}).get("odds"))
                    if hc and dc and ac:
                        euro_odds = [hc, dc, ac]
                        odds_source = "espn_sportsbook"
                        inv = 1.0 / hc + 1.0 / dc + 1.0 / ac
                        imp_h = (1.0 / hc / inv) * 100.0
                        imp_d = (1.0 / dc / inv) * 100.0
                        hw_p = round(0.74 * hw_p + 0.26 * imp_h, 1)
                        dr_p = round(0.74 * dr_p + 0.26 * imp_d, 1)
                        aw_p = round(max(1.0, 100.0 - hw_p - dr_p), 1)

                if hw_p >= 54.0 and hw_p >= max(dr_p, aw_p):
                    pick_code, pick_label = "3", "主胜"
                    conf = int(clamp_float(round(hw_p + (h_prof["ovr"] - a_prof["ovr"]) * 0.7), 54, 92))
                elif aw_p >= 50.0 and aw_p >= max(hw_p, dr_p):
                    pick_code, pick_label = "0", "客胜"
                    conf = int(clamp_float(round(aw_p + (a_prof["ovr"] - h_prof["ovr"]) * 0.7), 52, 90))
                elif aw_p > hw_p + 1.2:
                    pick_code, pick_label = "1/0", "客不败"
                    conf = int(clamp_float(round((aw_p + dr_p) * 0.83), 56, 86))
                else:
                    pick_code, pick_label = "3/1", "主不败"
                    conf = int(clamp_float(round((hw_p + dr_p) * 0.83), 56, 86))

                # Two-leg knockout tie advancement probability (incorporating neutral/2nd-leg OVR & extra-time edge)
                ovr_diff = h_prof["ovr"] - a_prof["ovr"]
                logit_adv = ovr_diff * 0.24 + (hw_p - aw_p) * 0.018
                h_adv_pct = round(clamp_float(100.0 / (1.0 + math.exp(-logit_adv)), 8.0, 92.0), 1)
                a_adv_pct = round(100.0 - h_adv_pct, 1)

                insight = (
                    f"[{h_prof['leagueTag']}]{h_prof['nameZh']}(均评{h_prof['ovr']}) 对阵 "
                    f"[{a_prof['leagueTag']}]{a_prof['nameZh']}(均评{a_prof['ovr']})；"
                    f"跨联赛预期进球 {home_xg:.2f}:{away_xg:.2f}，首选【{pick_label}】（两回合晋级面 {h_adv_pct}% : {a_adv_pct}%）。"
                )

                pred_obj: dict[str, Any] = {
                    "homeXg": home_xg,
                    "awayXg": away_xg,
                    "homeWinProb": hw_p,
                    "drawProb": dr_p,
                    "awayWinProb": aw_p,
                    "over25Prob": probs["over25Prob"],
                    "bttsProb": probs["bttsProb"],
                    "pickCode": pick_code,
                    "pickLabel": pick_label,
                    "confidence": conf,
                    "isBanker": bool((pick_code == "3" and hw_p >= 64.0) or (pick_code == "0" and aw_p >= 60.0)),
                    "tieAdvanceProb": [h_adv_pct, a_adv_pct],
                    "topScores": probs["topScores"],
                    "insight": insight,
                }

                # STRICT PRE-KICKOFF SNAPSHOT LOCKING
                is_before_ko = state == "pre" and now_utc < dt_utc
                ex_snap = saved_snapshots.get(mid)
                ex_snap_pred = ex_snap.get("prediction") if isinstance(ex_snap, dict) else None
                ex_snap_ts = (ex_snap_pred or {}).get("predictedAt") if isinstance(ex_snap_pred, dict) else None
                has_valid_snap = isinstance(ex_snap_pred, dict) and is_strictly_pre_kickoff(ex_snap_ts, dt_utc.isoformat())

                if is_before_ko:
                    pred_obj["predictedAt"] = now_iso
                    pred_obj["locked"] = False
                    active_snapshots[mid] = {
                        "capturedAt": now_iso,
                        "euroOdds": euro_odds,
                        "oddsSource": odds_source,
                        "prediction": pred_obj,
                    }
                elif has_valid_snap:
                    pred_obj = dict(ex_snap_pred)
                    pred_obj["locked"] = True
                    if isinstance(ex_snap.get("euroOdds"), list) and len(ex_snap["euroOdds"]) == 3:
                        euro_odds = ex_snap["euroOdds"]
                        odds_source = str(ex_snap.get("oddsSource") or odds_source)
                    active_snapshots[mid] = ex_snap
                else:
                    pred_obj["predictedAt"] = None
                    pred_obj["locked"] = True

                # Accumulate 36-team Swiss League Phase standings from completed matches
                for prof in (h_prof, a_prof):
                    tk = prof["espnTeamId"] or prof["nameEn"]
                    if tk not in standings_acc:
                        standings_acc[tk] = {
                            "teamKey": tk,
                            "top5ClubId": prof["top5ClubId"],
                            "isTop5": prof["isTop5"],
                            "nameZh": prof["nameZh"],
                            "leagueTag": prof["leagueTag"],
                            "logo": prof["logo"],
                            "ovr": prof["ovr"],
                            "played": 0,
                            "wins": 0,
                            "draws": 0,
                            "losses": 0,
                            "gf": 0,
                            "ga": 0,
                            "gd": 0,
                            "points": 0,
                            "recent": [],
                        }

                if state == "post" and h_score is not None and a_score is not None:
                    hk = h_prof["espnTeamId"] or h_prof["nameEn"]
                    ak = a_prof["espnTeamId"] or a_prof["nameEn"]
                    sh = standings_acc[hk]
                    sa = standings_acc[ak]
                    sh["played"] += 1
                    sa["played"] += 1
                    sh["gf"] += h_score
                    sh["ga"] += a_score
                    sh["gd"] = sh["gf"] - sh["ga"]
                    sa["gf"] += a_score
                    sa["ga"] += h_score
                    sa["gd"] = sa["gf"] - sa["ga"]
                    if h_score > a_score:
                        sh["wins"] += 1
                        sh["points"] += 3
                        sa["losses"] += 1
                        sh["recent"].append("W")
                        sa["recent"].append("L")
                    elif h_score < a_score:
                        sa["wins"] += 1
                        sa["points"] += 3
                        sh["losses"] += 1
                        sh["recent"].append("L")
                        sa["recent"].append("W")
                    else:
                        sh["draws"] += 1
                        sa["draws"] += 1
                        sh["points"] += 1
                        sa["points"] += 1
                        sh["recent"].append("D")
                        sa["recent"].append("D")

                comp_matches.append(
                    {
                        "id": mid,
                        "espnEventId": raw_eid,
                        "competitionId": slug,
                        "competitionName": comp_meta["name"],
                        "competitionShort": comp_meta["short"],
                        "kickoffUtc": dt_utc.isoformat(),
                        "dateBj": dt_bj.strftime("%Y-%m-%d"),
                        "timeBj": dt_bj.strftime("%H:%M"),
                        "venue": venue_name,
                        "status": state,
                        "statusLabel": status_label,
                        "hasTop5Club": bool(h_prof["isTop5"] or a_prof["isTop5"]),
                        "bothTop5Clubs": bool(h_prof["isTop5"] and a_prof["isTop5"]),
                        "home": h_prof,
                        "away": a_prof,
                        "homeScore": h_score,
                        "awayScore": a_score,
                        "euroOdds": euro_odds,
                        "oddsSource": odds_source,
                        "prediction": pred_obj,
                    }
                )

        comp_matches.sort(key=lambda m: (m["kickoffUtc"], m["id"]))
        all_matches.extend(comp_matches)

        st_rows = sorted(
            standings_acc.values(),
            key=lambda r: (-r["points"], -r["gd"], -r["gf"], -r["ovr"], r["nameZh"]),
        )
        for idx, r in enumerate(st_rows, start=1):
            r["rank"] = idx
            r["recent"] = r["recent"][-5:]
            if idx <= 8:
                r["zone"] = "直通16强"
                r["zoneTone"] = "emerald"
            elif idx <= 24:
                r["zone"] = "淘汰赛附加赛"
                r["zoneTone"] = "sky"
            else:
                r["zone"] = "淘汰区"
                r["zoneTone"] = "rose"

        comp_summaries[slug] = {
            "id": slug,
            "name": comp_meta["name"],
            "fullName": comp_meta["fullName"],
            "nameEn": comp_meta["nameEn"],
            "short": comp_meta["short"],
            "totalMatches": len(comp_matches),
            "completedCount": sum(1 for m in comp_matches if m["status"] == "post"),
            "upcomingCount": sum(1 for m in comp_matches if m["status"] == "pre"),
            "top5InvolvedCount": sum(1 for m in comp_matches if m["hasTop5Club"]),
            "standings": st_rows,
        }

    payload = {
        "generatedAt": now_iso,
        "basedOnCardMonth": latest_month,
        "totalMatches": len(all_matches),
        "completedCount": sum(1 for m in all_matches if m["status"] == "post"),
        "upcomingCount": sum(1 for m in all_matches if m["status"] == "pre"),
        "competitions": comp_summaries,
        "matches": all_matches,
        "prematchSnapshots": active_snapshots,
    }

    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    idx_file = OUTPUT_DIR / "index.json"
    if idx_file.exists():
        try:
            idx_data = json.loads(idx_file.read_text(encoding="utf-8"))
            if isinstance(idx_data, dict):
                idx_data["euroCupsGeneratedAt"] = now_iso
                idx_file.write_text(json.dumps(idx_data, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass

    size_kb = out_file.stat().st_size / 1024.0
    print(
        f"[EuroCups] Wrote {out_file} ({size_kb:.1f} KB) | "
        f"Total: {payload['totalMatches']} (Completed: {payload['completedCount']}, Upcoming: {payload['upcomingCount']})"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build UEFA Champions/Europa/Conference League dataset")
    parser.add_argument("--refresh", action="store_true", help="Refresh active European Cup scoreboards from ESPN")
    args = parser.parse_args()
    build_euro_cups_dataset(refresh=args.refresh)


if __name__ == "__main__":
    main()
