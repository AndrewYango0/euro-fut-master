@echo off
chcp 65001 >nul
echo ================================================================
echo   EURO FUT MASTER - 每周五大联赛伤病、红黄牌禁赛与队内矛盾更新管线
echo ================================================================
cd /d "%~dp0"
python pipeline/generate_monthly_cards.py --weekly-sync
python pipeline/generate_match_hub.py
python pipeline/generate_team_formations.py
echo.
echo [完成] 本周最新伤病、累积红黄牌停赛与更衣室矛盾情报已同步至全部球员/教练卡！
pause
