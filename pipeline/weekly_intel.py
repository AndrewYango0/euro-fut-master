#!/usr/bin/env python3
"""
EURO FUT MASTER - Weekly Injury, Suspension, Red/Yellow Card & Locker-Room Conflict Intelligence Engine

Captures weekly real-time updates across all 96 clubs in the European Top-5 Leagues:
1. Live Player Injuries & Expected Return Dates:
   - Transfermarkt Injured Players Detailed Tables (GB1, ES1, IT1, L1, FR1)
   - Official Fantasy Premier League API (bootstrap-static) for Premier League injury/doubtful % & bans
2. Full-Season Cumulative Yellow/Red Cards, Automatic Suspensions & 1-Card-Away Warnings:
   - Chronological match-by-match ESPN scoreboard discipline engine from August (season start) to target month
   - Official league suspension thresholds (5/10/15 YC rules +Serie A 5/10/14 + 2YC->RC & Straight RC bans)
3. Internal Squad / Dressing-Room Conflict & Coaching Pressure News:
   - Multi-query Google News RSS (Chinese & English) + ESPN League News JSON
   - Semantic classifier filtering out external referee/schedule noise and linking real internal rifts,
     dressing-room unrest, contract stand-offs, and manager pressure to Clubs, Coaches, and Players.
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import html
import json
import re
import shutil
import subprocess
import time
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

CURL_BIN = shutil.which("curl.exe") or shutil.which("curl")

TM_LEAGUES: dict[str, tuple[str, str]] = {
    "eng.1": ("premier-league", "GB1"),
    "esp.1": ("laliga", "ES1"),
    "ita.1": ("serie-a", "IT1"),
    "ger.1": ("bundesliga", "L1"),
    "fra.1": ("ligue-1", "FR1"),
}

# Exact Transfermarkt / FPL club name aliases -> normalized tokens or ESPN club name substrings
CLUB_ALIAS_MAP: dict[str, list[str]] = {
    "Arsenal": ["阿森纳", "枪手", "arsenal"],
    "Aston Villa": ["阿斯顿维拉", "维拉", "aston villa"],
    "AFC Bournemouth": ["伯恩茅斯", "bournemouth"],
    "Brentford": ["布伦特福德", "brentford"],
    "Brighton & Hove Albion": ["布莱顿", "brighton"],
    "Chelsea": ["切尔西", "蓝军", "chelsea"],
    "Crystal Palace": ["水晶宫", "crystal palace"],
    "Everton": ["埃弗顿", "太妃糖", "everton"],
    "Fulham": ["富勒姆", "fulham"],
    "Ipswich Town": ["伊普斯维奇", "ipswich"],
    "Leeds United": ["利兹联", "leeds"],
    "Leicester City": ["莱斯特城", "leicester"],
    "Liverpool": ["利物浦", "红军", "liverpool"],
    "Manchester City": ["曼城", "蓝月", "manchester city", "man city"],
    "Manchester United": ["曼联", "红魔", "manchester united", "man utd", "man united"],
    "Newcastle United": ["纽卡斯尔", "纽卡", "喜鹊", "newcastle"],
    "Nottingham Forest": ["诺丁汉森林", "森林", "nottingham forest", "nott'm forest"],
    "Southampton": ["南安普顿", "圣徒", "southampton"],
    "Sunderland": ["桑德兰", "黑猫", "sunderland"],
    "Burnley": ["伯恩利", "burnley"],
    "Hull City": ["赫尔城", "hull"],
    "Coventry City": ["考文垂", "coventry"],
    "Tottenham Hotspur": ["热刺", "托特纳姆热刺", "托特纳姆", "tottenham", "spurs"],
    "West Ham United": ["西汉姆联", "西汉姆", "铁锤帮", "west ham"],
    "Wolverhampton Wanderers": ["狼队", "伍尔弗汉普顿", "wolverhampton", "wolves"],
    # LaLiga
    "Real Madrid": ["皇马", "皇家马德里", "real madrid"],
    "Barcelona": ["巴萨", "巴塞罗那", "barcelona", "fc barcelona"],
    "Atlético Madrid": ["马竞", "马德里竞技", "atletico madrid", "atletico de madrid"],
    "Athletic Club": ["毕尔巴鄂", "毕尔巴鄂竞技", "毕巴", "athletic bilbao", "athletic club"],
    "Real Sociedad": ["皇家社会", "皇社", "real sociedad"],
    "Real Betis": ["皇家贝蒂斯", "贝蒂斯", "real betis"],
    "Villarreal": ["比利亚雷亚尔", "黄潜", "villarreal"],
    "Valencia": ["瓦伦西亚", "蝙蝠军团", "valencia"],
    "Sevilla": ["塞维利亚", "sevilla"],
    "Girona": ["赫罗纳", "吉罗纳", "girona"],
    "Celta Vigo": ["塞尔塔", "维戈塞尔塔", "celta vigo", "celta de vigo"],
    "Osasuna": ["奥萨苏纳", "osasuna"],
    "Mallorca": ["马略卡", "皇家马略卡", "mallorca", "rcd mallorca"],
    "Rayo Vallecano": ["巴列卡诺", "闪电", "rayo vallecano"],
    "Getafe": ["赫塔费", "赫塔菲", "getafe"],
    "Alavés": ["阿拉维斯", "alaves", "deportivo alaves"],
    "Espanyol": ["西班牙人", "espanyol", "rcd espanyol"],
    "Las Palmas": ["拉斯帕尔马斯", "las palmas"],
    "Leganés": ["莱加内斯", "leganes"],
    "Real Valladolid": ["巴拉多利德", "valladolid"],
    "Málaga": ["马拉加", "malaga"],
    "Real Oviedo": ["皇家奥维耶多", "奥维耶多", "oviedo"],
    "Levante": ["莱万特", "levante"],
    "Elche": ["埃尔切", "elche"],
    "Racing Santander": ["桑坦德竞技", "racing santander"],
    # Serie A
    "Internazionale": ["国米", "国际米兰", "inter milan", "internazionale", "inter"],
    "AC Milan": ["AC米兰", "米兰", "红黑军团", "ac milan"],
    "Juventus": ["尤文", "尤文图斯", "斑马军团", "juventus"],
    "Napoli": ["那不勒斯", "拿波里", "napoli"],
    "AS Roma": ["罗马", "红狼", "as roma", "roma"],
    "Lazio": ["拉齐奥", "蓝鹰", "lazio", "ss lazio"],
    "Atalanta": ["亚特兰大", "真蓝黑", "atalanta"],
    "Fiorentina": ["佛罗伦萨", "紫百合", "fiorentina", "acf fiorentina"],
    "Bologna": ["博洛尼亚", "bologna"],
    "Torino": ["都灵", "torino"],
    "Udinese": ["乌迪内斯", "udinese"],
    "Genoa": ["热那亚", "genoa"],
    "Como": ["科莫", "como", "como 1907"],
    "Parma": ["帕尔马", "parma"],
    "Cagliari": ["卡利亚里", "cagliari"],
    "Hellas Verona": ["维罗纳", "hellas verona", "verona"],
    "Lecce": ["莱切", "lecce"],
    "Empoli": ["恩波利", "empoli"],
    "Monza": ["蒙扎", "monza"],
    "Venezia": ["威尼斯", "venezia"],
    "Sassuolo": ["萨索洛", "sassuolo"],
    "Pisa": ["比萨", "pisa"],
    "Cremonese": ["克雷莫内塞", "克雷莫纳", "cremonese"],
    "Spezia": ["斯佩齐亚", "spezia"],
    # Bundesliga
    "Bayern Munich": ["拜仁", "拜仁慕尼黑", "bayern munich", "fc bayern", "bayern munchen"],
    "Borussia Dortmund": ["多特", "多特蒙德", "大黄蜂", "borussia dortmund", "dortmund"],
    "Bayer Leverkusen": ["勒沃库森", "药厂", "bayer 04 leverkusen", "bayer leverkusen", "leverkusen"],
    "RB Leipzig": ["莱比锡", "RB莱比锡", "莱比锡红牛", "rb leipzig", "leipzig"],
    "VfB Stuttgart": ["斯图加特", "vfb stuttgart", "stuttgart"],
    "Eintracht Frankfurt": ["法兰克福", "eintracht frankfurt", "frankfurt"],
    "SC Freiburg": ["弗赖堡", "弗莱堡", "sc freiburg", "freiburg"],
    "VfL Wolfsburg": ["沃尔夫斯堡", "狼堡", "vfl wolfsburg", "wolfsburg"],
    "Borussia Mönchengladbach": ["门兴", "门兴格拉德巴赫", "monchengladbach", "gladbach"],
    "TSG Hoffenheim": ["霍芬海姆", "霍村", "hoffenheim", "tsg 1899 hoffenheim"],
    "Werder Bremen": ["云达不莱梅", "不莱梅", "不来梅", "werder bremen", "bremen"],
    "Mainz": ["美因茨", "mainz", "1.fsv mainz 05", "mainz 05"],
    "FC Augsburg": ["奥格斯堡", "fc augsburg", "augsburg"],
    "1. FC Union Berlin": ["柏林联合", "union berlin"],
    "1. FC Heidenheim 1846": ["海登海姆", "heidenheim"],
    "FC St. Pauli": ["圣保利", "st. pauli", "st pauli"],
    "Holstein Kiel": ["基尔", "荷尔斯泰因基尔", "holstein kiel"],
    "VfL Bochum": ["波鸿", "bochum"],
    "1. FC Köln": ["科隆", "fc koln", "cologne"],
    "Hamburger SV": ["汉堡", "hamburger sv", "hamburg"],
    # Ligue 1
    "Paris Saint-Germain": ["巴黎圣日耳曼", "大巴黎", "巴黎", "paris saint-germain", "psg"],
    "Marseille": ["马赛", "olympique marseille", "marseille"],
    "AS Monaco": ["摩纳哥", "as monaco", "monaco"],
    "Lille": ["里尔", "losc lille", "lille"],
    "Lyon": ["里昂", "olympique lyon", "olympique lyonnais", "lyon"],
    "Nice": ["尼斯", "ogc nice", "nice"],
    "RC Lens": ["朗斯", "rc lens", "lens"],
    "Stade Rennais": ["雷恩", "stade rennais", "rennes"],
    "Brest": ["布雷斯特", "stade brestois", "brest"],
    "Strasbourg": ["斯特拉斯堡", "rc strasbourg", "strasbourg"],
    "Reims": ["兰斯", "stade reims", "reims"],
    "Toulouse": ["图卢兹", "fc toulouse", "toulouse"],
    "Nantes": ["南特", "fc nantes", "nantes"],
    "Montpellier": ["蒙彼利埃", "montpellier"],
    "Auxerre": ["欧塞尔", "aj auxerre", "auxerre"],
    "Angers": ["昂热", "angers sco", "angers"],
    "Saint-Étienne": ["圣埃蒂安", "as saint-etienne", "saint-etienne"],
    "Le Havre": ["勒阿弗尔", "le havre ac", "le havre"],
    "Paris FC": ["巴黎FC", "paris fc"],
    "Lorient": ["洛里昂", "fc lorient", "lorient"],
    "Metz": ["梅斯", "fc metz", "metz"],
}

# Comprehensive Football Medical Injury Dictionary (EN -> Idiomatic Chinese + Doubtful flag)
INJURY_ZH_EXACT: dict[str, tuple[str, bool]] = {
    "cruciate ligament tear": ("十字韧带撕裂", False),
    "cruciate ligament injury": ("十字韧带损伤", False),
    "cruciate ligament surgery": ("十字韧带手术恢复", False),
    "cruciate ligament rupture": ("十字韧带断裂", False),
    "hamstring injury": ("腿筋拉伤", False),
    "hamstring muscle injury": ("腿筋肌肉拉伤", False),
    "hamstring strain": ("腿筋轻微拉伤", True),
    "muscle injury": ("肌肉拉伤", False),
    "muscular problems": ("肌肉不适", True),
    "muscle tear": ("肌肉撕裂", False),
    "muscle fatigue": ("肌肉疲劳", True),
    "torn thigh muscle": ("大腿肌肉撕裂", False),
    "thigh problems": ("大腿不适", True),
    "ankle injury": ("脚踝伤势", False),
    "injury to the ankle": ("脚踝受伤", False),
    "ankle problems": ("脚踝不适", True),
    "ankle sprain": ("脚踝扭伤", False),
    "ankle surgery": ("脚踝手术恢复", False),
    "broken ankle": ("脚踝骨折", False),
    "syndesmotic ligament tear": ("踝关节韧带撕裂", False),
    "knee injury": ("膝盖伤势", False),
    "knee problems": ("膝盖不适", True),
    "knee surgery": ("膝盖手术恢复", False),
    "meniscus injury": ("半月板损伤", False),
    "meniscus tear": ("半月板撕裂", False),
    "arthroscopy": ("关节镜手术恢复", False),
    "calf injury": ("小腿拉伤", False),
    "calf problems": ("小腿肌肉不适", True),
    "calf muscle tear": ("小腿肌肉撕裂", False),
    "calf strain": ("小腿轻微拉伤", True),
    "achilles tendon rupture": ("跟腱断裂", False),
    "achilles tendon surgery": ("跟腱手术恢复", False),
    "achilles tendon irritation": ("跟腱发炎不适", True),
    "achilles tendon problems": ("跟腱不适", True),
    "adductor injury": ("内收肌拉伤", False),
    "adductor pain": ("内收肌疼痛", True),
    "torn muscle fiber in the adductor area": ("内收肌纤维撕裂", False),
    "groin injury": ("腹股沟拉伤", False),
    "groin problems": ("腹股沟不适", True),
    "groin strain": ("腹股沟轻微拉伤", True),
    "inguinal hernia": ("腹股沟疝气", False),
    "pubalgia": ("耻骨炎", False),
    "hip injury": ("臀部/髋部伤势", False),
    "hip flexor problems": ("髋屈肌不适", True),
    "hip bruise": ("髋部挫伤", True),
    "shoulder injury": ("肩部伤势", False),
    "acromioclavicular joint dislocation": ("肩锁关节脱位", False),
    "broken collarbone": ("锁骨骨折", False),
    "head injury": ("头部撞伤/脑震荡保护", True),
    "concussion": ("脑震荡协议保护", False),
    "foot injury": ("足部伤势", False),
    "broken foot": ("足部骨折", False),
    "metatarsal fracture": ("跖骨骨折", False),
    "toe injury": ("脚趾受伤", True),
    "heel injury": ("脚跟伤势", False),
    "shin injury": ("胫部伤势", False),
    "lower leg fracture": ("小腿骨折", False),
    "tibia and fibula fracture": ("胫腓骨骨折", False),
    "broken fibula": ("腓骨骨折", False),
    "femoral fracture": ("股骨骨折", False),
    "lumbar vertebra fracture": ("腰椎骨折", False),
    "stress reaction of the bone": ("骨骼应力性反应", False),
    "fatigue fracture": ("疲劳性应力骨折", False),
    "tendon rupture": ("肌腱断裂", False),
    "tendon tear": ("肌腱撕裂", False),
    "ligament injury": ("韧带损伤", False),
    "leg injury": ("腿部伤势", False),
    "back injury": ("背部伤势", False),
    "back problems": ("背部不适", True),
    "injury to abdominal muscles": ("腹肌拉伤", False),
    "appendicitis": ("阑尾炎手术恢复", False),
    "dental surgery": ("牙科手术休养", True),
    "ill": ("生病/流感不适", True),
    "illness": ("生病不适", True),
    "fitness": ("体能恢复训练中", True),
    "deficit in training": ("恢复性合练阶段", True),
    "knock": ("轻微硬伤撞击", True),
    "dead leg": ("大腿硬伤撞击", True),
    "strain": ("轻微肌肉拉伤", True),
    "bruise": ("挫伤瘀血", True),
    "unknown injury": ("伤情评估中", True),
}

# Chinese & English Star Player Nickname / Short Name supplements for conflict news matching
EXTRA_PLAYER_ALIASES_ZH: dict[str, list[str]] = {
    "bruno fernandes": ["布鲁诺", "B费", "布鲁诺·费尔南德斯"],
    "luke shaw": ["卢克·肖", "卢克肖"],
    "leny yoro": ["约罗"],
    "marcus rashford": ["拉什福德", "拉师傅"],
    "mohamed salah": ["萨拉赫", "法老"],
    "virgil van dijk": ["范戴克", "范迪克"],
    "trent alexander arnold": ["阿诺德"],
    "erling haaland": ["哈兰德"],
    "kevin de bruyne": ["德布劳内", "丁丁"],
    "phil foden": ["福登"],
    "cole palmer": ["帕尔默"],
    "enzo fernandez": ["恩佐"],
    "bukayo saka": ["萨卡"],
    "martin odegaard": ["厄德高"],
    "declan rice": ["赖斯"],
    "kylian mbappe": ["姆巴佩"],
    "vinicius junior": ["维尼修斯", "熊皇"],
    "jude bellingham": ["贝林厄姆", "贝林"],
    "lamine yamal": ["亚马尔"],
    "robert lewandowski": ["莱万", "莱万多夫斯基"],
    "pedri": ["佩德里"],
    "antoine griezmann": ["格列兹曼", "格子"],
    "julian alvarez": ["阿尔瓦雷斯", "小蜘蛛"],
    "lautaro martinez": ["劳塔罗"],
    "rafael leao": ["莱奥"],
    "theo hernandez": ["特奥"],
    "dusan vlahovic": ["弗拉霍维奇"],
    "khvicha kvaratskhelia": ["克瓦拉茨赫利亚", "K77"],
    "harry kane": ["凯恩", "哈里·凯恩"],
    "jamal musiala": ["穆西亚拉"],
    "joshua kimmich": ["基米希"],
    "leroy sane": ["萨内"],
    "florian wirtz": ["维尔茨"],
    "ousmane dembele": ["登贝莱"],
    "gianluigi donnarumma": ["多纳鲁马"],
    "achraf hakimi": ["阿什拉夫"],
    "bradley barcola": ["巴尔科拉"],
}


def norm_text(text: str | None) -> str:
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    stripped = (
        stripped.replace("ø", "o")
        .replace("Ø", "o")
        .replace("ß", "ss")
        .replace("ł", "l")
        .replace("Ł", "l")
    )
    return re.sub(r"[^a-z0-9]+", " ", stripped.lower()).strip()


def norm_club_key(name: str) -> str:
    n = norm_text(name)
    stop = {
        "fc",
        "afc",
        "cf",
        "sc",
        "ac",
        "as",
        "sv",
        "vfb",
        "vfl",
        "tsg",
        "ud",
        "cd",
        "rcd",
        "rc",
        "ogc",
        "osc",
        "losc",
        "aj",
        "sco",
        "fsv",
        "stade",
        "olympique",
        "deportivo",
        "calcio",
        "club",
        "de",
        "1",
        "04",
        "05",
        "29",
        "98",
        "1846",
        "1899",
        "1907",
        "1909",
    }
    toks = [t for t in n.split() if t not in stop]
    return " ".join(toks) if toks else n


def translate_injury_zh(raw_en: str) -> tuple[str, bool]:
    """Translates an English injury string into idiomatic Chinese and returns (zh_label, is_doubtful)."""
    cleaned = html.unescape(raw_en or "").strip()
    if not cleaned:
        return ("伤情评估中", True)
    low = cleaned.lower()
    if low in INJURY_ZH_EXACT:
        return INJURY_ZH_EXACT[low]

    # Pattern fallback for compound strings (e.g. FPL news "Hamstring injury - 75% chance of playing")
    for key, (zh, doubtful) in INJURY_ZH_EXACT.items():
        if key in low:
            return (zh, doubtful)

    if "cruciate" in low or "acl" in low:
        return ("十字韧带重伤", False)
    if "hamstring" in low:
        return ("腿筋伤势", "strain" in low or "tight" in low)
    if "knee" in low:
        return ("膝部伤势", "problem" in low or "knock" in low)
    if "ankle" in low:
        return ("踝关节伤势", "problem" in low or "knock" in low)
    if "groin" in low or "adductor" in low:
        return ("腹股沟/内收肌伤势", "pain" in low or "tight" in low)
    if "calf" in low:
        return ("小腿肌肉伤势", "tight" in low or "problem" in low)
    if "thigh" in low:
        return ("大腿肌肉伤势", "tight" in low or "problem" in low)
    if "achilles" in low:
        return ("跟腱伤势", False)
    if "shoulder" in low or "collarbone" in low:
        return ("肩部/锁骨伤势", False)
    if "back" in low or "spine" in low or "lumbar" in low:
        return ("腰背部伤势", True)
    if "foot" in low or "metatarsal" in low or "toe" in low:
        return ("足部伤势", False)
    if "hip" in low:
        return ("髋部伤势", True)
    if "head" in low or "concussion" in low or "face" in low or "nose" in low:
        return ("头部/面部伤势", True)
    if "ill" in low or "virus" in low or "flu" in low or "fever" in low:
        return ("生病/身体不适", True)
    if "knock" in low or "bruise" in low or "contusion" in low:
        return ("硬伤撞击", True)
    if "muscle" in low or "muscular" in low:
        return ("肌肉拉伤", "fatigue" in low or "tight" in low)
    if "fracture" in low or "broken" in low:
        return ("骨折重伤", False)
    if "ligament" in low:
        return ("韧带损伤", False)
    if "tendon" in low:
        return ("肌腱伤势", False)
    if "surgery" in low or "operation" in low:
        return ("术后康复期", False)
    if "fitness" in low or "rest" in low or "conditioning" in low:
        return ("体能恢复调整", True)
    if "personal" in low:
        return ("个人事务缺席", True)
    return (f"伤病缺阵 ({cleaned})", False)


def parse_tm_date(d_str: str) -> str:
    """Converts DD/MM/YYYY or similar Transfermarkt date into YYYY-MM-DD."""
    s = (d_str or "").strip()
    m = re.match(r"^(\d{2})/(\d{2})/(\d{4})$", s)
    if m:
        return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    m2 = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m2:
        return f"{m2.group(1)}-{m2.group(2)}-{m2.group(3)}"
    return ""


def fetch_url_text(url: str, timeout: int = 16, retries: int = 3) -> str:
    """Fetches UTF-8 text via curl with retry backoff and urllib fallback."""
    last_err: Exception | None = None
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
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
                        f"User-Agent: {ua}",
                        "-H",
                        "Accept-Language: zh-CN,zh;q=0.9,en;q=0.8",
                        url,
                    ],
                    capture_output=True,
                    timeout=timeout + 5,
                )
                if proc.returncode == 0 and proc.stdout:
                    return proc.stdout.decode("utf-8", errors="ignore")
                last_err = RuntimeError(f"curl exit {proc.returncode}")
            else:
                req = urllib.request.Request(url, headers={"User-Agent": ua})
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    return resp.read().decode("utf-8", errors="ignore")
        except Exception as err:
            last_err = err
        time.sleep(0.6 * (attempt + 1))
    raise RuntimeError(f"Failed fetching {url}: {last_err}")


def fetch_cached_text(url: str, cache_path: Path, refresh: bool = False, max_age_hours: float = 18.0) -> str:
    if cache_path.exists() and not refresh:
        age_h = (time.time() - cache_path.stat().st_mtime) / 3600.0
        if age_h <= max_age_hours:
            try:
                txt = cache_path.read_text(encoding="utf-8", errors="ignore")
                if txt:
                    return txt
            except Exception:
                pass
    try:
        txt = fetch_url_text(url)
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(txt, encoding="utf-8")
        return txt
    except Exception as err:
        if cache_path.exists():
            print(f"  [WARN] Live fetch failed ({err}), falling back to cached {cache_path.name}")
            return cache_path.read_text(encoding="utf-8", errors="ignore")
        raise


def fetch_transfermarkt_injuries(cache_dir: Path, refresh: bool = False) -> dict[str, list[dict[str, Any]]]:
    """Fetches real-time injured players for all 5 European leagues from Transfermarkt."""
    results: dict[str, list[dict[str, Any]]] = defaultdict(list)

    def pull_league(lid: str, slug: str, code: str) -> tuple[str, list[dict[str, Any]]]:
        url = f"https://www.transfermarkt.com/{slug}/verletztespieler/wettbewerb/{code}/plus/1"
        cpath = cache_dir / "weekly" / f"tm_injuries_{code}.html"
        rows_out: list[dict[str, Any]] = []
        try:
            page_html = fetch_cached_text(url, cpath, refresh=refresh)
            pages_to_parse = [page_html]
            # Check if Transfermarkt added a page 2+
            extra_pages = sorted(
                set(
                    int(p)
                    for p in re.findall(rf"verletztespieler/wettbewerb/{code}[^\"']*page/(\d+)", page_html)
                    if p.isdigit() and int(p) > 1
                )
            )[:3]
            for pno in extra_pages:
                purl = f"{url}/page/{pno}"
                pcache = cache_dir / "weekly" / f"tm_injuries_{code}_p{pno}.html"
                try:
                    pages_to_parse.append(fetch_cached_text(purl, pcache, refresh=refresh))
                except Exception:
                    pass

            for html_doc in pages_to_parse:
                for chunk in re.split(r'<tr class="(?:odd|even)">', html_doc)[1:]:
                    row = chunk.split("</tbody>")[0]
                    p_matches = re.findall(
                        r'class="hauptlink"[^>]*>\s*<a[^>]*title="([^"]+)"[^>]*>([^<]+)</a>',
                        row,
                        re.S,
                    )
                    if not p_matches:
                        continue
                    p_title, p_text = p_matches[0]
                    player_name = html.unescape(p_text.strip() or p_title.strip())

                    club_m = re.findall(
                        r'<a[^>]*title="([^"]+)"[^>]*><img[^>]*class="tiny_wappen"',
                        row,
                    )
                    club_name = html.unescape(club_m[0].strip()) if club_m else ""

                    inj_m = re.findall(r'<td class="links">([^<]*)</td>', row)
                    injury_en = html.unescape(inj_m[0].strip()) if inj_m else "Unknown injury"

                    zent = [
                        re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", z)).strip()
                        for z in re.findall(r'<td class="zentriert">([^<]*)</td>', row)
                    ]
                    age_vals = [int(z) for z in zent if z.isdigit() and 15 <= int(z) <= 45]
                    age = age_vals[0] if age_vals else 0
                    date_vals = [z for z in zent if re.match(r"^\d{2}/\d{2}/\d{4}$", z)]
                    since_iso = parse_tm_date(date_vals[0]) if len(date_vals) >= 1 else ""
                    until_iso = parse_tm_date(date_vals[1]) if len(date_vals) >= 2 else ""

                    zh_label, is_doubtful = translate_injury_zh(injury_en)
                    rows_out.append(
                        {
                            "playerName": player_name,
                            "clubName": club_name,
                            "age": age,
                            "injuryEn": injury_en,
                            "injuryZh": zh_label,
                            "isDoubtful": is_doubtful,
                            "since": since_iso,
                            "expectedReturn": until_iso,
                        }
                    )
        except Exception as err:
            print(f"  [WARN] Transfermarkt injuries fetch warning for {lid} ({code}): {err}")
        return lid, rows_out

    print("[Weekly Intel] Fetching live Top-5 Leagues injury reports (Transfermarkt)...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        futs = [pool.submit(pull_league, lid, slug, code) for lid, (slug, code) in TM_LEAGUES.items()]
        for f in concurrent.futures.as_completed(futs):
            lid, items = f.result()
            results[lid] = items
            print(f"  [Injuries {lid}] Captured {len(items)} active injured/recovering players.")
    return results


def fetch_fpl_intel(cache_dir: Path, refresh: bool = False) -> list[dict[str, Any]]:
    """Fetches official Premier League Fantasy bootstrap-static API for injury %, doubtful status, and official bans."""
    url = "https://fantasy.premierleague.com/api/bootstrap-static/"
    cpath = cache_dir / "weekly" / "fpl_bootstrap.json"
    out: list[dict[str, Any]] = []
    try:
        raw = fetch_cached_text(url, cpath, refresh=refresh)
        data = json.loads(raw)
        teams_map = {int(t["id"]): t.get("name", "") for t in data.get("teams", [])}
        for el in data.get("elements", []):
            status = el.get("status") or "a"
            news = (el.get("news") or "").strip()
            yc = int(el.get("yellow_cards") or 0)
            rc = int(el.get("red_cards") or 0)
            if status == "a" and not news and yc == 0 and rc == 0:
                continue
            first = (el.get("first_name") or "").strip()
            second = (el.get("second_name") or "").strip()
            web_name = (el.get("web_name") or "").strip()
            team_name = teams_map.get(int(el.get("team") or 0), "")
            chance = el.get("chance_of_playing_next_round")
            out.append(
                {
                    "fullName": f"{first} {second}".strip(),
                    "webName": web_name,
                    "clubName": team_name,
                    "status": status,  # 'i'=injured, 'd'=doubtful, 's'=suspended, 'u'=unavailable, 'a'=available
                    "news": news,
                    "chance": int(chance) if chance is not None else None,
                    "yellowCards": yc,
                    "redCards": rc,
                }
            )
        print(f"  [FPL Official] Synced {len(out)} Premier League availability & card records.")
    except Exception as err:
        print(f"  [WARN] FPL bootstrap sync skipped: {err}")
    return out


def compute_season_discipline(
    target_month: str,
    leagues: list[dict[str, Any]],
    fetch_scoreboard_fn: Any,
    refresh_latest: bool = False,
) -> dict[str, Any]:
    """
    Chronologically processes all completed league matches from season start (August) through `target_month`
    to compute each player's cumulative season yellow/red cards, active suspensions, and 1-yellow-away warnings.
    """
    yr_s, mo_s = target_month.split("-")
    yr, mo = int(yr_s), int(mo_s)
    season_start_year = yr if mo >= 8 else yr - 1

    # Generate all YYYY-MM from August of season_start_year up to target_month
    season_months: list[str] = []
    cur_y, cur_m = season_start_year, 8
    while f"{cur_y:04d}-{cur_m:02d}" <= target_month:
        season_months.append(f"{cur_y:04d}-{cur_m:02d}")
        cur_m += 1
        if cur_m > 12:
            cur_m = 1
            cur_y += 1

    by_athlete_id: dict[str, dict[str, Any]] = {}
    by_norm_name: dict[str, dict[str, Any]] = {}

    for lg in leagues:
        lid = lg["id"]
        seen_event_ids: set[str] = set()
        matches: list[dict[str, Any]] = []

        for idx, m_str in enumerate(season_months):
            yyyymm = m_str.replace("-", "")
            # Only force network refresh on the latest 1-2 months to keep weekly runs fast
            do_ref = refresh_latest and (idx >= len(season_months) - 1)
            try:
                sb = fetch_scoreboard_fn(lid, yyyymm, do_ref)
            except Exception as err:
                print(f"  [WARN] Scoreboard {lid} {yyyymm} skipped in season discipline: {err}")
                continue

            for ev in sb.get("events", []):
                eid = str(ev.get("id") or "")
                if not eid or eid in seen_event_ids:
                    continue
                ev_ym = (ev.get("date") or "")[:7]
                if ev_ym and ev_ym > target_month:
                    continue
                comp = (ev.get("competitions") or [{}])[0]
                if not comp.get("status", {}).get("type", {}).get("completed", False):
                    continue
                competitors = comp.get("competitors") or []
                if len(competitors) != 2:
                    continue
                seen_event_ids.add(eid)
                matches.append(
                    {
                        "eid": eid,
                        "date": (ev.get("date") or "")[:19],
                        "day": (ev.get("date") or "")[:10],
                        "teams": [f"{lid}_{c.get('team', {}).get('id')}" for c in competitors],
                        "details": comp.get("details") or [],
                    }
                )

        matches.sort(key=lambda x: (x["date"], x["eid"]))

        # Track match index per club and player card state machine
        club_match_count: dict[str, int] = defaultdict(int)
        # Keyed by athlete_id (or fallback name key)
        p_state: dict[str, dict[str, Any]] = {}

        def active_yc_thresholds(league_id: str, club_played: int) -> list[int]:
            if league_id == "eng.1":
                th = []
                if club_played <= 19:
                    th.append(5)
                if club_played <= 32:
                    th.append(10)
                th.append(15)
                return th
            if league_id == "ita.1":
                return [5, 10, 14, 17, 19]
            # esp.1, ger.1, fra.1 (LFP 5-yellow accumulation rule)
            return [5, 10, 15, 20]

        for m in matches:
            t0, t1 = m["teams"]
            club_match_count[t0] += 1
            club_match_count[t1] += 1
            m_day = m["day"]

            # Collect athletes involved in this match and their card counts
            involved_aids: set[str] = set()
            yc_in_m: dict[str, int] = defaultdict(int)
            rc_in_m: dict[str, int] = defaultdict(int)
            meta_in_m: dict[str, tuple[str, str]] = {}

            for det in m["details"]:
                aths = det.get("athletesInvolved") or []
                for a in aths:
                    aid = str(a.get("id") or "")
                    aname = (a.get("fullName") or a.get("displayName") or "").strip()
                    tid = f"{lid}_{det.get('team', {}).get('id') or a.get('team', {}).get('id') or ''}"
                    pkey = aid if aid else f"name:{lid}:{norm_text(aname)}"
                    if not pkey or pkey.endswith(":"):
                        continue
                    involved_aids.add(pkey)
                    if pkey not in meta_in_m and aname:
                        meta_in_m[pkey] = (aname, tid if tid in (t0, t1) else t0)

                if not aths:
                    continue
                a0 = aths[0]
                aid0 = str(a0.get("id") or "")
                aname0 = (a0.get("fullName") or a0.get("displayName") or "").strip()
                tid0 = f"{lid}_{det.get('team', {}).get('id') or a0.get('team', {}).get('id') or ''}"
                pkey0 = aid0 if aid0 else f"name:{lid}:{norm_text(aname0)}"
                if not pkey0 or pkey0.endswith(":"):
                    continue
                meta_in_m[pkey0] = (aname0, tid0 if tid0 in (t0, t1) else t0)
                if det.get("yellowCard"):
                    yc_in_m[pkey0] += 1
                if det.get("redCard"):
                    rc_in_m[pkey0] += 1

            # Step 1: Any player on t0 or t1 currently carrying ban_remaining > 0 who did NOT appear serves 1 match
            for pkey, st in p_state.items():
                if st["clubId"] in (t0, t1) and st["banRemaining"] > 0 and pkey not in involved_aids:
                    st["banRemaining"] = max(0, st["banRemaining"] - 1)
                    if st["banRemaining"] == 0:
                        st["banReason"] = ""

            # Step 2: Process new cards in this match
            for pkey in set(yc_in_m.keys()) | set(rc_in_m.keys()):
                aname, cid = meta_in_m.get(pkey, ("", t0))
                if pkey not in p_state:
                    p_state[pkey] = {
                        "aid": pkey if not pkey.startswith("name:") else "",
                        "normName": norm_text(aname),
                        "leagueId": lid,
                        "clubId": cid,
                        "seasonYellows": 0,
                        "seasonReds": 0,
                        "banRemaining": 0,
                        "banReason": "",
                        "lastCardDate": "",
                        "lastCardType": "",
                    }
                st = p_state[pkey]
                st["clubId"] = cid
                c_played = club_match_count[cid]
                yc = yc_in_m[pkey]
                rc = rc_in_m[pkey]

                if rc > 0 and yc >= 2:
                    # Second yellow -> Red card: 1-match ban, counts as red card (not toward 5-YC accumulation)
                    st["seasonReds"] += 1
                    st["banRemaining"] = max(st["banRemaining"], 1)
                    st["banReason"] = f"上轮两黄变一红停赛 ({m_day})"
                    st["lastCardDate"] = m_day
                    st["lastCardType"] = "2YC_RC"
                elif rc > 0:
                    # Straight red card
                    st["seasonReds"] += 1
                    if yc == 1:
                        st["seasonYellows"] += 1
                    st["banRemaining"] = max(st["banRemaining"], 1)
                    st["banReason"] = f"上轮直红停赛 ({m_day})"
                    st["lastCardDate"] = m_day
                    st["lastCardType"] = "RC"
                elif yc > 0:
                    st["seasonYellows"] += 1
                    st["lastCardDate"] = m_day
                    st["lastCardType"] = "YC"
                    thresholds = active_yc_thresholds(lid, c_played)
                    if st["seasonYellows"] in thresholds:
                        ban_len = 2 if (lid == "eng.1" and st["seasonYellows"] == 10) else 1
                        st["banRemaining"] = max(st["banRemaining"], ban_len)
                        st["banReason"] = f"累积 {st['seasonYellows']} 张黄牌自动停赛 ({m_day})"

        # Finalize next-ban distance & yellow warning for all tracked players in this league
        for pkey, st in p_state.items():
            c_played = club_match_count.get(st["clubId"], 15)
            # Determine next active threshold for upcoming match (c_played + 1)
            upcoming_th = active_yc_thresholds(lid, c_played + 1)
            higher = [t for t in upcoming_th if t > st["seasonYellows"]]
            next_th = higher[0] if higher else ((st["seasonYellows"] // 5 + 1) * 5)
            cards_to_ban = max(1, next_th - st["seasonYellows"])
            yellow_warn = (not st["banRemaining"]) and (cards_to_ban == 1) and (st["seasonYellows"] >= 4)

            rec = {
                "seasonYellows": st["seasonYellows"],
                "seasonReds": st["seasonReds"],
                "isSuspended": st["banRemaining"] > 0,
                "suspensionReason": st["banReason"] if st["banRemaining"] > 0 else "",
                "yellowWarning": yellow_warn,
                "cardsToBan": cards_to_ban,
                "nextBanThreshold": next_th,
                "lastCardDate": st["lastCardDate"],
                "lastCardType": st["lastCardType"],
            }
            if st["aid"]:
                by_athlete_id[f"{lid}_{st['aid']}"] = rec
            if st["normName"]:
                by_norm_name[f"{lid}_{st['normName']}"] = rec

    return {"byAthleteId": by_athlete_id, "byNormName": by_norm_name}


# False-positive patterns to strictly reject from internal conflict classification
CONFLICT_REJECT_PATTERNS = [
    "判罚",
    "裁判",
    "主裁",
    "边裁",
    "点球",
    "越位",
    "手球",
    "var",
    "转播权",
    "转播费",
    "推迟开球",
    "仓促开赛",
    "未保护球员",
    "赛程安排",
    "开球时间",
    "填不满",
    "名人堂",
    "回忆",
    "昔日",
    "十年前",
    "多年前",
    "当年",
    "自传",
    "旧将回忆",
    "印尼",
    "中超",
    "泰超",
    "沙特联",
    "土超",
    "荷甲",
    "苏超",
    "巴甲",
    "美职联",
    "特温特",
    "前进之鹰",
    "费内巴切",
    "加拉塔萨雷",
    "西班牙内讧",
    "国家队内讧",
    "国家队更衣室",
    "visits bayer leverkusen dressing room",
    "referee",
    "var decision",
    "penalty decision",
    "offside",
    "broadcaster",
    "kick-off time",
    "years ago",
    "former",
    "memoir",
]

# Positive support patterns (avoid mislabeling "players back manager" as conflict)
POSITIVE_HARMONY_PATTERNS = [
    "球员们也支持他",
    "全力支持主帅",
    "更衣室团结",
    "更衣室气氛融洽",
    "力挺主帅",
    "full backing",
    "players back",
    "united dressing room",
]

CONFLICT_RULES: list[tuple[str, str, str, list[str]]] = [
    # (category, categoryLabel, severity, keywords)
    (
        "coach_player",
        "将帅矛盾",
        "conflict",
        [
            "将帅不和",
            "将帅失和",
            "将帅矛盾",
            "更衣室险冲突",
            "更衣室冲突",
            "激烈争吵",
            "发生争执",
            "公开决裂",
            "彻底决裂",
            "罢训",
            "拒绝替补",
            "拒绝出场",
            "内部停赛",
            "内部处罚",
            "逐出大名单",
            "bust-up",
            "training ground row",
            "furious row",
            "frozen out",
            "publicly slammed",
            "clash with manager",
        ],
    ),
    (
        "dressing_room",
        "更衣室暗流",
        "tension",
        [
            "更衣室失控",
            "更衣室分裂",
            "更衣室危机",
            "更衣室矛盾",
            "队内矛盾",
            "内讧",
            "更衣室检讨",
            "半场暴怒",
            "更衣室暴怒",
            "更衣室愤怒",
            "更衣室不满",
            "队友不满",
            "失去更衣室",
            "lost the dressing room",
            "dressing room unrest",
            "dressing room rift",
            "dressing room tensions",
            "squad unrest",
            "dressing room fallout",
        ],
    ),
    (
        "contract_transfer",
        "去留/雪藏风波",
        "rumor",
        [
            "遭雪藏",
            "被雪藏",
            "遭到弃用",
            "不满出场时间",
            "不满替补",
            "续约僵局",
            "拒绝续约",
            "要求离队",
            "申请转会",
            "冬窗离队",
            "关系紧张",
            "unhappy with playing time",
            "contract standoff",
            "wants to leave",
            "dropped from squad",
        ],
    ),
    (
        "board_sack",
        "帅位与高层危机",
        "tension",
        [
            "官方：主帅",
            "正式下课",
            "官宣下课",
            "必下课",
            "恐下课",
            "面临下课",
            "下课危机",
            "帅位告急",
            "帅位动摇",
            "最后通牒",
            "解雇主帅",
            "换帅",
            "高层不满",
            "高层矛盾",
            "sacked",
            "facing the sack",
            "on the brink",
            "board ultimatum",
            "under huge pressure",
            "managerial crisis",
        ],
    ),
]


def parse_rss_date(pub_str: str) -> str:
    if not pub_str:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        dt = parsedate_to_datetime(pub_str)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        m = re.search(r"(202\d-\d{2}-\d{2})", pub_str)
        return m.group(1) if m else datetime.now(timezone.utc).strftime("%Y-%m-%d")


def classify_conflict_headline(title: str) -> tuple[str, str, str] | None:
    """Returns (category, categoryLabel, severity) if headline reflects real internal club friction, else None."""
    low = title.lower()
    if any(pat in low for pat in CONFLICT_REJECT_PATTERNS):
        return None
    if any(pat in low for pat in POSITIVE_HARMONY_PATTERNS):
        return None

    for cat, label, sev, keywords in CONFLICT_RULES:
        for kw in keywords:
            if kw.lower() in low:
                # Elevate official sacking to 'conflict'
                if cat == "board_sack" and any(x in low for x in ("官方：", "正式下课", "官宣下课", "解雇", "sacked")):
                    return (cat, "主帅下课/换帅风暴", "conflict")
                return (cat, label, sev)

    # Secondary check: "更衣室" + negative emotion word
    if ("更衣室" in low or "dressing room" in low) and any(
        w in low for w in ("冲突", "矛盾", "危机", "暴怒", "愤怒", "裂痕", "质疑", "检讨", "紧张", "失望", "rift", "anger", "row", "crisis")
    ):
        return ("dressing_room", "更衣室动态预警", "rumor")

    return None


def fetch_locker_room_conflicts(
    clubs_all: list[dict[str, Any]],
    coaches_reg: dict[str, Any],
    cards_by_club: dict[str, list[dict[str, Any]]],
    cache_dir: Path,
    refresh: bool = False,
) -> dict[str, list[dict[str, Any]]]:
    """
    Scrapes weekly Chinese & English Google News RSS + ESPN Soccer News across all 5 leagues,
    classifies genuine internal club/coach/player conflicts, and maps them to clubs & involved players.
    """
    # Build club keyword matcher
    club_Matchers: list[tuple[dict[str, Any], list[str], list[str]]] = []
    for club in clubs_all:
        cname = club["name"]
        czh = club["nameZh"]
        reg = coaches_reg.get(cname, {})
        coach_en = (reg.get("coach") or "").strip()
        coach_zh = (reg.get("coachZh") or "").strip()

        zh_terms = {czh}
        en_terms = {cname.lower()}
        for k, aliases in CLUB_ALIAS_MAP.items():
            if k.lower() in cname.lower() or cname.lower() in k.lower() or czh in aliases:
                for al in aliases:
                    if re.search(r"[\u4e00-\u9fff]", al):
                        zh_terms.add(al)
                    else:
                        en_terms.add(al.lower())

        if coach_zh and len(coach_zh) >= 2:
            zh_terms.add(coach_zh)
            # Also add surname after '·' if >= 3 chars (e.g. 波切蒂诺, 阿尔特塔, 穆里尼奥)
            if "·" in coach_zh:
                last_zh = coach_zh.split("·")[-1]
                if len(last_zh) >= 3:
                    zh_terms.add(last_zh)
        if coach_en and len(coach_en) >= 5:
            en_terms.add(coach_en.lower())
            last_en = coach_en.split()[-1].lower()
            if len(last_en) >= 5:
                en_terms.add(last_en)

        club_Matchers.append(
            (
                club,
                sorted([t for t in zh_terms if len(t) >= 2], key=len, reverse=True),
                sorted([t for t in en_terms if len(t) >= 4], key=len, reverse=True),
            )
        )

    rss_queries: list[tuple[str, str]] = [
        (
            "zh_core_rift",
            '("更衣室" OR "内讧" OR "将帅" OR "决裂" OR "罢训" OR "雪藏" OR "队内矛盾") (英超 OR 西甲 OR 意甲 OR 德甲 OR 法甲) when:14d',
        ),
        (
            "zh_sack_crisis",
            '("下课" OR "帅位" OR "换帅" OR "高层矛盾" OR "解雇") (英超 OR 西甲 OR 意甲 OR 德甲 OR 法甲) when:14d',
        ),
        (
            "zh_big_clubs_1",
            '("曼联" OR "切尔西" OR "曼城" OR "利物浦" OR "阿森纳" OR "热刺") ("更衣室" OR "矛盾" OR "冲突" OR "下课" OR "雪藏") when:14d',
        ),
        (
            "zh_big_clubs_2",
            '("皇马" OR "巴萨" OR "马竞" OR "拜仁" OR "多特" OR "巴黎" OR "国米" OR "米兰" OR "尤文") ("更衣室" OR "矛盾" OR "冲突" OR "下课" OR "内讧") when:14d',
        ),
        (
            "en_rift",
            '("dressing room" OR "bust-up" OR "fallout" OR "rift" OR "frozen out") ("Premier League" OR "La Liga" OR "Serie A" OR "Bundesliga" OR "Ligue 1") when:14d',
        ),
        (
            "en_sack",
            '("facing the sack" OR "under pressure" OR "ultimatum" OR "dressing room unrest") ("Premier League" OR "La Liga" OR "Serie A" OR "Bundesliga" OR "Ligue 1") when:14d',
        ),
    ]

    raw_articles: list[dict[str, str]] = []

    def pull_gnews(tag: str, q: str) -> list[dict[str, str]]:
        is_zh = tag.startswith("zh_")
        hl = "hl=zh-CN&gl=CN&ceid=CN:zh-Hans" if is_zh else "hl=en-GB&gl=GB&ceid=GB:en"
        url = f"https://news.google.com/rss/search?q={urllib.parse.quote(q)}&{hl}"
        cpath = cache_dir / "weekly" / f"gnews_{tag}.xml"
        items_out: list[dict[str, str]] = []
        try:
            xml_txt = fetch_cached_text(url, cpath, refresh=refresh, max_age_hours=12.0)
            root = ET.fromstring(xml_txt)
            for it in root.findall(".//item")[:45]:
                raw_title = html.unescape(it.findtext("title") or "").strip()
                link = (it.findtext("link") or "").strip()
                pub = parse_rss_date(it.findtext("pubDate") or "")
                src_el = it.find("source")
                source = (src_el.text or "").strip() if src_el is not None else ""
                # Strip trailing " - SourceName" from Google News title
                clean_title = raw_title
                if " - " in raw_title:
                    parts = raw_title.rsplit(" - ", 1)
                    if not source:
                        source = parts[1].strip()
                    clean_title = parts[0].strip()
                clean_title = re.sub(r"_足球新闻$", "", clean_title).strip()
                if clean_title:
                    items_out.append(
                        {
                            "title": clean_title,
                            "source": source or ("体育资讯" if is_zh else "Football News"),
                            "date": pub,
                            "url": link,
                            "lang": "zh" if is_zh else "en",
                        }
                    )
        except Exception as err:
            print(f"  [WARN] Google News RSS ({tag}) fetch warning: {err}")
        return items_out

    def pull_espn_news(lid: str) -> list[dict[str, str]]:
        url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lid}/news?limit=35"
        cpath = cache_dir / "weekly" / f"espn_news_{lid}.json"
        items_out: list[dict[str, str]] = []
        try:
            txt = fetch_cached_text(url, cpath, refresh=refresh, max_age_hours=12.0)
            data = json.loads(txt)
            for art in data.get("articles", []):
                hl_txt = (art.get("headline") or "").strip()
                desc = (art.get("description") or "").strip()
                pub = (art.get("published") or "")[:10]
                href = ((art.get("links") or {}).get("web") or {}).get("href") or ""
                if hl_txt:
                    items_out.append(
                        {
                            "title": hl_txt,
                            "desc": desc,
                            "source": "ESPN",
                            "date": pub or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                            "url": href,
                            "lang": "en",
                        }
                    )
        except Exception:
            pass
        return items_out

    print("[Weekly Intel] Scanning locker-room conflict & coaching pressure feeds across Top-5 Leagues...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(pull_gnews, tag, q) for tag, q in rss_queries]
        futs.extend(pool.submit(pull_espn_news, lid) for lid in TM_LEAGUES.keys())
        for f in concurrent.futures.as_completed(futs):
            raw_articles.extend(f.result())

    club_conflicts: dict[str, list[dict[str, Any]]] = defaultdict(list)

    # Sort articles so Chinese headlines & newer dates come first
    raw_articles.sort(key=lambda a: (1 if a.get("lang") == "zh" else 0, a.get("date", "")), reverse=True)

    for art in raw_articles:
        title = art["title"]
        combined_text = f"{title} {art.get('desc', '')}".strip()
        classified = classify_conflict_headline(combined_text)
        if not classified:
            continue
        cat, cat_label, severity = classified
        low_text = combined_text.lower()

        # Match which club(s) this headline belongs to
        matched_entries: list[tuple[dict[str, Any], bool, bool, int]] = []
        for club, zh_terms, en_terms in club_Matchers:
            reg = coaches_reg.get(club["name"], {})
            c_zh = (reg.get("coachZh") or "").strip()
            c_en = (reg.get("coach") or "").strip().lower()
            coach_tokens = [t for t in [c_zh, c_zh.split("·")[-1] if "·" in c_zh else ""] if len(t) >= 2]
            coach_en_tokens = [t for t in [c_en, c_en.split()[-1] if c_en else ""] if len(t) >= 5]

            coach_hit = any(ct in combined_text for ct in coach_tokens) or any(
                re.search(rf"\b{re.escape(cet)}\b", low_text) for cet in coach_en_tokens
            )

            hit_term = ""
            hit_pos = 99999
            for zt in zh_terms:
                idx_pos = combined_text.find(zt)
                if idx_pos != -1:
                    if zt == "米兰" and "国际米兰" in combined_text and "AC米兰" not in combined_text:
                        continue
                    if zt == "巴黎" and "巴黎FC" in combined_text and club["name"] == "Paris Saint-Germain":
                        continue
                    hit_term = zt
                    hit_pos = min(hit_pos, idx_pos)
                    break
            if not hit_term:
                for et in en_terms:
                    m_et = re.search(rf"\b{re.escape(et)}\b", low_text)
                    if m_et:
                        hit_term = et
                        hit_pos = min(hit_pos, m_et.start())
                        break

            if hit_term:
                # Check if this club only appears as an opponent ("迎战X", "对阵X", "负X", "against X")
                is_opponent_only = False
                if not coach_hit:
                    opp_pat_zh = rf"(?:迎战|对阵|客战|主场战|挑战|面对|负于|负|不敌)\s*{re.escape(hit_term)}"
                    opp_pat_en = rf"(?:against|vs\.?|versus|after|post-|face|facing)\s+{re.escape(hit_term.lower())}"
                    if re.search(opp_pat_zh, combined_text) or re.search(opp_pat_en, low_text):
                        # Only mark opponent-only if club name does not directly precede conflict words
                        subj_pat = rf"{re.escape(hit_term)}(?:更衣室|内讧|主帅|官方|换帅|解雇|矛盾|内部)"
                        if not re.search(subj_pat, combined_text):
                            is_opponent_only = True

                matched_entries.append((club, coach_hit, is_opponent_only, hit_pos))

        if not matched_entries:
            continue

        # Disambiguate multi-club match previews: prefer non-opponent club or club whose coach is explicitly named
        non_opp = [e for e in matched_entries if not e[2]]
        if non_opp:
            matched_entries = non_opp
        else:
            continue

        coach_named = [e for e in matched_entries if e[1]]
        if coach_named:
            matched_entries = coach_named

        if len(matched_entries) > 1:
            # Keep only the primary subject club (earliest appearance in headline)
            matched_entries.sort(key=lambda x: x[3])
            matched_entries = [matched_entries[0]]

        matched_clubs = [e[0] for e in matched_entries]

        for club in matched_clubs:
            cid = club["id"]
            existing = club_conflicts[cid]
            # Deduplicate similar headlines on the same club
            norm_chars = set(re.findall(r"[\u4e00-\u9fff]|[a-z]{3,}", title.lower()))
            is_dup = False
            for ex in existing:
                ex_chars = set(re.findall(r"[\u4e00-\u9fff]|[a-z]{3,}", ex["title"].lower()))
                if norm_chars and ex_chars:
                    overlap = len(norm_chars & ex_chars) / max(1, min(len(norm_chars), len(ex_chars)))
                    if overlap >= 0.62:
                        is_dup = True
                        break
            if is_dup or len(existing) >= 4:
                continue

            # Detect involved players on this club's roster
            involved_card_ids: list[str] = []
            involved_names: list[str] = []
            for pcard in cards_by_club.get(cid, []):
                if pcard.get("role") != "player":
                    continue
                p_tokens: list[str] = []
                if pcard.get("nameZh"):
                    p_tokens.append(pcard["nameZh"])
                    if "·" in pcard["nameZh"]:
                        tail = pcard["nameZh"].split("·")[-1]
                        if len(tail) >= 2:
                            p_tokens.append(tail)
                nk = norm_text(pcard.get("name"))
                for alias in EXTRA_PLAYER_ALIASES_ZH.get(nk, []):
                    p_tokens.append(alias)
                last_en = (pcard.get("shortName") or "").split()[-1]
                if len(last_en) >= 5:
                    p_tokens.append(last_en)

                if any(
                    (tok in combined_text if re.search(r"[\u4e00-\u9fff]", tok) else re.search(rf"\b{re.escape(tok.lower())}\b", low_text))
                    for tok in p_tokens
                    if tok
                ):
                    involved_card_ids.append(pcard["id"])
                    involved_names.append(pcard.get("nameZh") or pcard.get("shortName") or pcard["name"])

            news_id = hashlib.md5(f"{cid}:{title}".encode("utf-8")).hexdigest()[:10]
            existing.append(
                {
                    "id": news_id,
                    "title": title,
                    "category": cat,
                    "categoryLabel": cat_label,
                    "severity": severity,
                    "source": art["source"],
                    "date": art["date"],
                    "url": art["url"],
                    "involvedCardIds": involved_card_ids,
                    "involvedNames": involved_names,
                }
            )

    flagged_clubs = sum(1 for v in club_conflicts.values() if v)
    total_news = sum(len(v) for v in club_conflicts.values())
    print(f"  [Conflict Radar] Identified {total_news} verified internal friction/pressure items across {flagged_clubs} clubs.")
    return club_conflicts


def match_club_id(raw_club_name: str, league_clubs: list[dict[str, Any]]) -> str | None:
    """Matches a Transfermarkt or FPL club name to our club['id'] within the same league."""
    if not raw_club_name:
        return None
    target_norm = norm_club_key(raw_club_name)
    raw_low = raw_club_name.lower()

    best_id: str | None = None
    best_score = 0
    for c in league_clubs:
        cn_low = c["name"].lower()
        ck = norm_club_key(c["name"])
        score = 0
        if cn_low == raw_low or ck == target_norm:
            score = 100
        elif ck and target_norm and (ck in target_norm or target_norm in ck):
            score = 80
        else:
            # Check alias map
            for canonical, aliases in CLUB_ALIAS_MAP.items():
                if canonical.lower() in cn_low or cn_low in canonical.lower():
                    if any(al in raw_low or raw_low in al for al in aliases if not re.search(r"[\u4e00-\u9fff]", al)):
                        score = 90
                        break
            if score == 0:
                t_set = set(target_norm.split())
                c_set = set(ck.split())
                inter = t_set & c_set
                if inter:
                    score = 50 + len(inter) * 10
        if score > best_score:
            best_score = score
            best_id = c["id"]
    return best_id if best_score >= 50 else None


def match_player_card(
    player_name: str,
    age: int,
    club_id: str | None,
    cards_by_club: dict[str, list[dict[str, Any]]],
    league_players: list[dict[str, Any]],
    web_name: str = "",
) -> dict[str, Any] | None:
    """Matches an external injury/FPL player entry to our squad FutCard."""
    target_nk = norm_text(player_name)
    web_nk = norm_text(web_name)
    if not target_nk and not web_nk:
        return None

    pool = list(cards_by_club.get(club_id, [])) if club_id else []
    pools_to_try = [pool, league_players] if pool else [league_players]

    for cand_pool in pools_to_try:
        best: dict[str, Any] | None = None
        best_score = 0
        t_toks = target_nk.split()
        t_last = t_toks[-1] if t_toks else ""

        for c in cand_pool:
            if c.get("role") != "player":
                continue
            cnk = norm_text(c["name"])
            snk = norm_text(c["shortName"])
            sc = 0
            if target_nk and (cnk == target_nk or snk == target_nk):
                sc = 100
            elif web_nk and (cnk == web_nk or snk == web_nk):
                sc = 95
            elif target_nk and len(target_nk) >= 5 and (target_nk in cnk or cnk in target_nk):
                sc = 84
            elif web_nk and len(web_nk) >= 5 and (web_nk in cnk or web_nk == snk.split()[-1]):
                sc = 80
            elif t_last and len(t_last) >= 4:
                c_toks = cnk.split()
                if t_last in c_toks or (snk and t_last == snk.split()[-1]):
                    age_ok = (not age) or abs(int(c.get("age") or 24) - age) <= 2
                    first_ok = (len(t_toks) == 1) or (c_toks and c_toks[0][:2] == t_toks[0][:2])
                    if age_ok and first_ok:
                        sc = 74
            if sc > best_score:
                best_score = sc
                best = c
        if best and best_score >= 74:
            return best
    return None


SEVERITY_RANK = {"none": 0, "rumor": 1, "tension": 2, "conflict": 3}


def enrich_dataset_with_weekly_intel(
    cards: list[dict[str, Any]],
    club_summaries: list[dict[str, Any]],
    league_clubs: dict[str, list[dict[str, Any]]],
    coaches_reg: dict[str, Any],
    target_month: str,
    leagues: list[dict[str, Any]],
    cache_dir: Path,
    fetch_scoreboard_fn: Any,
    refresh: bool = False,
) -> dict[str, Any]:
    """
    Enriches all FutCards (players + coaches) and ClubSummaries in-place with weekly
    injury, cumulative yellow/red cards, suspension status, and locker-room conflict intelligence,
    and returns dataset-level WeeklyIntelMeta.
    """
    now_utc = datetime.now(timezone.utc)
    iso_year, iso_week, _ = now_utc.isocalendar()
    synced_at = now_utc.isoformat()

    cards_by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    players_by_league: dict[str, list[dict[str, Any]]] = defaultdict(list)
    card_by_id: dict[str, dict[str, Any]] = {}

    for c in cards:
        card_by_id[c["id"]] = c
        cards_by_club[c["clubId"]].append(c)
        if c["role"] == "player":
            players_by_league[c["leagueId"]].append(c)

    # 1. Compute full-season cumulative yellow/red cards, suspensions, and 1-yellow warnings
    disc_data = compute_season_discipline(
        target_month=target_month,
        leagues=leagues,
        fetch_scoreboard_fn=fetch_scoreboard_fn,
        refresh_latest=refresh,
    )
    disc_by_aid = disc_data["byAthleteId"]
    disc_by_name = disc_data["byNormName"]

    # 2. Fetch live injuries across all 5 leagues (Transfermarkt) + Premier League official FPL feed
    tm_injuries = fetch_transfermarkt_injuries(cache_dir=cache_dir, refresh=refresh)
    fpl_records = fetch_fpl_intel(cache_dir=cache_dir, refresh=refresh)

    # Map matched injuries & FPL statuses onto card IDs
    injury_map: dict[str, dict[str, Any]] = {}
    fpl_map: dict[str, dict[str, Any]] = {}

    for lid, items in tm_injuries.items():
        l_clubs = league_clubs.get(lid, [])
        l_players = players_by_league.get(lid, [])
        for it in items:
            cid = match_club_id(it["clubName"], l_clubs)
            matched = match_player_card(it["playerName"], it["age"], cid, cards_by_club, l_players)
            if matched:
                injury_map[matched["id"]] = it

    eng_clubs = league_clubs.get("eng.1", [])
    eng_players = players_by_league.get("eng.1", [])
    for frec in fpl_records:
        cid = match_club_id(frec["clubName"], eng_clubs)
        matched = match_player_card(
            frec["fullName"],
            0,
            cid,
            cards_by_club,
            eng_players,
            web_name=frec["webName"],
        )
        if matched:
            fpl_map[matched["id"]] = frec

    # 3. Fetch locker-room conflict & coaching pressure news across all 96 clubs
    all_clubs_flat = [c for clist in league_clubs.values() for c in clist]
    club_conflicts = fetch_locker_room_conflicts(
        clubs_all=all_clubs_flat,
        coaches_reg=coaches_reg,
        cards_by_club=cards_by_club,
        cache_dir=cache_dir,
        refresh=refresh,
    )

    # Index player-specific conflict mentions
    player_conflicts: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for cid, news_list in club_conflicts.items():
        for n in news_list:
            for pid in n.get("involvedCardIds", []):
                player_conflicts[pid].append(n)

    # 4. Apply weekly intelligence to every Player Card
    total_injured = 0
    total_doubtful = 0
    total_suspended = 0
    total_yellow_warn = 0

    club_rollups: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "injured": 0,
            "doubtful": 0,
            "suspended": 0,
            "yellowWarn": 0,
            "seasonYC": 0,
            "seasonRC": 0,
        }
    )

    for c in cards:
        if c["role"] != "player":
            continue
        cid = c["clubId"]
        lid = c["leagueId"]
        # Extract ESPN athlete id from card id "p_{lid}_{aid}"
        raw_aid = ""
        prefix = f"p_{lid}_"
        if c["id"].startswith(prefix):
            tail = c["id"][len(prefix):]
            if tail.isdigit():
                raw_aid = tail

        disc = (
            (disc_by_aid.get(f"{lid}_{raw_aid}") if raw_aid else None)
            or disc_by_name.get(f"{lid}_{norm_text(c['name'])}")
            or {
                "seasonYellows": int((c.get("playerStats") or {}).get("yellowCards") or 0),
                "seasonReds": int((c.get("playerStats") or {}).get("redCards") or 0),
                "isSuspended": False,
                "suspensionReason": "",
                "yellowWarning": False,
                "cardsToBan": 5,
                "nextBanThreshold": 5,
                "lastCardDate": "",
                "lastCardType": "",
            }
        )

        season_yc = int(disc["seasonYellows"])
        season_rc = int(disc["seasonReds"])
        is_susp = bool(disc["isSuspended"])
        susp_reason = disc["suspensionReason"]
        yellow_warn = bool(disc["yellowWarning"])
        cards_to_ban = int(disc["cardsToBan"])
        next_thresh = int(disc["nextBanThreshold"])

        # Cross-verify Premier League cards & official FA bans with FPL
        fpl = fpl_map.get(c["id"])
        if fpl:
            season_yc = max(season_yc, int(fpl.get("yellowCards") or 0))
            season_rc = max(season_rc, int(fpl.get("redCards") or 0))
            if fpl["status"] == "s":
                is_susp = True
                if not susp_reason:
                    susp_reason = f"英超官方纪律停赛 ({fpl['news'] or '本轮禁赛'})"
            elif fpl["status"] == "a" and not fpl["news"] and is_susp:
                # Official FPL confirms suspension already served (e.g. served in midweek domestic cup)
                is_susp = False
                susp_reason = ""
            # Re-evaluate yellow warning if FPL had an August yellow card
            if not is_susp and season_yc in (4, 9):
                yellow_warn = True
                next_thresh = 5 if season_yc == 4 else 10
                cards_to_ban = 1

        # Evaluate injury & doubtful status
        tm_inj = injury_map.get(c["id"])
        availability = "available"
        inj_zh = ""
        inj_en = ""
        inj_since = ""
        exp_return = ""
        play_chance: int | None = None

        if tm_inj:
            inj_zh = tm_inj["injuryZh"]
            inj_en = tm_inj["injuryEn"]
            inj_since = tm_inj["since"]
            exp_return = tm_inj["expectedReturn"]
            availability = "doubtful" if tm_inj["isDoubtful"] else "injured"
            play_chance = 50 if availability == "doubtful" else 0

        if fpl and fpl["status"] in ("i", "d"):
            if fpl["news"]:
                fpl_zh, _ = translate_injury_zh(fpl["news"])
                if not inj_zh or inj_zh == "伤情评估中":
                    inj_zh = fpl_zh
                    inj_en = fpl["news"]
            elif not inj_zh:
                inj_zh = "伤病缺阵" if fpl["status"] == "i" else "赛前体能评估"
            if fpl["chance"] is not None:
                play_chance = fpl["chance"]
            if not tm_inj:
                availability = "injured" if fpl["status"] == "i" else "doubtful"
            elif fpl["status"] == "i":
                availability = "injured"

        if is_susp and availability == "available":
            availability = "suspended"

        # Player conflict involvement
        p_news = [
            {k: v for k, v in item.items() if k != "involvedCardIds"}
            for item in player_conflicts.get(c["id"], [])
        ]
        p_sev = "none"
        for item in p_news:
            if SEVERITY_RANK[item["severity"]] > SEVERITY_RANK[p_sev]:
                p_sev = item["severity"]

        # Determine concise card-face statusBadge (highest priority first)
        status_badge = ""
        if availability == "injured":
            status_badge = f"伤缺·{inj_zh[:4]}" if inj_zh else "伤病缺阵"
        elif is_susp:
            status_badge = "红牌停赛" if "红" in susp_reason else f"{season_yc}黄停赛"
        elif availability == "doubtful":
            status_badge = f"存疑{play_chance}%" if play_chance else "出战存疑"
        elif yellow_warn:
            status_badge = f"{season_yc}黄·差1停赛"
        elif p_sev in ("conflict", "tension"):
            status_badge = p_news[0]["categoryLabel"]
        elif season_rc > 0:
            status_badge = f"赛季{season_yc}黄{season_rc}红"
        elif season_yc >= 3:
            status_badge = f"身背{season_yc}黄"

        # Rollup club totals
        rollup = club_rollups[cid]
        rollup["seasonYC"] += season_yc
        rollup["seasonRC"] += season_rc
        if availability == "injured":
            total_injured += 1
            rollup["injured"] += 1
        elif availability == "doubtful":
            total_doubtful += 1
            rollup["doubtful"] += 1
        if is_susp:
            total_suspended += 1
            rollup["suspended"] += 1
        elif yellow_warn:
            total_yellow_warn += 1
            rollup["yellowWarn"] += 1

        c["weeklyIntel"] = {
            "updatedAt": synced_at,
            "availability": availability,
            "statusBadge": status_badge,
            "injuryType": inj_zh or None,
            "injuryTypeEn": inj_en or None,
            "injurySince": inj_since or None,
            "expectedReturn": exp_return or None,
            "playChance": play_chance,
            "isSuspended": is_susp,
            "suspensionReason": susp_reason or None,
            "seasonYellows": season_yc,
            "seasonReds": season_rc,
            "yellowWarning": yellow_warn,
            "cardsToBan": cards_to_ban,
            "nextBanThreshold": next_thresh,
            "lastCardDate": disc["lastCardDate"] or None,
            "lastCardType": disc["lastCardType"] or None,
            "conflictSeverity": p_sev,
            "conflictTag": p_news[0]["categoryLabel"] if p_news else None,
            "conflictSummary": p_news[0]["title"] if p_news else None,
            "conflictNews": p_news,
        }

        # Append weekly status digest to player scoutReport
        notes: list[str] = []
        if availability == "injured":
            ret_txt = f"，预计复出 {exp_return}" if exp_return else ""
            notes.append(f"【伤病周报】当前因{inj_zh}缺席{ret_txt}。")
        elif availability == "doubtful":
            ch_txt = f"（出战概率 {play_chance}%）" if play_chance is not None else ""
            notes.append(f"【伤情观察】{inj_zh}，本轮出战存疑{ch_txt}。")
        if is_susp:
            notes.append(f"【纪律停赛】{susp_reason}（赛季累计 {season_yc}黄 {season_rc}红）。")
        elif yellow_warn:
            notes.append(f"【黄牌预警】赛季已身背 {season_yc} 张黄牌，距 {next_thresh} 黄自动停赛仅差 1 张！")
        if p_news:
            notes.append(f"【队内风波】{p_news[0]['title']}（{p_news[0]['source']}）。")

        if notes:
            base_rep = re.sub(r"\s*【(?:伤病周报|伤情观察|纪律停赛|黄牌预警|队内风波)】.*$", "", c.get("scoutReport") or "")
            c["scoutReport"] = f"{base_rep} {' '.join(notes)}".strip()

    # 5. Apply weekly intelligence to ClubSummaries & Head Coach Cards
    conflict_clubs_cnt = 0
    conflict_items_cnt = 0

    for cs in club_summaries:
        cid = cs["id"]
        rollup = club_rollups[cid]
        c_news = [
            {k: v for k, v in item.items() if k != "involvedCardIds"}
            for item in club_conflicts.get(cid, [])
        ]
        c_sev = "none"
        for item in c_news:
            if SEVERITY_RANK[item["severity"]] > SEVERITY_RANK[c_sev]:
                c_sev = item["severity"]

        if c_news:
            conflict_clubs_cnt += 1
            conflict_items_cnt += len(c_news)

        harmony_label = (
            "队内矛盾预警"
            if c_sev == "conflict"
            else ("更衣室/帅位暗流" if c_sev == "tension" else ("内部风波传闻" if c_sev == "rumor" else "更衣室稳定"))
        )

        cs["weeklyIntel"] = {
            "injuredCount": rollup["injured"],
            "doubtfulCount": rollup["doubtful"],
            "suspendedCount": rollup["suspended"],
            "yellowWarningCount": rollup["yellowWarn"],
            "seasonYellowsTotal": rollup["seasonYC"],
            "seasonRedsTotal": rollup["seasonRC"],
            "conflictSeverity": c_sev,
            "harmonyLabel": harmony_label,
            "conflictSummary": c_news[0]["title"] if c_news else "近期更衣室秩序良好，暂无将帅不和或内部矛盾报道。",
            "conflictNews": c_news,
        }

        # Enrich corresponding Head Coach Card
        coach_card = card_by_id.get(cs["coachId"])
        if coach_card:
            unavail_total = rollup["injured"] + rollup["suspended"]
            coach_badge = ""
            if c_sev == "conflict":
                coach_badge = c_news[0]["categoryLabel"]
            elif c_sev == "tension":
                coach_badge = c_news[0]["categoryLabel"]
            elif c_sev == "rumor":
                coach_badge = "更衣室传闻"
            elif unavail_total >= 5:
                coach_badge = f"伤停潮({unavail_total}人)"

            coach_card["weeklyIntel"] = {
                "updatedAt": synced_at,
                "availability": "available",
                "statusBadge": coach_badge,
                "isSuspended": False,
                "seasonYellows": 0,
                "seasonReds": 0,
                "yellowWarning": False,
                "cardsToBan": 5,
                "nextBanThreshold": 5,
                "conflictSeverity": c_sev,
                "conflictTag": c_news[0]["categoryLabel"] if c_news else "更衣室稳固",
                "conflictSummary": c_news[0]["title"] if c_news else "更衣室掌控稳健，队内氛围良好。",
                "conflictNews": c_news,
                "squadInjuredCount": rollup["injured"] + rollup["doubtful"],
                "squadSuspendedCount": rollup["suspended"],
                "squadYellowRiskCount": rollup["yellowWarn"],
            }

            # Reflect active locker-room conflict on Coach MGT (s4) attribute & scout report
            if c_sev in ("conflict", "tension"):
                mgt_penalty = -2 if c_sev == "conflict" else -1
                old_s4 = int(coach_card["attributes"]["s4"])
                coach_card["attributes"]["s4"] = max(60, old_s4 + mgt_penalty)
                coach_card["attributeDeltas"]["s4"] = int(coach_card["attributeDeltas"]["s4"]) + mgt_penalty

            c_notes: list[str] = []
            if rollup["injured"] + rollup["suspended"] > 0:
                c_notes.append(
                    f"【阵容伤停】当前队内伤缺 {rollup['injured']} 人、存疑 {rollup['doubtful']} 人、停赛 {rollup['suspended']} 人（另有 {rollup['yellowWarn']} 人身背黄牌停赛预警）。"
                )
            if c_news:
                c_notes.append(f"【更衣室情报】{c_news[0]['categoryLabel']}：{c_news[0]['title']}（{c_news[0]['source']}）。")
            if c_notes:
                base_crep = re.sub(r"\s*【(?:阵容伤停|更衣室情报)】.*$", "", coach_card.get("scoutReport") or "")
                coach_card["scoutReport"] = f"{base_crep} {' '.join(c_notes)}".strip()

    week_label = f"{iso_year}年第{iso_week}周 ({now_utc.strftime('%m.%d')} 更新)"
    return {
        "syncedAt": synced_at,
        "weekLabel": week_label,
        "totalInjured": total_injured,
        "totalDoubtful": total_doubtful,
        "totalSuspended": total_suspended,
        "totalYellowWarning": total_yellow_warn,
        "conflictClubsCount": conflict_clubs_cnt,
        "conflictItemsCount": conflict_items_cnt,
        "sources": [
            "Transfermarkt 五大联赛实时伤病库",
            "ESPN 赛季全量红黄牌与停赛规则引擎",
            "英超官方 FPL 伤停出战概率接口",
            "Google News / ESPN 更衣室与帅位情报雷达",
        ],
    }
