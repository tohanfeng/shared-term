@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Shared Terminal - Keep This Window Open
echo 正在启动或加入共享终端...
echo 若浏览器未自动打开，请手动访问下方显示的地址。
node boot.js %*
echo.
echo 服务已停止。
pause
