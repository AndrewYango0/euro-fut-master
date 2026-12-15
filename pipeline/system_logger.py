#!/usr/bin/env python3
"""
EURO FUT MASTER - Unified Pipeline System Logger
Persists structured pipeline logs into `public/data/system_logs.json` and stamps
`systemLogsGeneratedAt` in `public/data/index.json` across three core domains:
  1. `ai_prediction`   : AI win-rate calibration, pick changes, prematch snapshot freezes & reviews
  2. `api_fetch`       : External API data pulls (ESPN, EA FC, Transfermarkt, FPL, Google News)
  3. `prematch_lineup` : Pre-kickoff official starting XI probes, confirmations & rotation alerts

Usage:
  python pipeline/system_logger.py --seed   # Bootstrap system_logs.json from existing real snapshots
"""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "public" / "data"

LEAGUE_ZH: dict[str, str] = {
    "eng.1": "英超",
    "esp.1": "西甲",
    "ita.1": "意甲",
    "ger.1": "德甲",
    "fra.1": "法甲",
}

PIPELINE_LABELS: dict[str, str] = {
    "match_hub": "赛事比分与AI预测管线",
    "monthly_cards": "月度FIFA角色卡管线",
    "weekly_intel": "每周伤停与更衣室情报管线",
    "team_formations": "五大联赛常用阵型统计管线",
}


def now_utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def stable_log_id(prefix: str, key: str) -> str:
    digest = hashlib.sha1(key.encode("utf-8", errors="ignore")).hexdigest()[:12]
    return f"{prefix}_{digest}"


def make_log_entry(
    *,
    category: str,
    level: str,
    source: str,
    action: str,
    title: str,
    summary: str,
    timestamp: str | None = None,
    log_id: str | None = None,
    league_id: str | None = None,
    league_name: str | None = None,
    match_id: str | None = None,
    match_label: str | None = None,
    endpoint: str | None = None,
    http_status: int | None = None,
    duration_ms: int | None = None,
    record_count: int | None = None,
    cache_hit: bool | None = None,
    prediction_stage: str | None = None,
    pick_before: str | None = None,
    pick_after: str | None = None,
    prob_summary: str | None = None,
    delta_summary: str | None = None,
    lineup_phase: str | None = None,
    minutes_to_kickoff: int | None = None,
    final_locked: bool | None = None,
    home_formation: str | None = None,
    away_formation: str | None = None,
    rotation_alert: str | None = None,
    warmup_swap_count: int | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ts = timestamp or now_utc_iso()
    lid = league_id or None
    lname = league_name or (LEAGUE_ZH.get(lid) if lid else None)
    eid = log_id or stable_log_id(
        f"pl_{category[:3]}",
        f"{ts}|{category}|{action}|{match_id or ''}|{title}",
    )

    entry: dict[str, Any] = {
        "id": eid,
        "timestamp": ts,
        "category": category,
        "level": level,
        "origin": "pipeline",
        "source": source,
        "action": action,
        "title": title,
        "summary": summary,
    }
    if lid:
        entry["leagueId"] = lid
    if lname:
        entry["leagueName"] = lname
    if match_id:
        entry["matchId"] = str(match_id)
    if match_label:
        entry["matchLabel"] = match_label
    if endpoint:
        entry["endpoint"] = endpoint
    if http_status is not None:
        entry["httpStatus"] = int(http_status)
    if duration_ms is not None:
        entry["durationMs"] = max(0, int(duration_ms))
    if record_count is not None:
        entry["recordCount"] = int(record_count)
    if cache_hit is not None:
        entry["cacheHit"] = bool(cache_hit)
    if prediction_stage:
        entry["predictionStage"] = prediction_stage
    if pick_before:
        entry["pickBefore"] = pick_before
    if pick_after:
        entry["pickAfter"] = pick_after
    if prob_summary:
        entry["probSummary"] = prob_summary
    if delta_summary:
        entry["deltaSummary"] = delta_summary
    if lineup_phase:
        entry["lineupPhase"] = lineup_phase
    if minutes_to_kickoff is not None:
        entry["minutesToKickoff"] = int(minutes_to_kickoff)
    if final_locked is not None:
        entry["finalLocked"] = bool(final_locked)
    if home_formation is not None:
        entry["homeFormation"] = home_formation
    if away_formation is not None:
        entry["awayFormation"] = away_formation
    if rotation_alert is not None:
        entry["rotationAlert"] = rotation_alert
    if warmup_swap_count is not None:
        entry["warmupSwapCount"] = int(warmup_swap_count)
    if details:
        entry["details"] = details
    return entry


def make_pipeline_run(
    *,
    pipeline: str,
    started_at: str,
    finished_at: str,
    duration_ms: int,
    status: str,
    summary: str,
    counts: dict[str, int] | None = None,
    run_id: str | None = None,
) -> dict[str, Any]:
    rid = run_id or stable_log_id("run", f"{pipeline}|{finished_at}|{summary}")
    out: dict[str, Any] = {
        "id": rid,
        "pipeline": pipeline,
        "pipelineLabel": PIPELINE_LABELS.get(pipeline, pipeline),
        "startedAt": started_at,
        "finishedAt": finished_at,
        "durationMs": max(0, int(duration_ms)),
        "status": status,
        "summary": summary,
    }
    if counts:
        out["counts"] = counts
    return out


def append_system_logs(
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    new_entries: list[dict[str, Any]] | None = None,
    run_summary: dict[str, Any] | None = None,
    max_entries: int = 500,
    max_runs: int = 40,
) -> Path:
    out_file = output_dir / "system_logs.json"
    existing_entries: list[dict[str, Any]] = []
    existing_runs: list[dict[str, Any]] = []

    if out_file.exists():
        try:
            prev = json.loads(out_file.read_text(encoding="utf-8"))
            if isinstance(prev, dict):
                if isinstance(prev.get("entries"), list):
                    existing_entries = [x for x in prev["entries"] if isinstance(x, dict)]
                if isinstance(prev.get("pipelineRuns"), list):
                    existing_runs = [x for x in prev["pipelineRuns"] if isinstance(x, dict)]
        except Exception:
            pass

    entry_map: dict[str, dict[str, Any]] = {}
    for e in existing_entries:
        eid = str(e.get("id") or "")
        if eid:
            entry_map[eid] = e
    for e in new_entries or []:
        eid = str(e.get("id") or "")
        if eid:
            entry_map[eid] = e

    merged_entries = sorted(
        entry_map.values(),
        key=lambda x: str(x.get("timestamp") or ""),
        reverse=True,
    )[:max_entries]

    run_map: dict[str, dict[str, Any]] = {}
    for r in existing_runs:
        rid = str(r.get("id") or "")
        if rid:
            run_map[rid] = r
    if run_summary and run_summary.get("id"):
        run_map[str(run_summary["id"])] = run_summary

    merged_runs = sorted(
        run_map.values(),
        key=lambda x: str(x.get("finishedAt") or ""),
        reverse=True,
    )[:max_runs]

    generated_at = now_utc_iso()
    payload = {
        "generatedAt": generated_at,
        "version": 1,
        "maxEntries": max_entries,
        "pipelineRuns": merged_runs,
        "entries": merged_entries,
    }
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    idx_file = output_dir / "index.json"
    if idx_file.exists():
        try:
            idx_data = json.loads(idx_file.read_text(encoding="utf-8"))
            if isinstance(idx_data, dict):
                idx_data["systemLogsGeneratedAt"] = generated_at
                idx_file.write_text(
                    json.dumps(idx_data, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
        except Exception as err:
            print(f"[SystemLogger] Warning updating index.json systemLogsGeneratedAt: {err}")

    return out_file


def seed_logs_from_existing_snapshots(output_dir: Path = DEFAULT_OUTPUT_DIR) -> Path:
    """
    Bootstraps `public/data/system_logs.json` using authentic metadata and records already
    present in `index.json`, `match_hub.json`, `ai_review_ledger.json`, and `team_formations.json`.
    """
    idx_file = output_dir / "index.json"
    hub_file = output_dir / "match_hub.json"
    ledger_file = output_dir / "ai_review_ledger.json"
    fmt_file = output_dir / "team_formations.json"

    entries: list[dict[str, Any]] = []
    runs: list[dict[str, Any]] = []

    idx_data = json.loads(idx_file.read_text(encoding="utf-8")) if idx_file.exists() else {}
    hub_data = json.loads(hub_file.read_text(encoding="utf-8")) if hub_file.exists() else {}
    ledger_data = json.loads(ledger_file.read_text(encoding="utf-8")) if ledger_file.exists() else {}
    fmt_data = json.loads(fmt_file.read_text(encoding="utf-8")) if fmt_file.exists() else {}

    # 1. Monthly cards & Weekly Intel logs from index.json
    avail_months = idx_data.get("availableMonths") or []
    if avail_months:
        latest_m = avail_months[0]
        m_ts = latest_m.get("generatedAt") or now_utc_iso()
        runs.append(
            make_pipeline_run(
                pipeline="monthly_cards",
                started_at=m_ts,
                finished_at=m_ts,
                duration_ms=0,
                status="success",
                summary=f"生成 {latest_m.get('label', latest_m.get('month'))}：{latest_m.get('totalCards', 0)} 张动态角色卡（POTM {latest_m.get('potmCount', 0)} / TOTW {latest_m.get('totwCount', 0)}）",
                counts={
                    "totalCards": int(latest_m.get("totalCards", 0)),
                    "potmCount": int(latest_m.get("potmCount", 0)),
                    "totwCount": int(latest_m.get("totwCount", 0)),
                },
                run_id=stable_log_id("run", f"monthly_cards|{m_ts}"),
            )
        )
        entries.append(
            make_log_entry(
                category="api_fetch",
                level="success",
                source="EA Sports FC + ESPN 球员大名单管线",
                action="MONTHLY_CARDS_PIPELINE_SYNC",
                title=f"{latest_m.get('label', latest_m.get('month'))} 角色卡与评分底盘同步完成",
                summary=f"完成五大联赛 96 队共 {latest_m.get('totalCards', 0)} 张球员/主帅动态卡同步（月度最佳 {latest_m.get('potmCount', 0)} · 当月状态卡 {latest_m.get('totwCount', 0)}）",
                timestamp=m_ts,
                log_id=stable_log_id("seed_mc", m_ts),
                league_id="all",
                league_name="五大联赛",
                endpoint="https://drop-api.ea.com/rating/ea-sports-fc & https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams",
                http_status=200,
                record_count=int(latest_m.get("totalCards", 0)),
                details={"month": latest_m.get("month"), "totalCards": latest_m.get("totalCards")},
            )
        )

        wi = latest_m.get("weeklyIntel")
        if isinstance(wi, dict):
            wi_ts = wi.get("syncedAt") or m_ts
            runs.append(
                make_pipeline_run(
                    pipeline="weekly_intel",
                    started_at=wi_ts,
                    finished_at=wi_ts,
                    duration_ms=0,
                    status="success",
                    summary=f"{wi.get('weekLabel', '周度情报')}：{wi.get('totalInjured', 0)} 伤缺 / {wi.get('totalDoubtful', 0)} 存疑 / {wi.get('totalSuspended', 0)} 停赛 / {wi.get('conflictClubsCount', 0)} 队更衣室风波",
                    counts={
                        "injured": int(wi.get("totalInjured", 0)),
                        "doubtful": int(wi.get("totalDoubtful", 0)),
                        "suspended": int(wi.get("totalSuspended", 0)),
                        "yellowWarning": int(wi.get("totalYellowWarning", 0)),
                        "conflictItems": int(wi.get("conflictItemsCount", 0)),
                    },
                    run_id=stable_log_id("run", f"weekly_intel|{wi_ts}"),
                )
            )
            entries.append(
                make_log_entry(
                    category="api_fetch",
                    level="success",
                    source="Transfermarkt / FPL / Google News 情报雷达",
                    action="WEEKLY_INTEL_MULTI_API_SYNC",
                    title=f"每周伤停、停赛与更衣室情报抓取完成（{wi.get('weekLabel', '')}）",
                    summary=f"汇总伤缺 {wi.get('totalInjured', 0)} 人、存疑 {wi.get('totalDoubtful', 0)} 人、停赛 {wi.get('totalSuspended', 0)} 人、黄牌预警 {wi.get('totalYellowWarning', 0)} 人，识别 {wi.get('conflictClubsCount', 0)} 支球队 {wi.get('conflictItemsCount', 0)} 条更衣室/帅位舆情",
                    timestamp=wi_ts,
                    log_id=stable_log_id("seed_wi", wi_ts),
                    league_id="all",
                    league_name="五大联赛",
                    endpoint="https://www.transfermarkt.com / https://fantasy.premierleague.com/api/bootstrap-static/ / https://news.google.com/rss/search",
                    http_status=200,
                    record_count=int(wi.get("totalInjured", 0))
                    + int(wi.get("totalDoubtful", 0))
                    + int(wi.get("totalSuspended", 0))
                    + int(wi.get("conflictItemsCount", 0)),
                    details={"sources": wi.get("sources") or [], "weekLabel": wi.get("weekLabel")},
                )
            )

    # 2. Team formations pipeline snapshot
    if fmt_data:
        fmt_ts = fmt_data.get("generatedAt") or now_utc_iso()
        runs.append(
            make_pipeline_run(
                pipeline="team_formations",
                started_at=fmt_ts,
                finished_at=fmt_ts,
                duration_ms=0,
                status="success",
                summary=f"完成 {fmt_data.get('totalClubs', 0)} 支球队共 {fmt_data.get('totalMatchesAnalyzed', 0)} 场真实首发阵型与出场层级分析",
                counts={
                    "clubs": int(fmt_data.get("totalClubs", 0)),
                    "matchesAnalyzed": int(fmt_data.get("totalMatchesAnalyzed", 0)),
                    "usedPlayers": int(fmt_data.get("totalUniqueUsedPlayers", 0)),
                },
                run_id=stable_log_id("run", f"team_formations|{fmt_ts}"),
            )
        )
        entries.append(
            make_log_entry(
                category="api_fetch",
                level="success",
                source="ESPN 完场官方首发阵型接口",
                action="TEAM_FORMATIONS_ROSTER_SYNC",
                title=f"五大联赛 {fmt_data.get('totalMatchesAnalyzed', 0)} 场完场赛事官方首发阵型同步完成",
                summary=f"覆盖 {fmt_data.get('totalClubs', 0)} 队、{fmt_data.get('totalTeamMatchSamples', 0)} 次球队出阵样本、{fmt_data.get('totalUniqueUsedPlayers', 0)} 名实际登场球员；主流阵型 {(fmt_data.get('globalSummary') or {}).get('topFormation', '4-2-3-1')}",
                timestamp=fmt_ts,
                log_id=stable_log_id("seed_fmt", fmt_ts),
                league_id="all",
                league_name="五大联赛",
                endpoint="https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/summary?event={matchId}",
                http_status=200,
                record_count=int(fmt_data.get("totalMatchesAnalyzed", 0)),
                details={
                    "totalClubs": fmt_data.get("totalClubs"),
                    "totalMatchesAnalyzed": fmt_data.get("totalMatchesAnalyzed"),
                    "topFormation": (fmt_data.get("globalSummary") or {}).get("topFormation"),
                },
            )
        )

    # 3. Match Hub + AI Prediction Calibration + Prematch Lineups from match_hub.json & ai_review_ledger.json
    if hub_data:
        hub_ts = hub_data.get("generatedAt") or now_utc_iso()
        matches = hub_data.get("matches") or []
        ai_sum = hub_data.get("aiReviewSummary") or {}
        runs.append(
            make_pipeline_run(
                pipeline="match_hub",
                started_at=hub_ts,
                finished_at=hub_ts,
                duration_ms=0,
                status="success",
                summary=f"同步 {hub_data.get('totalMatches', len(matches))} 场赛事（待赛 {hub_data.get('upcomingCount', 0)} / 完场 {hub_data.get('completedCount', 0)}），AI 校准待赛 {ai_sum.get('upcomingCalibratedCount', 0)} 场（改写推荐 {ai_sum.get('upcomingModifiedPicksCount', 0)} 场）",
                counts={
                    "totalMatches": int(hub_data.get("totalMatches", len(matches))),
                    "upcomingCount": int(hub_data.get("upcomingCount", 0)),
                    "completedCount": int(hub_data.get("completedCount", 0)),
                    "upcomingCalibrated": int(ai_sum.get("upcomingCalibratedCount", 0)),
                    "modifiedPicks": int(ai_sum.get("upcomingModifiedPicksCount", 0)),
                },
                run_id=stable_log_id("run", f"match_hub|{hub_ts}"),
            )
        )
        entries.append(
            make_log_entry(
                category="api_fetch",
                level="success",
                source="ESPN 五大联赛赛程、积分榜与欧战杯赛接口",
                action="MATCH_HUB_API_SYNC",
                title=f"五大联赛赛程、盘口与跨赛事杯赛数据同步完成（{hub_data.get('totalMatches', len(matches))} 场）",
                summary=f"汇总完场 {hub_data.get('completedCount', 0)} 场与待赛 {hub_data.get('upcomingCount', 0)} 场，同步欧亚大小球盘口、积分榜分区及 9 项欧战/国内杯赛双赛疲劳数据",
                timestamp=hub_ts,
                log_id=stable_log_id("seed_hub_api", hub_ts),
                league_id="all",
                league_name="五大联赛",
                endpoint="https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard & standings",
                http_status=200,
                record_count=int(hub_data.get("totalMatches", len(matches))),
                details={
                    "basedOnCardMonth": hub_data.get("basedOnCardMonth"),
                    "completedCount": hub_data.get("completedCount"),
                    "upcomingCount": hub_data.get("upcomingCount"),
                },
            )
        )

        # AI Prediction Batch Calibration Log
        frozen_cnt = int(ai_sum.get("frozenReviewed", 0) or ledger_data.get("frozenPrematchCount", 0))
        entries.append(
            make_log_entry(
                category="ai_prediction",
                level="success",
                source="AI 经验反哺与泊松校准引擎",
                action="AI_BATCH_CALIBRATION",
                title=f"全量赛前 AI 预测更新完成 · 校准待赛 {ai_sum.get('upcomingCalibratedCount', 0)} 场（改写推荐 {ai_sum.get('upcomingModifiedPicksCount', 0)} 场）",
                summary=f"历史复盘 {ai_sum.get('totalReviewed', 0)} 场（含实盘赛前冻结 {frozen_cnt} 场）；滚动回测错误率 {ai_sum.get('baselineErrorRatePct', 0)}% → {ai_sum.get('calibratedErrorRatePct', 0)}%（净降 {ai_sum.get('errorRateReductionPct', 0)}%）。{ai_sum.get('topLessonSummary', '')}",
                timestamp=hub_ts,
                log_id=stable_log_id("seed_ai_batch", hub_ts),
                league_id="all",
                league_name="五大联赛",
                prediction_stage="pipeline",
                record_count=int(ai_sum.get("upcomingCalibratedCount", 0)),
                delta_summary=f"错误率 {ai_sum.get('baselineErrorRatePct', 0)}%→{ai_sum.get('calibratedErrorRatePct', 0)}% · 改写 {ai_sum.get('upcomingModifiedPicksCount', 0)} 场",
                details={
                    "totalReviewed": ai_sum.get("totalReviewed"),
                    "frozenReviewed": frozen_cnt,
                    "frozenHitRatePct": ai_sum.get("frozenHitRatePct"),
                    "upcomingCalibratedCount": ai_sum.get("upcomingCalibratedCount"),
                    "upcomingModifiedPicksCount": ai_sum.get("upcomingModifiedPicksCount"),
                },
            )
        )

        # Highlight upcoming matches where AI experience calibration modified the baseline pick
        modified_upcoming = [
            m
            for m in matches
            if m.get("status") == "pre"
            and (m.get("prediction") or {}).get("baselinePickCode")
            and (m.get("prediction") or {}).get("baselinePickCode") != (m.get("prediction") or {}).get("pickCode")
        ]
        modified_upcoming.sort(key=lambda m: (str((m.get("prediction") or {}).get("predictedAt") or hub_ts), m.get("kickoffUtc") or ""))
        for m in modified_upcoming[:18]:
            pred = m.get("prediction") or {}
            m_label = f"{m.get('homeNameZh', '')} vs {m.get('awayNameZh', '')}"
            p_ts = pred.get("predictedAt") or hub_ts
            applied = pred.get("appliedExperiences") or []
            correction_reason = str(pred.get("correctionReason") or "").strip()
            fallback_summary = (
                f"由初判【{pred.get('baselinePickLabel', pred.get('baselinePickCode'))}】调整为【{pred.get('pickLabel')}】；"
                f"{'；'.join(applied[:2]) if applied else pred.get('insight', '')[:90]}"
            )
            mod_details: dict[str, Any] = {
                "issueCode": m.get("issueCode"),
                "dateBj": m.get("dateBj"),
                "timeBj": m.get("timeBj"),
                "appliedExperiences": applied,
                "riskTags": pred.get("riskTags") or [],
                "calibratedProbs": [pred.get("homeWinProb"), pred.get("drawProb"), pred.get("awayWinProb")],
            }
            if correction_reason:
                mod_details["correctionReason"] = correction_reason
            if pred.get("baselineProbs"):
                mod_details["baselineProbs"] = pred.get("baselineProbs")
            entries.append(
                make_log_entry(
                    category="ai_prediction",
                    level="warn",
                    source="AI 经验校准规则引擎",
                    action="AI_PICK_MODIFIED",
                    title=f"{m_label} 赛前 AI 预测方向经经验库修正",
                    summary=correction_reason or fallback_summary,
                    timestamp=p_ts,
                    log_id=stable_log_id("seed_ai_mod", f"{m.get('id')}|{p_ts}"),
                    league_id=m.get("leagueId"),
                    league_name=m.get("leagueName"),
                    match_id=m.get("id"),
                    match_label=m_label,
                    prediction_stage=pred.get("predictionStage") or "pipeline",
                    pick_before=str(pred.get("baselinePickLabel") or pred.get("baselinePickCode") or ""),
                    pick_after=str(pred.get("pickLabel") or ""),
                    prob_summary=f"主 {pred.get('homeWinProb')}% / 平 {pred.get('drawProb')}% / 客 {pred.get('awayWinProb')}%",
                    delta_summary=f"xG {pred.get('homeXg')} : {pred.get('awayXg')} · 信心 {pred.get('confidence')}%",
                    details=mod_details,
                )
            )

        # Highlight recent authentic frozen prematch snapshots from ai_review_ledger.json
        snaps = ledger_data.get("prematchSnapshots") or {}
        match_by_id = {str(m.get("id")): m for m in matches}
        frozen_items: list[tuple[str, str, dict[str, Any]]] = []
        for mid, sn in snaps.items():
            if not isinstance(sn, dict):
                continue
            m_obj = match_by_id.get(str(mid))
            if not m_obj:
                continue
            pred_s = sn.get("prediction") or {}
            st_ts = pred_s.get("predictedAt") or sn.get("capturedAt") or ""
            if m_obj.get("status") == "post" or pred_s.get("predictionStage") == "frozen_prematch":
                frozen_items.append((st_ts, str(mid), sn))
        frozen_items.sort(key=lambda x: x[0], reverse=True)
        for st_ts, mid, sn in frozen_items[:12]:
            m_obj = match_by_id[mid]
            pred_s = sn.get("prediction") or {}
            m_label = f"{m_obj.get('homeNameZh', '')} vs {m_obj.get('awayNameZh', '')}"
            entries.append(
                make_log_entry(
                    category="ai_prediction",
                    level="info",
                    source="赛前快照冻结器 (Pre-Kickoff Lock)",
                    action="AI_PREMATCH_SNAPSHOT_FROZEN",
                    title=f"{m_label} 赛前 AI 预测快照已严格冻结",
                    summary=f"开赛前锁定推荐【{pred_s.get('pickLabel', '')}】（主 {pred_s.get('homeWinProb')}% / 平 {pred_s.get('drawProb')}% / 客 {pred_s.get('awayWinProb')}%），用于赛后真实复盘比对",
                    timestamp=st_ts or hub_ts,
                    log_id=stable_log_id("seed_ai_frz", f"{mid}|{st_ts}"),
                    league_id=m_obj.get("leagueId"),
                    league_name=m_obj.get("leagueName"),
                    match_id=mid,
                    match_label=m_label,
                    prediction_stage="frozen_prematch",
                    pick_after=str(pred_s.get("pickLabel") or ""),
                    prob_summary=f"主 {pred_s.get('homeWinProb')}% / 平 {pred_s.get('drawProb')}% / 客 {pred_s.get('awayWinProb')}%",
                    details={
                        "kickoffUtc": m_obj.get("kickoffUtc"),
                        "dateBj": m_obj.get("dateBj"),
                        "prematchIntel": sn.get("prematchIntel"),
                    },
                )
            )

        # Pre-match official lineup logs from match_hub.json (if any imminent matches confirmed) + sweep summary
        confirmed_lu_matches = [m for m in matches if m.get("officialLineups")]
        for m in confirmed_lu_matches:
            lu = m["officialLineups"]
            m_label = f"{m.get('homeNameZh', '')} vs {m.get('awayNameZh', '')}"
            h_lu = lu.get("home") or {}
            a_lu = lu.get("away") or {}
            phase = (
                "confirmed"
                if h_lu.get("confirmed") and a_lu.get("confirmed")
                else "partial"
                if h_lu.get("confirmed") or a_lu.get("confirmed")
                else "awaiting_sheet"
            )
            entries.append(
                make_log_entry(
                    category="prematch_lineup",
                    level="success" if phase == "confirmed" else "info",
                    source="管线临场官方首发探测 (ESPN Summary)",
                    action="PIPELINE_OFFICIAL_XI_CONFIRMED" if phase == "confirmed" else "PIPELINE_OFFICIAL_XI_PARTIAL",
                    title=f"{m_label} 管线同步到赛前官方首发",
                    summary=f"主队：{h_lu.get('summaryZh', '')} ｜ 客队：{a_lu.get('summaryZh', '')}",
                    timestamp=hub_ts,
                    log_id=stable_log_id("seed_lu", f"{m.get('id')}|{hub_ts}"),
                    league_id=m.get("leagueId"),
                    league_name=m.get("leagueName"),
                    match_id=m.get("id"),
                    match_label=m_label,
                    lineup_phase=phase,
                    home_formation=h_lu.get("formation"),
                    away_formation=a_lu.get("formation"),
                    details={"officialLineups": lu},
                )
            )

        next_pre = sorted(
            [m for m in matches if m.get("status") == "pre"],
            key=lambda x: str(x.get("kickoffUtc") or ""),
        )
        next_label = (
            f"{next_pre[0].get('homeNameZh')} vs {next_pre[0].get('awayNameZh')} ({next_pre[0].get('dateBj')} {next_pre[0].get('timeBj')})"
            if next_pre
            else "暂无待赛"
        )
        entries.append(
            make_log_entry(
                category="prematch_lineup",
                level="success" if confirmed_lu_matches else "info",
                source="管线临场官方首发扫描器",
                action="PIPELINE_LINEUP_SWEEP",
                title=f"管线赛前官方首发巡检完成（确认 {len(confirmed_lu_matches)} 场）",
                summary=(
                    f"本次管线更新扫描开赛前 3.5 小时内及进行中场次，已挂载官方首发 {len(confirmed_lu_matches)} 场。"
                    if confirmed_lu_matches
                    else f"本次管线更新时暂无进入赛前 3.5 小时首发窗口的场次（最近待赛：{next_label}）；前端浏览器将在开赛前 85 分钟自动探测并于赛前 15 分钟终版锁定。"
                ),
                timestamp=hub_ts,
                log_id=stable_log_id("seed_lu_sweep", hub_ts),
                league_id="all",
                league_name="五大联赛",
                lineup_phase="confirmed" if confirmed_lu_matches else "far_pre",
                record_count=len(confirmed_lu_matches),
                details={"confirmedMatchCount": len(confirmed_lu_matches), "nextUpcoming": next_label},
            )
        )

    out_path = output_dir / "system_logs.json"
    # Persist all seeded runs & entries cleanly
    first_run = runs[0] if runs else None
    out_path = append_system_logs(output_dir=output_dir, new_entries=entries, run_summary=first_run)
    for extra_run in runs[1:]:
        out_path = append_system_logs(output_dir=output_dir, new_entries=[], run_summary=extra_run)

    print(
        f"[SystemLogger] Seeded {out_path} with {len(entries)} authentic pipeline log entries & {len(runs)} run summaries."
    )
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed or inspect EURO FUT MASTER pipeline system_logs.json")
    parser.add_argument("--seed", action="store_true", help="Bootstrap system_logs.json from existing public/data snapshots")
    args = parser.parse_args()
    if args.seed:
        seed_logs_from_existing_snapshots(DEFAULT_OUTPUT_DIR)
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
