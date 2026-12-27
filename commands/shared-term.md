---
description: "清点本机共享终端会话（加入/新建），带参数时在共享终端执行该命令"
argument-hint: "[要执行的命令]"
allowed-tools: Bash(node:*)
---

调用 `shared-term` 技能。

本机共享终端清点结果：
!`node "C:/Users/hanfeng/WorkBuddy/2026-12-26-15-35-41/shared-term/ctl.js" list`

按结果只回答一行：`现有 N 个共享终端会话 → 加入`（或 `新建`），并附一行 URL。若参数 `$ARGUMENTS` 非空，则在共享终端中执行该命令。
