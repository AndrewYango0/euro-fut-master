@echo off
chcp 65001 >nul
echo ========================================================
echo   EURO FUT MASTER - 每月五大联赛球员与主帅角色卡更新管线
echo ========================================================
cd /d "%~dp0"
python pipeline/generate_monthly_cards.py --auto-sync
python pipeline/generate_match_hub.py --refresh
python pipeline/generate_team_formations.py
echo.
echo [完成] 当月最新角色卡快照与赛事比分/指数资料库已更新至 public/data/ ！
pause
