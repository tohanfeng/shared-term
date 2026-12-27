@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Shared Terminal - Install
echo 安装共享终端技能与斜杠命令...
node scripts\sync.js
echo.
echo 启动或加入共享终端...
node boot.js %*
