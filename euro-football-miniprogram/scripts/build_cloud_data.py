#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
微信云开发数据脱敏、轻量分片与导航图标构建脚本
读取上级目录 ../public/data/ 中的原始数据，彻底剥离高风险字段与外链，输出：
1. cloud-data/football-data/v1/... （上传至微信云开发「云存储」）
2. miniprogram/mock/bootstrap.js   （轻量内置脱敏预览包，控制主包体积远小于 2MB）
3. miniprogram/assets/tabs/*.png   （纯标准库生成的 10 张 81x81 原生底部 TabBar 图标）
"""

from __future__ import annotations

import json
import math
import re
import struct
import zlib
from pathlib import Path
from typing import Any, Callable

SCRIPT_DIR = Path(__file__).resolve().parent
MP_ROOT = SCRIPT_DIR.parent
REPO_ROOT = MP_ROOT.parent
SRC_DATA_DIR = REPO_ROOT / "public" / "data"

CLOUD_OUT_DIR = MP_ROOT / "cloud-data" / "football-data" / "v1"
MOCK_OUT_FILE = MP_ROOT / "miniprogram" / "mock" / "bootstrap.js"
TAB_ICONS_DIR = MP_ROOT / "miniprogram" / "assets" / "tabs"

LEAGUE_IDS = ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1"]


# ============================================================================
# 1. 纯标准库抗锯齿 81x81 PNG TabBar 图标生成（无需安装 Pillow）
# ============================================================================

def encode_rgba_png(width: int, height: int, pixels: list[tuple[int, int, int, int]]) -> bytes:
    raw_rows = bytearray()
    for y in range(height):
        raw_rows.append(0)  # Filter type 0 (None)
        row_offset = y * width
        for x in range(width):
            r, g, b, a = pixels[row_offset + x]
            raw_rows.extend((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), 9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def render_supersampled_icon(
    size: int,
    rgb: tuple[int, int, int],
    hit_fn: Callable[[float, float], bool],
) -> bytes:
    """2x2 超采样绘制单色透明图标，坐标归一化到 [-1.0, 1.0]"""
    r, g, b = rgb
    pixels: list[tuple[int, int, int, int]] = []
    sub = (-0.25, 0.25)
    half = size / 2.0
    for py in range(size):
        for px in range(size):
            hits = 0
            for dy in sub:
                ny = ((py + 0.5 + dy) - half) / half
                for dx in sub:
                    nx = ((px + 0.5 + dx) - half) / half
                    if hit_fn(nx, ny):
                        hits += 1
            alpha = int(hits * 255 / 4)
            pixels.append((r, g, b, alpha))
    return encode_rgba_png(size, size, pixels)


def sd_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    denom = bax * bax + bay * bay
    h = 0.0 if denom == 0 else max(0.0, min(1.0, (pax * bax + pay * bay) / denom))
    dx = pax - bax * h
    dy = pay - bay * h
    return math.hypot(dx, dy)


def icon_explorer(nx: float, ny: float) -> bool:
    """盾牌能力卡图标"""
    if ny < -0.72 or ny > 0.78:
        return False
    half_w = 0.56 if ny < 0.15 else max(0.0, 0.56 * (1.0 - ((ny - 0.15) / 0.65) ** 1.25))
    in_outer = abs(nx) <= half_w
    if not in_outer:
        return False
    # 镂空形成精致边框 + 中心星徽横条
    half_w_in = max(0.0, half_w - 0.12)
    in_inner = (-0.58 <= ny <= 0.62) and (abs(nx) <= half_w_in)
    if not in_inner:
        return True
    # 内部能力卡头像圆与两条属性杠
    if math.hypot(nx, ny + 0.20) <= 0.16:
        return True
    if -0.26 <= nx <= 0.26 and 0.10 <= ny <= 0.20:
        return True
    if -0.18 <= nx <= 0.18 and 0.30 <= ny <= 0.39:
        return True
    return False


def icon_trends(nx: float, ny: float) -> bool:
    """上升柱状图 + 趋势折线图标"""
    # 底部基线
    if -0.68 <= nx <= 0.68 and 0.56 <= ny <= 0.68:
        return True
    # 三根递进能力柱
    if -0.56 <= nx <= -0.34 and 0.14 <= ny <= 0.50:
        return True
    if -0.11 <= nx <= 0.11 and -0.08 <= ny <= 0.50:
        return True
    if 0.34 <= nx <= 0.56 and -0.36 <= ny <= 0.50:
        return True
    # 顶部上升折线与箭头
    if sd_segment(nx, ny, -0.52, -0.08, -0.05, -0.32) <= 0.065:
        return True
    if sd_segment(nx, ny, -0.05, -0.32, 0.46, -0.62) <= 0.065:
        return True
    if sd_segment(nx, ny, 0.46, -0.62, 0.22, -0.62) <= 0.065:
        return True
    if sd_segment(nx, ny, 0.46, -0.62, 0.46, -0.38) <= 0.065:
        return True
    return False


def icon_tactics(nx: float, ny: float) -> bool:
    """绿茵战术板球场图标"""
    # 外框
    in_box = abs(nx) <= 0.64 and abs(ny) <= 0.72
    if not in_box:
        return False
    on_border = abs(nx) >= 0.52 or abs(ny) >= 0.60
    if on_border:
        return True
    # 中线
    if abs(ny) <= 0.055:
        return True
    # 中圈
    d = math.hypot(nx, ny)
    if 0.18 <= d <= 0.28:
        return True
    # 上下禁区框线
    if abs(nx) <= 0.30 and (abs(abs(ny) - 0.42) <= 0.055) and abs(ny) >= 0.36:
        return True
    if abs(abs(nx) - 0.30) <= 0.055 and abs(ny) >= 0.42:
        return True
    return False


def icon_leagues(nx: float, ny: float) -> bool:
    """奖杯/积分荣耀图标"""
    # 杯身
    if -0.58 <= ny <= 0.05:
        t = (ny + 0.58) / 0.63
        w = 0.44 - 0.20 * (t ** 1.4)
        if abs(nx) <= w:
            in_cup_hole = (-0.46 <= ny <= -0.08) and (abs(nx) <= max(0.0, w - 0.12))
            if not in_cup_hole:
                return True
    # 左右杯耳
    if -0.46 <= ny <= -0.14:
        if 0.16 <= math.hypot(abs(nx) - 0.40, ny + 0.30) <= 0.26 and abs(nx) >= 0.38:
            return True
    # 杯柱与底座
    if abs(nx) <= 0.09 and 0.04 <= ny <= 0.46:
        return True
    if abs(nx) <= 0.38 and 0.46 <= ny <= 0.60:
        return True
    return False


def icon_pk(nx: float, ny: float) -> bool:
    """六维雷达图图标"""
    # 外正六边形与内正六边形 + 中心轴线
    pts_outer = []
    pts_inner = []
    for i in range(6):
        ang = math.radians(-90 + i * 60)
        pts_outer.append((0.68 * math.cos(ang), 0.68 * math.sin(ang)))
        r_in = 0.38 if i % 2 == 0 else 0.28
        pts_inner.append((r_in * math.cos(ang), r_in * math.sin(ang)))
    for i in range(6):
        ax, ay = pts_outer[i]
        bx, by = pts_outer[(i + 1) % 6]
        if sd_segment(nx, ny, ax, ay, bx, by) <= 0.06:
            return True
        iax, iay = pts_inner[i]
        ibx, iby = pts_inner[(i + 1) % 6]
        if sd_segment(nx, ny, iax, iay, ibx, iby) <= 0.055:
            return True
        if sd_segment(nx, ny, 0.0, 0.0, ax, ay) <= 0.035:
            return True
    return False


def generate_all_tab_icons() -> None:
    TAB_ICONS_DIR.mkdir(parents=True, exist_ok=True)
    inactive_rgb = (100, 116, 139)  # #64748B
    active_rgb = (245, 158, 11)     # #F59E0B
    specs: list[tuple[str, Callable[[float, float], bool]]] = [
        ("explorer", icon_explorer),
        ("trends", icon_trends),
        ("tactics", icon_tactics),
        ("leagues", icon_leagues),
        ("pk", icon_pk),
    ]
    for name, fn in specs:
        (TAB_ICONS_DIR / f"{name}.png").write_bytes(render_supersampled_icon(81, inactive_rgb, fn))
        (TAB_ICONS_DIR / f"{name}-active.png").write_bytes(render_supersampled_icon(81, active_rgb, fn))


# ============================================================================
# 2. 敏感词与品牌词脱敏清洗器
# ============================================================================

def sanitize_text(raw: Any) -> str:
    if not raw:
        return ""
    text = str(raw).strip()
    # 剥离更衣室八卦与媒体新闻段落
    text = re.sub(r"\s*【更衣室情报】.*$", "", text, flags=re.S)
    text = re.sub(r"\s*【队内风波】.*$", "", text, flags=re.S)
    # 商标与品牌词中性化替换
    text = re.sub(r"EA\s*Sports\s*FC", "综合能力模型", text, flags=re.I)
    text = re.sub(r"\bEA\s*FC\b", "综合能力模型", text, flags=re.I)
    text = re.sub(r"\bEA\b", "基础", text)
    text = re.sub(r"\bFIFA\b", "绿茵", text, flags=re.I)
    text = re.sub(r"\bFUT\b", "球探卡", text, flags=re.I)
    text = re.sub(r"\bPOTM\b", "月度之星", text, flags=re.I)
    text = re.sub(r"\bTOTW\b", "高光状态", text, flags=re.I)
    text = re.sub(r"\bESPN\b", "官方技术统计", text, flags=re.I)
    text = re.sub(r"Transfermarkt", "伤病数据库", text, flags=re.I)
    text = re.sub(r"Google\s*News", "公开统计", text, flags=re.I)
    # 防止任何意外盘口/八卦词汇残留
    for bad, good in [
        ("更衣室矛盾", "阵容轮换"),
        ("更衣室", "球队"),
        ("矛盾", "调整"),
        ("下课", "调整"),
        ("赢盘", "取胜"),
        ("盘路", "走势"),
        ("盘口", "统计"),
        ("赔率", "指数"),
        ("亚盘", "实力"),
        ("欧指", "数据"),
        ("大小球", "进球统计"),
        ("让球", "净胜"),
        ("波胆", "比分"),
        ("稳胆", "焦点"),
        ("串关", "组合"),
        ("足彩", "赛程"),
        ("竞彩", "赛程"),
        ("投注", "选择"),
        ("博彩", ""),
    ]:
        text = text.replace(bad, good)
    return text.strip()


def make_club_short_zh(name_zh: str, abbr: str) -> str:
    clean = (name_zh or "").strip()
    special = {
        "巴黎圣日耳曼": "巴黎",
        "皇家马德里": "皇马",
        "巴塞罗那": "巴萨",
        "马德里竞技": "马竞",
        "曼彻斯特城": "曼城",
        "曼彻斯特联": "曼联",
        "托特纳姆热刺": "热刺",
        "纽卡斯尔联": "纽卡",
        "狼队": "狼队",
        "国际米兰": "国米",
        "AC米兰": "米兰",
        "尤文图斯": "尤文",
        "拜仁慕尼黑": "拜仁",
        "勒沃库森": "药厂",
        "多特蒙德": "多特",
        "门兴格拉德巴赫": "门兴",
        "法兰克福": "法兰",
    }
    if clean in special:
        return special[clean]
    if len(clean) >= 2:
        return clean[:2]
    return (abbr or "FC")[:3].upper()


def sanitize_club(club: dict[str, Any]) -> dict[str, Any]:
    wi = club.get("weeklyIntel") or {}
    abbr = str(club.get("abbreviation") or "")[:3].upper()
    name_zh = sanitize_text(club.get("nameZh") or club.get("name"))
    return {
        "id": club["id"],
        "name": sanitize_text(club.get("name")),
        "nameZh": name_zh,
        "abbreviation": abbr or make_club_short_zh(name_zh, ""),
        "badgeText": make_club_short_zh(name_zh, abbr),
        "leagueId": club["leagueId"],
        "leagueName": sanitize_text(club.get("leagueName")),
        "primaryColor": club.get("primaryColor") or "#1e293b",
        "rank": club.get("rank", 0),
        "points": club.get("points", 0),
        "played": club.get("played", 0),
        "wins": club.get("wins", 0),
        "draws": club.get("draws", 0),
        "losses": club.get("losses", 0),
        "goalsFor": club.get("goalsFor", 0),
        "goalsAgainst": club.get("goalsAgainst", 0),
        "avgSquadOvr": club.get("avgSquadOvr", 75),
        "attRating": club.get("attRating", 75),
        "midRating": club.get("midRating", 75),
        "defRating": club.get("defRating", 75),
        "coachId": club.get("coachId", ""),
        "coachName": sanitize_text(club.get("coachName")),
        "formation": club.get("formation") or "4-2-3-1",
        "topPlayerId": club.get("topPlayerId", ""),
        "playerCount": club.get("playerCount", 0),
        "availabilitySummary": {
            "injuredCount": wi.get("injuredCount", 0),
            "doubtfulCount": wi.get("doubtfulCount", 0),
            "suspendedCount": wi.get("suspendedCount", 0),
            "yellowWarningCount": wi.get("yellowWarningCount", 0),
            "seasonYellowsTotal": wi.get("seasonYellowsTotal", 0),
            "seasonRedsTotal": wi.get("seasonRedsTotal", 0),
        },
    }


def sanitize_card(card: dict[str, Any], club_lookup: dict[str, dict[str, Any]]) -> dict[str, Any]:
    wi = card.get("weeklyIntel") or {}
    club_info = club_lookup.get(card.get("clubId", ""), {})
    club_name_zh = sanitize_text(card.get("clubNameZh") or card.get("clubName"))
    badge_text = club_info.get("badgeText") or make_club_short_zh(club_name_zh, "")

    availability = wi.get("availability") or "available"
    status_badge = sanitize_text(wi.get("statusBadge") or "")
    # 只保留纯客观伤停状态，不携带任何风波/传闻标签
    clean_intel = {
        "availability": availability,
        "statusBadge": status_badge,
        "injuryType": sanitize_text(wi.get("injuryType")) or None,
        "injurySince": wi.get("injurySince") or None,
        "expectedReturn": sanitize_text(wi.get("expectedReturn")) or None,
        "playChance": wi.get("playChance"),
        "isSuspended": bool(wi.get("isSuspended", False)),
        "suspensionReason": sanitize_text(wi.get("suspensionReason")) or None,
        "seasonYellows": int(wi.get("seasonYellows") or 0),
        "seasonReds": int(wi.get("seasonReds") or 0),
        "yellowWarning": bool(wi.get("yellowWarning", False)),
        "cardsToBan": int(wi.get("cardsToBan") or 0),
        "nextBanThreshold": int(wi.get("nextBanThreshold") or 5),
        "squadInjuredCount": wi.get("squadInjuredCount", 0),
        "squadSuspendedCount": wi.get("squadSuspendedCount", 0),
        "squadYellowRiskCount": wi.get("squadYellowRiskCount", 0),
    }

    out: dict[str, Any] = {
        "id": card["id"],
        "role": card["role"],
        "name": sanitize_text(card.get("name")),
        "nameZh": sanitize_text(card.get("nameZh")),
        "shortName": sanitize_text(card.get("shortName") or card.get("name")),
        "leagueId": card["leagueId"],
        "leagueName": sanitize_text(card.get("leagueName")),
        "clubId": card["clubId"],
        "clubName": sanitize_text(card.get("clubName")),
        "clubNameZh": club_name_zh,
        "clubBadge": badge_text,
        "clubColor": card.get("clubColor") or club_info.get("primaryColor") or "#1e293b",
        "nationality": sanitize_text(card.get("nationality")),
        "nationalityCode": str(card.get("nationalityCode") or "")[:3].upper(),
        "age": card.get("age", 25),
        "jersey": str(card.get("jersey") or ""),
        "position": card.get("position", "CM"),
        "positionGroup": card.get("positionGroup", "MID"),
        "isGK": bool(card.get("isGK", False)),
        "baseOvr": card.get("baseOvr", 75),
        "ovr": card.get("ovr", 75),
        "ovrDelta": card.get("ovrDelta", 0),
        "baseDelta": card.get("baseDelta", 0),
        "rarity": card.get("rarity", "gold_common"),
        "attributes": card.get("attributes", {"s1": 70, "s2": 70, "s3": 70, "s4": 70, "s5": 70, "s6": 70}),
        "attributeDeltas": card.get("attributeDeltas", {"s1": 0, "s2": 0, "s3": 0, "s4": 0, "s5": 0, "s6": 0}),
        "playStyles": [sanitize_text(ps) for ps in (card.get("playStyles") or []) if ps],
        "month": card.get("month", ""),
        "formScore": card.get("formScore", 70),
        "scoutReport": sanitize_text(card.get("scoutReport")),
        "rosterStatus": clean_intel,
        "history": [
            {
                "month": h.get("month", ""),
                "ovr": h.get("ovr", 75),
                "delta": h.get("delta", 0),
                "rarity": h.get("rarity", "gold_common"),
                "formScore": h.get("formScore", 70),
            }
            for h in (card.get("history") or [])
        ],
    }

    if card.get("role") == "coach":
        out["formation"] = card.get("formation") or "4-2-3-1"
        out["tacticalStyle"] = sanitize_text(card.get("tacticalStyle"))
        out["coachRecord"] = card.get("coachRecord")
    else:
        out["weakFoot"] = card.get("weakFoot", 3)
        out["skillMoves"] = card.get("skillMoves", 3)
        out["preferredFoot"] = card.get("preferredFoot", "Right")
        out["playerStats"] = card.get("playerStats")

    return out


def compact_card_brief(card: dict[str, Any]) -> dict[str, Any]:
    """用于月度榜单与伤停雷达列表的轻量卡片摘要"""
    return {
        "id": card["id"],
        "role": card["role"],
        "name": card["name"],
        "nameZh": card["nameZh"],
        "shortName": card["shortName"],
        "leagueId": card["leagueId"],
        "leagueName": card["leagueName"],
        "clubId": card["clubId"],
        "clubNameZh": card["clubNameZh"],
        "clubBadge": card["clubBadge"],
        "clubColor": card["clubColor"],
        "nationality": card["nationality"],
        "jersey": card["jersey"],
        "position": card["position"],
        "positionGroup": card["positionGroup"],
        "isGK": card["isGK"],
        "ovr": card["ovr"],
        "ovrDelta": card["ovrDelta"],
        "baseDelta": card["baseDelta"],
        "rarity": card["rarity"],
        "attributes": card["attributes"],
        "formScore": card["formScore"],
        "playerStats": card.get("playerStats"),
        "coachRecord": card.get("coachRecord"),
        "formation": card.get("formation"),
        "rosterStatus": card["rosterStatus"],
    }


def sanitize_match(m: dict[str, Any], club_lookup: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """仅保留纯粹赛程、比分、红黄牌、技术统计与休整天数，彻底剥离竞彩编号、赔率、盘口、AI 预测与结算"""
    h_club = club_lookup.get(m.get("homeClubId", ""), {})
    a_club = club_lookup.get(m.get("awayClubId", ""), {})
    home_zh = sanitize_text(m.get("homeNameZh"))
    away_zh = sanitize_text(m.get("awayNameZh"))
    events = []
    for ev in (m.get("events") or [])[:18]:
        events.append({
            "minute": str(ev.get("minute") or ""),
            "side": ev.get("side") or "home",
            "type": ev.get("type") or "goal",
            "playerName": sanitize_text(ev.get("playerName")),
            "assistName": sanitize_text(ev.get("assistName")) or None,
        })
    sc = m.get("scheduleContext") or {}
    return {
        "id": str(m.get("id") or ""),
        "leagueId": m.get("leagueId"),
        "leagueName": sanitize_text(m.get("leagueName")),
        "round": m.get("round", 1),
        "roundLabel": sanitize_text(m.get("roundLabel")),
        "kickoffUtc": m.get("kickoffUtc", ""),
        "dateBj": m.get("dateBj", ""),
        "timeBj": m.get("timeBj", ""),
        "month": m.get("month", ""),
        "venue": sanitize_text(m.get("venue")),
        "status": m.get("status", "pre"),
        "statusLabel": sanitize_text(m.get("statusLabel")),
        "homeClubId": m.get("homeClubId", ""),
        "homeNameZh": home_zh,
        "homeBadge": h_club.get("badgeText") or make_club_short_zh(home_zh, ""),
        "homeColor": h_club.get("primaryColor") or "#1e293b",
        "homeRank": m.get("homeRank", 0),
        "homeForm": m.get("homeForm", ""),
        "awayClubId": m.get("awayClubId", ""),
        "awayNameZh": away_zh,
        "awayBadge": a_club.get("badgeText") or make_club_short_zh(away_zh, ""),
        "awayColor": a_club.get("primaryColor") or "#334155",
        "awayRank": m.get("awayRank", 0),
        "awayForm": m.get("awayForm", ""),
        "homeScore": m.get("homeScore"),
        "awayScore": m.get("awayScore"),
        "htHomeScore": m.get("htHomeScore"),
        "htAwayScore": m.get("htAwayScore"),
        "homeYellowCards": m.get("homeYellowCards", 0),
        "awayYellowCards": m.get("awayYellowCards", 0),
        "homeRedCards": m.get("homeRedCards", 0),
        "awayRedCards": m.get("awayRedCards", 0),
        "homeCorners": m.get("homeCorners"),
        "awayCorners": m.get("awayCorners"),
        "restContext": {
            "homeRestDays": sc.get("homeRestDays"),
            "awayRestDays": sc.get("awayRestDays"),
            "homeNextOpponent": sanitize_text(sc.get("homeNextOpponent")) or None,
            "awayNextOpponent": sanitize_text(sc.get("awayNextOpponent")) or None,
        },
        "events": events,
        "stats": m.get("stats"),
    }


def sanitize_standing_row(row: dict[str, Any], club_lookup: dict[str, dict[str, Any]]) -> dict[str, Any]:
    c_info = club_lookup.get(row.get("clubId", ""), {})
    name_zh = sanitize_text(row.get("nameZh"))
    return {
        "rank": row.get("rank", 0),
        "clubId": row.get("clubId", ""),
        "nameZh": name_zh,
        "clubBadge": c_info.get("badgeText") or make_club_short_zh(name_zh, ""),
        "clubColor": c_info.get("primaryColor") or "#1e293b",
        "played": row.get("played", 0),
        "wins": row.get("wins", 0),
        "draws": row.get("draws", 0),
        "losses": row.get("losses", 0),
        "gf": row.get("gf", 0),
        "ga": row.get("ga", 0),
        "gd": row.get("gd", 0),
        "points": row.get("points", 0),
        "winPct": row.get("winPct", 0),
        "avgSquadOvr": row.get("avgSquadOvr", 75),
        "coachName": sanitize_text(row.get("coachName")),
        "formation": row.get("formation") or "4-2-3-1",
        "recent5": row.get("recent5") or [],
        "zone": sanitize_text(row.get("zone")) or "",
        "zoneColor": row.get("zoneColor") or "",
    }


def sanitize_leader_row(row: dict[str, Any], club_lookup: dict[str, dict[str, Any]]) -> dict[str, Any]:
    c_info = club_lookup.get(row.get("clubId", ""), {})
    club_zh = sanitize_text(row.get("clubNameZh"))
    return {
        "cardId": row.get("cardId"),
        "name": sanitize_text(row.get("name")),
        "clubId": row.get("clubId", ""),
        "clubNameZh": club_zh,
        "clubBadge": c_info.get("badgeText") or make_club_short_zh(club_zh, ""),
        "clubColor": c_info.get("primaryColor") or "#1e293b",
        "position": row.get("position", ""),
        "ovr": row.get("ovr", 75),
        "rarity": row.get("rarity", "gold_common"),
        "goals": row.get("goals", 0),
        "penalties": row.get("penalties", 0),
        "assists": row.get("assists", 0),
        "yellowCards": row.get("yellowCards", 0),
        "redCards": row.get("redCards", 0),
    }


def write_json(path: Path, payload: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def build_all() -> None:
    print("[1/4] 正在生成底部原生 TabBar 高清图标...")
    generate_all_tab_icons()

    raw_index = json.loads((SRC_DATA_DIR / "index.json").read_text(encoding="utf-8"))
    latest_month: str = raw_index["latestMonth"]
    available_months_clean = []
    for m_meta in raw_index.get("availableMonths", []):
        wi = m_meta.get("weeklyIntel")
        available_months_clean.append({
            "month": m_meta["month"],
            "label": f"{m_meta['month']} 月刊",
            "totalCards": m_meta.get("totalCards", 0),
            "starCount": m_meta.get("potmCount", 0),
            "inFormCount": m_meta.get("totwCount", 0),
            "generatedAt": m_meta.get("generatedAt", ""),
            "rosterIntel": {
                "syncedAt": wi.get("syncedAt", ""),
                "weekLabel": sanitize_text(wi.get("weekLabel")),
                "totalInjured": wi.get("totalInjured", 0),
                "totalDoubtful": wi.get("totalDoubtful", 0),
                "totalSuspended": wi.get("totalSuspended", 0),
                "totalYellowWarning": wi.get("totalYellowWarning", 0),
            } if wi else None,
        })

    print("[2/4] 正在脱敏并分片各月份球探卡与 96 支俱乐部阵容数据...")
    global_club_lookup: dict[str, dict[str, Any]] = {}
    latest_overview: dict[str, Any] = {}
    latest_clubs: list[dict[str, Any]] = []
    latest_leagues: list[dict[str, Any]] = []
    latest_cards_by_league: dict[str, list[dict[str, Any]]] = {}

    for m_info in available_months_clean:
        m_key = m_info["month"]
        m_path = SRC_DATA_DIR / "months" / f"{m_key}.json"
        if not m_path.exists():
            continue
        raw_month = json.loads(m_path.read_text(encoding="utf-8"))

        clean_clubs = [sanitize_club(c) for c in raw_month.get("clubs", [])]
        club_lookup = {c["id"]: c for c in clean_clubs}
        if m_key == latest_month:
            global_club_lookup = club_lookup
            latest_clubs = clean_clubs
            latest_leagues = [
                {
                    "id": lg["id"],
                    "name": sanitize_text(lg.get("name")),
                    "nameEn": sanitize_text(lg.get("nameEn")),
                    "country": sanitize_text(lg.get("country")),
                    "clubCount": lg.get("clubCount", 0),
                    "playerCount": lg.get("playerCount", 0),
                    "starPlayerId": lg.get("potmPlayerId"),
                    "starCoachId": lg.get("potmCoachId"),
                }
                for lg in raw_month.get("leagues", [])
            ]

        clean_cards = [sanitize_card(c, club_lookup) for c in raw_month.get("cards", [])]

        # 按联赛拆分：单分片仅 ~260KB，小程序云存储拉取毫秒级响应
        cards_by_league: dict[str, list[dict[str, Any]]] = {lid: [] for lid in LEAGUE_IDS}
        clubs_by_league: dict[str, list[dict[str, Any]]] = {lid: [] for lid in LEAGUE_IDS}
        for c in clean_clubs:
            if c["leagueId"] in clubs_by_league:
                clubs_by_league[c["leagueId"]].append(c)
        for card in clean_cards:
            if card["leagueId"] in cards_by_league:
                cards_by_league[card["leagueId"]].append(card)

        for lid in LEAGUE_IDS:
            cards_by_league[lid].sort(key=lambda x: (-x["ovr"], -x["formScore"], x["id"]))
            clubs_by_league[lid].sort(key=lambda x: (x["rank"] if x["rank"] > 0 else 99, -x["avgSquadOvr"]))
            shard_payload = {
                "month": m_key,
                "leagueId": lid,
                "clubs": clubs_by_league[lid],
                "cards": cards_by_league[lid],
            }
            sz = write_json(CLOUD_OUT_DIR / "months" / m_key / f"league_{lid}.json", shard_payload)
            if m_key == latest_month:
                latest_cards_by_league[lid] = cards_by_league[lid]
                print(f"   - months/{m_key}/league_{lid}.json: {len(cards_by_league[lid])} 张卡 ({sz // 1024} KB)")

        # 构建当月风云榜单与客观伤停分片
        players = [c for c in clean_cards if c["role"] == "player"]
        coaches = [c for c in clean_cards if c["role"] == "coach"]

        star_players = sorted(
            [c for c in players if c["rarity"] == "potm"],
            key=lambda x: (-x["ovr"], -x["formScore"]),
        )
        star_coaches = sorted(
            [c for c in coaches if c["rarity"] in ("potm", "coach_elite")],
            key=lambda x: (-x["ovr"], -x["formScore"]),
        )[:10]
        in_form_cards = sorted(
            [c for c in players if c["rarity"] == "totw"],
            key=lambda x: (-x["ovr"], -x["formScore"]),
        )[:30]
        top_risers = sorted(
            [c for c in players if c["ovrDelta"] > 0],
            key=lambda x: (-x["ovrDelta"], -x["ovr"], -x["formScore"]),
        )[:25]
        top_contributors = sorted(
            players,
            key=lambda x: (
                -((x.get("playerStats") or {}).get("goals", 0) + (x.get("playerStats") or {}).get("assists", 0)),
                -((x.get("playerStats") or {}).get("goals", 0)),
                -x["ovr"],
            ),
        )[:25]
        top_coaches = sorted(
            coaches,
            key=lambda x: (-x["formScore"], -x["ovr"]),
        )[:15]

        injured_cards = sorted(
            [c for c in players if c["rosterStatus"]["availability"] in ("injured", "doubtful")],
            key=lambda x: (0 if x["rosterStatus"]["availability"] == "injured" else 1, -x["ovr"]),
        )
        suspended_cards = sorted(
            [c for c in players if c["rosterStatus"]["isSuspended"] or c["rosterStatus"]["yellowWarning"]],
            key=lambda x: (0 if x["rosterStatus"]["isSuspended"] else 1, -x["ovr"]),
        )

        wi_meta = raw_month.get("weeklyIntel")
        overview_payload = {
            "month": m_key,
            "season": sanitize_text(raw_month.get("season")),
            "totalClubs": raw_month.get("totalClubs", len(clean_clubs)),
            "totalPlayers": raw_month.get("totalPlayers", len(players)),
            "totalCoaches": raw_month.get("totalCoaches", len(coaches)),
            "rosterIntelMeta": {
                "syncedAt": wi_meta.get("syncedAt", ""),
                "weekLabel": sanitize_text(wi_meta.get("weekLabel")),
                "totalInjured": wi_meta.get("totalInjured", 0),
                "totalDoubtful": wi_meta.get("totalDoubtful", 0),
                "totalSuspended": wi_meta.get("totalSuspended", 0),
                "totalYellowWarning": wi_meta.get("totalYellowWarning", 0),
            } if wi_meta else None,
            "starPlayers": [compact_card_brief(c) for c in star_players],
            "starCoaches": [compact_card_brief(c) for c in star_coaches],
            "inFormCards": [compact_card_brief(c) for c in in_form_cards],
            "topRisers": [compact_card_brief(c) for c in top_risers],
            "topContributors": [compact_card_brief(c) for c in top_contributors],
            "topCoaches": [compact_card_brief(c) for c in top_coaches],
            "injuryList": [compact_card_brief(c) for c in injured_cards[:160]],
            "suspensionList": [compact_card_brief(c) for c in suspended_cards[:140]],
        }
        write_json(CLOUD_OUT_DIR / "months" / m_key / "overview.json", overview_payload)
        if m_key == latest_month:
            latest_overview = overview_payload

    print("[3/4] 正在构建五大联赛纯粹积分榜、射手助攻榜与脱敏赛程数据...")
    raw_hub = json.loads((SRC_DATA_DIR / "match_hub.json").read_text(encoding="utf-8"))
    clean_league_hubs: dict[str, Any] = {}
    for lid in LEAGUE_IDS:
        lh = (raw_hub.get("leagueHubs") or {}).get(lid) or {}
        st = lh.get("standings") or {}
        sl = lh.get("seasonLeaders") or {}
        ds = lh.get("deepStats") or {}
        ext = ds.get("extremes") or {}
        clean_league_hubs[lid] = {
            "leagueId": lid,
            "leagueName": sanitize_text(lh.get("leagueName")),
            "leagueNameEn": sanitize_text(lh.get("leagueNameEn")),
            "country": sanitize_text(lh.get("country")),
            "standings": {
                "total": [sanitize_standing_row(r, global_club_lookup) for r in (st.get("total") or [])],
                "home": [sanitize_standing_row(r, global_club_lookup) for r in (st.get("home") or [])],
                "away": [sanitize_standing_row(r, global_club_lookup) for r in (st.get("away") or [])],
            },
            "seasonLeaders": {
                "scorers": [sanitize_leader_row(r, global_club_lookup) for r in (sl.get("scorers") or [])[:25]],
                "assisters": [sanitize_leader_row(r, global_club_lookup) for r in (sl.get("assisters") or [])[:25]],
                "contributors": [sanitize_leader_row(r, global_club_lookup) for r in (sl.get("contributors") or [])[:25]],
                "discipline": [sanitize_leader_row(r, global_club_lookup) for r in (sl.get("discipline") or [])[:25]],
            },
            "pureStats": {
                "totalCompleted": ds.get("totalCompleted", 0),
                "totalUpcoming": ds.get("totalUpcoming", 0),
                "homeWinPct": ds.get("homeWinPct", 0),
                "drawPct": ds.get("drawPct", 0),
                "awayWinPct": ds.get("awayWinPct", 0),
                "avgGoals": ds.get("avgGoals", 0),
                "bestAttack": ext.get("bestAttack"),
                "bestDefense": ext.get("bestDefense"),
            },
        }

    all_clean_matches = [sanitize_match(m, global_club_lookup) for m in (raw_hub.get("matches") or [])]
    matches_by_league: dict[str, list[dict[str, Any]]] = {lid: [] for lid in LEAGUE_IDS}
    for m in all_clean_matches:
        if m["leagueId"] in matches_by_league:
            matches_by_league[m["leagueId"]].append(m)

    featured_matches: list[dict[str, Any]] = []
    for lid in LEAGUE_IDS:
        lg_matches = matches_by_league[lid]
        write_json(
            CLOUD_OUT_DIR / "leagues" / f"matches_{lid}.json",
            {"leagueId": lid, "matches": lg_matches},
        )
        post_m = sorted(
            [m for m in lg_matches if m["status"] == "post"],
            key=lambda x: (x["dateBj"], x["timeBj"]),
            reverse=True,
        )[:16]
        pre_m = sorted(
            [m for m in lg_matches if m["status"] != "post"],
            key=lambda x: (x["dateBj"], x["timeBj"]),
        )[:12]
        featured_matches.extend(post_m + pre_m)

    hub_payload = {
        "generatedAt": raw_hub.get("generatedAt", ""),
        "basedOnCardMonth": latest_month,
        "leagueHubs": clean_league_hubs,
        "recentAndUpcomingMatches": featured_matches,
    }
    hub_sz = write_json(CLOUD_OUT_DIR / "leagues" / "hub.json", hub_payload)
    print(f"   - leagues/hub.json: {hub_sz // 1024} KB")

    manifest_payload = {
        "schemaVersion": "1.0.0",
        "generatedAt": raw_hub.get("generatedAt", ""),
        "latestMonth": latest_month,
        "availableMonths": available_months_clean,
        "leagues": latest_leagues,
        "clubs": latest_clubs,
    }
    write_json(CLOUD_OUT_DIR / "manifest.json", manifest_payload)

    print("[4/4] 正在生成小程序内置轻量预览包 miniprogram/mock/bootstrap.js (控制主包 < 450KB)...")
    # 每个联赛挑积分榜前 1 豪门完整阵容（供战术板 11 人首发 + 替补开箱完整演示）+ 各联赛高分焦点球星
    preview_cards_by_league: dict[str, list[dict[str, Any]]] = {}
    for lid in LEAGUE_IDS:
        lg_clubs = sorted(
            [c for c in latest_clubs if c["leagueId"] == lid],
            key=lambda x: (x["rank"] if x["rank"] > 0 else 99, -x["avgSquadOvr"]),
        )
        flagship_club_ids = {c["id"] for c in lg_clubs[:1]}
        lg_cards = latest_cards_by_league.get(lid, [])
        selected: dict[str, dict[str, Any]] = {}
        for card in lg_cards:
            if card["clubId"] in flagship_club_ids:
                selected[card["id"]] = card
        for card in lg_cards[:8]:
            selected[card["id"]] = card
        preview_cards_by_league[lid] = sorted(
            selected.values(),
            key=lambda x: (-x["ovr"], -x["formScore"]),
        )[:26]

    preview_bundle = {
        "manifest": manifest_payload,
        "overview": {
            **latest_overview,
            "inFormCards": (latest_overview.get("inFormCards") or [])[:15],
            "topRisers": (latest_overview.get("topRisers") or [])[:15],
            "topContributors": (latest_overview.get("topContributors") or [])[:15],
            "injuryList": (latest_overview.get("injuryList") or [])[:20],
            "suspensionList": (latest_overview.get("suspensionList") or [])[:20],
        },
        "previewCardsByLeague": preview_cards_by_league,
        "hub": {
            "generatedAt": hub_payload["generatedAt"],
            "basedOnCardMonth": latest_month,
            "leagueHubs": {
                lid: {
                    **clean_league_hubs[lid],
                    "standings": {
                        "total": clean_league_hubs[lid]["standings"]["total"],
                        "home": clean_league_hubs[lid]["standings"]["home"],
                        "away": clean_league_hubs[lid]["standings"]["away"],
                    },
                    "seasonLeaders": {
                        k: v[:10] for k, v in clean_league_hubs[lid]["seasonLeaders"].items()
                    },
                }
                for lid in LEAGUE_IDS
            },
            "recentAndUpcomingMatches": [
                {**m, "events": m["events"][:5]} for m in featured_matches[:30]
            ],
        },
    }
    MOCK_OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    mock_js = "// Auto-generated sanitized bootstrap preview dataset\nmodule.exports = " + json.dumps(
        preview_bundle, ensure_ascii=False, separators=(",", ":")
    ) + ";\n"
    MOCK_OUT_FILE.write_text(mock_js, encoding="utf-8")
    print(f"   - miniprogram/mock/bootstrap.js: {len(mock_js.encode('utf-8')) // 1024} KB")
    print("Done! 云存储分片与内置预览包均构建完成。")


if __name__ == "__main__":
    build_all()
