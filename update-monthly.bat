@echo off
chcp 65001 >nul
echo ========================================================
echo   EURO FUT MASTER - 每月五大联赛球员与主帅角色卡更新管线
echo ========================================================
cd /d "%~dp0"
python pipeline/generate_monthly_cards.py --auto-sync
echo.
echo [完成] 当月最新角色卡快照已更新至 public/data/ ！
pause
