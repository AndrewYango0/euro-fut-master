#!/usr/bin/env python3
"""
EURO FUT MASTER - Pre-Kickoff Official Lineup Window Gate
Lightweight guard run by `.github/workflows/prematch-lineup-sync.yml` every 30 minutes
during European match hours (10:00-20:59 UTC / 18:00-04:59 Beijing Time).

Checks `public/data/match_hub.json` in <1s to determine whether any Top-5 League match is
currently inside the pre-kickoff official starting XI release window [T-85m .. T+10m]
and needs a fresh official lineup + closing odds pull & AI recalibration.

When no matches are imminent, outputs `should_sync=false` so the workflow exits cleanly
in seconds without making any external API requests or commits.
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
DEFAULT_HUB_FILE = PROJECT_ROOT / "public" / "data" / "match_hub.json"


def parse_iso_utc(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def write_github_output(kv: dict[str, str]) -> None:
    gh_out = os.environ.get("GITHUB_OUTPUT")
    if not gh_out:
        return
    with open(gh_out, "a", encoding="utf-8") as fh:
        for k, v in kv.items():
            clean = str(v).replace("\r", " ").replace("\n", " ")
            fh.write(f"{k}={clean}\n")


def evaluate_prematch_window(
    hub_file: Path,
    window_before_min: int = 85,
    window_after_min: int = 0,
    final_lock_min: int = 24,
) -> tuple[bool, list[dict[str, Any]]]:
    if not hub_file.exists():
        print(f"[PrematchGate] Hub file not found: {hub_file}")
        return False, []

    hub = json.loads(hub_file.read_text(encoding="utf-8"))
    matches = hub.get("matches") or []
    now_utc = datetime.now(timezone.utc)

    actionable: list[dict[str, Any]] = []
    for m in matches:
        status = m.get("status")
        # Strict pre-kickoff lock: never schedule pre-match prediction recalibration once kickoff arrives or match starts
        if status != "pre":
            continue
        ko = parse_iso_utc(m.get("kickoffUtc"))
        if ko is None:
            continue
        mins_to_ko = (ko - now_utc).total_seconds() / 60.0
        if not (max(0.0, -float(window_after_min)) < mins_to_ko <= window_before_min):
            continue

        ol = m.get("officialLineups") or {}
        h_conf = bool((ol.get("home") or {}).get("confirmed"))
        a_conf = bool((ol.get("away") or {}).get("confirmed"))
        both_conf = h_conf and a_conf
        pred = m.get("prediction") or {}
        lu_adj = bool(pred.get("lineupAdjusted"))
        last_pred_dt = parse_iso_utc(pred.get("predictedAt"))

        # Decide if this imminent match still needs an official lineup / final lock pull:
        # 1. Both official XIs not yet confirmed or AI not yet lineup-adjusted -> MUST probe!
        # 2. Inside final lock window (<= 24m before kickoff) and last lineup pull was before T-22m -> final T-15m lock check!
        reason = None
        if not (both_conf and lu_adj):
            reason = "awaiting_official_xi"
        elif mins_to_ko <= final_lock_min:
            if last_pred_dt is None:
                reason = "final_t15_lock"
            else:
                lead_at_last_pull = (ko - last_pred_dt).total_seconds() / 60.0
                if lead_at_last_pull > final_lock_min - 2:
                    reason = "final_t15_lock"

        if reason:
            actionable.append(
                {
                    "id": str(m.get("id")),
                    "leagueId": str(m.get("leagueId")),
                    "leagueName": str(m.get("leagueName")),
                    "matchLabel": f"{m.get('homeNameZh', '')} vs {m.get('awayNameZh', '')}",
                    "dateBj": str(m.get("dateBj", "")),
                    "timeBj": str(m.get("timeBj", "")),
                    "minutesToKickoff": round(mins_to_ko, 1),
                    "reason": reason,
                }
            )

    actionable.sort(key=lambda x: x["minutesToKickoff"])
    return len(actionable) > 0, actionable


def main() -> None:
    parser = argparse.ArgumentParser(description="Check if any Top-5 League match is in pre-kickoff lineup window")
    parser.add_argument("--hub", type=Path, default=DEFAULT_HUB_FILE, help="Path to public/data/match_hub.json")
    parser.add_argument("--window-before", type=int, default=85, help="Minutes before kickoff to start probing")
    parser.add_argument("--window-after", type=int, default=0, help="Hard pre-kickoff cutoff (0 = lock strictly at kickoff)")
    parser.add_argument("--force", action="store_true", help="Always output should_sync=true")
    args = parser.parse_args()

    should_sync, items = evaluate_prematch_window(
        hub_file=args.hub,
        window_before_min=args.window_before,
        window_after_min=args.window_after,
    )
    if args.force:
        should_sync = True

    if items:
        summary = ", ".join(
            f"{it['leagueName']} {it['matchLabel']} (T-{int(round(it['minutesToKickoff']))}m/{it['reason']})"
            for it in items[:8]
        )
        print(f"[PrematchGate] ACTIVE ({len(items)} matches): {summary}")
    else:
        summary = "No imminent matches within pre-kickoff official lineup window"
        print(f"[PrematchGate] IDLE: {summary} (force={args.force})")

    write_github_output(
        {
            "should_sync": "true" if should_sync else "false",
            "imminent_count": str(len(items)),
            "summary": summary,
        }
    )


if __name__ == "__main__":
    main()
