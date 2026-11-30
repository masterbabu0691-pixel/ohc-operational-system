@echo off
REM Vyora zero-internet camp: starts the camp server (database + system + phone link).
REM Keep this window open during the camp. Press Ctrl+C in it to stop everything cleanly.
title Vyora Camp Server
cd /d "%~dp0"
node scripts\camp-server\start-all.mjs
pause
