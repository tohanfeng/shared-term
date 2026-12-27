@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Shared Terminal - Join
echo 正在加入共享终端...
node ctl.js join
echo.
pause
