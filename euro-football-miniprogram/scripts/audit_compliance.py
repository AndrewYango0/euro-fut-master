#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
微信小程序提审红线自动化合规扫描脚本
扫描实际交付目录（miniprogram/、cloudfunctions/、cloud-data/、project.config.json），
确保不存在任何涉彩/赔率/盘口词汇、未授权商标词、第三方未备案外链或更衣室八卦标题。
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
MP_ROOT = SCRIPT_DIR.parent

SCAN_TARGETS = [
    MP_ROOT / "miniprogram",
    MP_ROOT / "cloudfunctions",
    MP_ROOT / "cloud-data",
    MP_ROOT / "project.config.json",
]

TEXT_EXTS = {".js", ".json", ".wxml", ".wxss", ".wxs"}

FORBIDDEN_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("涉彩/赔率词: 赔率", re.compile(r"赔率")),
    ("涉彩/盘口词: 亚盘", re.compile(r"亚盘")),
    ("涉彩/盘口词: 欧指", re.compile(r"欧指")),
    ("涉彩/盘口词: 大小球", re.compile(r"大小球")),
    ("涉彩/盘口词: 让球盘/赢盘", re.compile(r"让球|赢盘|输盘|走盘|handicap", re.I)),
    ("涉彩/盘口词: 盘口/盘路", re.compile(r"盘口|盘路")),
    ("涉彩/预测词: 波胆/稳胆/设胆", re.compile(r"波胆|稳胆|设胆")),
    ("涉彩/过关词: 串关/2串1/拆注/过关计算", re.compile(r"串关|2串1|3串1|拆注|复式过关")),
    ("涉彩/彩票词: 足彩/竞彩/博彩/投注", re.compile(r"足彩|竞彩|博彩|投注|赌球")),
    ("竞彩赛事编号: 周X001", re.compile(r"周[一二三四五六日]\d{3}")),
    ("盘口字段残留: odds/ahWinPct", re.compile(r'"odds"\s*:|"ahWinPct"\s*:|"overUnderTable"\s*:')),
    ("品牌商标词: FIFA / FUT / EA Sports", re.compile(r"\bFIFA\b|\bFUT\b|EA\s*Sports|\bEA\s*FC\b", re.I)),
    ("海外/第三方未备案图床与接口外链", re.compile(r"espncdn\.com|pulse\.ea\.com|transfermarkt|githubusercontent\.com|api\.github\.com|espn\.com|googleapis\.com", re.I)),
    ("八卦资讯段落: 更衣室情报/conflictNews", re.compile(r"更衣室情报|更衣室矛盾|conflictNews")),
]


def iter_files() -> list[Path]:
    files: list[Path] = []
    for target in SCAN_TARGETS:
        if not target.exists():
            continue
        if target.is_file():
            files.append(target)
        else:
            for p in target.rglob("*"):
                if p.is_file() and p.suffix.lower() in TEXT_EXTS and "node_modules" not in p.parts:
                    files.append(p)
    return files


def main() -> int:
    files = iter_files()
    if not files:
        print("[ERROR] 未找到待扫描文件，请先运行 build_cloud_data.py")
        return 1

    violations: list[str] = []
    for fpath in files:
        rel = fpath.relative_to(MP_ROOT)
        # developers.weixin.qq.com 官方文档注释链接允许出现在 sitemap.json
        content = fpath.read_text(encoding="utf-8", errors="ignore")
        for label, pat in FORBIDDEN_PATTERNS:
            m = pat.search(content)
            if m:
                snippet = content[max(0, m.start() - 20): min(len(content), m.end() + 25)].replace("\n", " ")
                violations.append(f"  - [{label}] {rel}: ...{snippet}...")

    # 检查小程序主包体积（排除 node_modules）
    mp_dir = MP_ROOT / "miniprogram"
    total_bytes = sum(p.stat().st_size for p in mp_dir.rglob("*") if p.is_file())
    total_kb = total_bytes / 1024.0

    print(f"[合规审计] 已扫描 {len(files)} 个交付文件（含全部云端 JSON 分片与小程序源码）")
    print(f"[包体检查] miniprogram/ 主包当前总大小: {total_kb:.1f} KB / 2048.0 KB 上限 ({total_kb / 2048 * 100:.1f}%)")

    if total_bytes > 2 * 1024 * 1024:
        violations.append(f"  - [包体超限] miniprogram/ 大小 {total_kb:.1f} KB 超过微信小程序 2048 KB 主包限制！")

    if violations:
        print("\n[FAIL] 发现以下合规红线或体积问题：")
        for v in violations[:40]:
            print(v)
        return 1

    print("[PASS] 0 处涉彩/赔率/商标/外链/八卦违规！全部交付物符合微信小程序审核红线要求。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
