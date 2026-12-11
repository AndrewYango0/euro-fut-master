#!/usr/bin/env python3
"""
Fetches real official portraits from Transfermarkt (`img.a.transfermarkt.technology/portrait/big/...`)
for all 96 European Top-5 League Head Coaches and any squad players missing an EA Sports FC cutout.
Saves results into `pipeline/portraits_registry.json` (excluding `default.jpg` placeholders).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import html
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from generate_monthly_cards import COACHES_FILE, MONTHS_DIR, PORTRAITS_FILE, norm_text  # noqa: E402

CURL_BIN = shutil.which("curl.exe") or shutil.which("curl") or "curl"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

TM_COMPETITIONS = [
    ("premier-league", "GB1"),
    ("championship", "GB2"),
    ("laliga", "ES1"),
    ("laliga2", "ES2"),
    ("serie-a", "IT1"),
    ("serie-b", "IT2"),
    ("bundesliga", "L1"),
    ("2-bundesliga", "L2"),
    ("ligue-1", "FR1"),
    ("ligue-2", "FR2"),
]


def fetch_html(url: str, timeout: int = 15, retries: int = 3) -> str:
    for attempt in range(retries):
        try:
            proc = subprocess.run(
                [CURL_BIN, "-sSL", "--max-time", str(timeout), "-A", UA, url],
                capture_output=True,
                timeout=timeout + 5,
            )
            if proc.returncode == 0 and proc.stdout:
                return proc.stdout.decode("utf-8", "ignore")
            if timeout <= 2:
                raise RuntimeError(f"curl exit {proc.returncode}")
        except Exception:
            if timeout <= 2 or attempt == retries - 1:
                raise
        time.sleep(0.6 * (attempt + 1))
    return ""


def upgrade_tm_portrait(url: str) -> str:
    if not url or "default.jpg" in url or "default.png" in url:
        return ""
    clean = html.unescape(url).strip()
    return re.sub(r"/portrait/(?:small|medium|header)/", "/portrait/big/", clean)


def search_person_portrait(name: str, prefer_trainer: bool, timeout: int = 15) -> str:
    q = urllib.parse.quote(name)
    url = f"https://www.transfermarkt.com/schnellsuche/ergebnis/schnellsuche?query={q}"
    try:
        page = fetch_html(url, timeout=timeout)
    except Exception:
        return ""
    if not page:
        return ""

    # Split into table rows so we can check whether a row belongs to /profil/trainer/ vs /profil/spieler/
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", page, flags=re.S)
    trainer_hits: list[str] = []
    player_hits: list[str] = []
    any_hits: list[str] = []

    target_tokens = set(norm_text(name).split())

    for row in rows:
        imgs = re.findall(
            r'(?:src|data-src)="(https://img\.a\.transfermarkt\.technology/portrait/[^"]+)"',
            row,
        )
        valid_imgs = [upgrade_tm_portrait(u) for u in imgs if upgrade_tm_portrait(u)]
        if not valid_imgs:
            continue

        alts = re.findall(r'(?:alt|title)="([^"]+)"', row)
        name_ok = False
        for a in alts:
            atoks = set(norm_text(html.unescape(a)).split())
            if atoks and (atoks == target_tokens or len(atoks & target_tokens) >= min(2, len(target_tokens))):
                name_ok = True
                break

        img_url = valid_imgs[0]
        if "/profil/trainer/" in row:
            if name_ok:
                trainer_hits.insert(0, img_url)
            else:
                trainer_hits.append(img_url)
        elif "/profil/spieler/" in row:
            if name_ok:
                player_hits.insert(0, img_url)
            else:
                player_hits.append(img_url)
        elif name_ok:
            any_hits.append(img_url)

    if prefer_trainer:
        for pool in (trainer_hits, player_hits, any_hits):
            if pool:
                return pool[0]
    else:
        for pool in (player_hits, any_hits, trainer_hits):
            if pool:
                return pool[0]
    return ""


def scrape_all_kader_portraits(timeout: int = 15) -> dict[str, str]:
    print("[Portraits] Discovering club squad pages across Top-5 Leagues (Div 1 & Div 2)...")
    kader_urls: set[str] = set()

    def pull_comp(item: tuple[str, str]) -> list[str]:
        slug, code = item
        h = fetch_html(f"https://www.transfermarkt.com/{slug}/startseite/wettbewerb/{code}", timeout=timeout)
        links = re.findall(r'href="(/[^"\'\s]+/startseite/verein/\d+)(?:/saison_id/\d+)?"', h)
        return [f"https://www.transfermarkt.com{l.replace('/startseite/', '/kader/')}/plus/0" for l in set(links)]

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for res in pool.map(pull_comp, TM_COMPETITIONS):
            kader_urls.update(res)

    print(f"[Portraits] Scraping {len(kader_urls)} club squad pages for real player portraits...")
    player_map: dict[str, str] = {}

    def pull_kader(kurl: str) -> list[tuple[str, str]]:
        try:
            hk = fetch_html(kurl, timeout=timeout)
        except Exception:
            return []
        found: list[tuple[str, str]] = []
        # Match <img ... data-src="https://img.a.transfermarkt.technology/portrait/..." ... alt="Player Name" ...>
        for tag in re.findall(r"<img[^>]+transfermarkt\.technology/portrait/[^>]+>", hk):
            um = re.search(r'(?:data-src|src)="(https://img\.a\.transfermarkt\.technology/portrait/[^"]+)"', tag)
            am = re.search(r'alt="([^"]+)"', tag)
            if um and am:
                big = upgrade_tm_portrait(um.group(1))
                pname = norm_text(html.unescape(am.group(1)))
                if big and pname:
                    found.append((pname, big))
        return found

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        futs = [pool.submit(pull_kader, u) for u in sorted(kader_urls)]
        done = 0
        for f in concurrent.futures.as_completed(futs):
            done += 1
            for k, v in f.result():
                player_map.setdefault(k, v)
            if done % 50 == 0 or done == len(futs):
                print(f"  [Kader] {done}/{len(futs)} clubs scanned -> {len(player_map)} real player photos indexed")

    return player_map


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--timeout", type=int, default=15)
    args = parser.parse_args()

    existing = {"coaches": {}, "players": {}}
    if PORTRAITS_FILE.exists():
        try:
            existing = json.loads(PORTRAITS_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass

    coaches_reg = json.loads(COACHES_FILE.read_text(encoding="utf-8"))
    coach_names = sorted({info["coach"] for info in coaches_reg.values() if info.get("coach")})

    # Quick connectivity check on first coach (fails fast in sandbox)
    first_test = fetch_html(
        f"https://www.transfermarkt.com/schnellsuche/ergebnis/schnellsuche?query={urllib.parse.quote(coach_names[0])}",
        timeout=args.timeout,
        retries=1 if args.timeout <= 2 else 3,
    )
    if not first_test:
        raise RuntimeError("Cannot reach www.transfermarkt.com")

    print(f"[Portraits] Fetching official manager portraits for all {len(coach_names)} Head Coaches...")
    coach_portraits: dict[str, str] = dict(existing.get("coaches") or {})

    def fetch_one_coach(cname: str) -> tuple[str, str]:
        if coach_portraits.get(cname):
            return cname, coach_portraits[cname]
        return cname, search_person_portrait(cname, prefer_trainer=True, timeout=args.timeout)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for cname, purl in pool.map(fetch_one_coach, coach_names):
            if purl:
                coach_portraits[cname] = purl
                coach_portraits[norm_text(cname)] = purl

    matched_coaches = sum(1 for cn in coach_names if coach_portraits.get(cn))
    print(f"  [Coaches] Found real portraits for {matched_coaches}/{len(coach_names)} Head Coaches!")

    # Bulk squad portrait scrape for non-EA players
    player_portraits: dict[str, str] = dict(existing.get("players") or {})
    kader_map = scrape_all_kader_portraits(timeout=args.timeout)
    player_portraits.update(kader_map)

    # Check latest monthly dataset for any remaining players still missing avatarUrl
    latest_files = sorted(MONTHS_DIR.glob("*.json"))
    if latest_files:
        ds = json.loads(latest_files[-1].read_text(encoding="utf-8"))
        still_missing: list[str] = []
        seen_nk: set[str] = set()
        for c in ds.get("cards", []):
            if c.get("role") != "player" or c.get("avatarUrl"):
                continue
            nk = norm_text(c["name"])
            if nk and nk not in player_portraits and nk not in seen_nk:
                seen_nk.add(nk)
                still_missing.append(c["name"])

        print(f"[Portraits] Direct-searching {len(still_missing)} remaining young/reserve players...")
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            futs = {pool.submit(search_person_portrait, nm, False, args.timeout): nm for nm in still_missing}
            for fut in concurrent.futures.as_completed(futs):
                nm = futs[fut]
                purl = fut.result()
                if purl:
                    player_portraits[norm_text(nm)] = purl

    payload = {
        "coaches": dict(sorted(coach_portraits.items())),
        "players": dict(sorted(player_portraits.items())),
    }
    PORTRAITS_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[DONE] Saved {PORTRAITS_FILE} -> {matched_coaches}/{len(coach_names)} coaches, {len(player_portraits)} player portraits."
    )


if __name__ == "__main__":
    main()
