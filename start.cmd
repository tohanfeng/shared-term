@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Shared Terminal - Keep This Window Open
echo 正在启动或加入共享终端...
node boot.js %*
echo.
echo 服务已停止。
pause
