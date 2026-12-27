---
name: shared-term
description: 本机 Windows 共享终端（土豆 & 地瓜同一块屏幕）的清点、接回与命令执行。This skill should be used when the user types "$共享终端"、"共享终端"、"接回共享终端"、"$共享终端 加命令"、"/共享终端"，或询问"现有几个会话、是加入还是新建"。仅操作本机 127.0.0.1 的共享终端服务，不考虑其他主机、SSH 或 Linux tmux。
agent_created: true
---

# 共享终端

## 用途

维护本机常驻共享终端服务（Windows ConPTY + WebSocket + xterm.js），让用户与 WorkBuddy 实时看到并共同操作同一块终端屏幕。项目目录：`C:\Users\hanfeng\WorkBuddy\2026-12-26-15-35-41\shared-term`。

## 响应约定

- 触发词：`$共享终端`、`/共享终端`、`共享终端`、`接回共享终端`，或 `$共享终端 <命令>`。
- 无附带命令时，只做清点并输出固定格式：`现有 N 个共享终端会话 → 加入`（或 `新建`），随后附一行 URL。不展开解释，不提其他主机。
- 附带命令时，加入后在共享终端中执行该命令，让用户实时可见。
- 明确排除：不讨论其他主机、SSH、Linux tmux socket（如 `/tmp/tmux-1000/default`、`wb_by_me`、`uuyc-terminal-session1`）。

## 标准流程

1. 清点存活会话：

   `node "C:\Users\hanfeng\WorkBuddy\2026-12-26-15-35-41\shared-term\ctl.js" list`

   该命令读取注册表 `C:\Users\hanfeng\.workbuddy\shared-term-sessions.json` 并逐个探活，输出 `现有 N 个共享终端会话 -> 加入/新建` 及每个存活实例的 URL。

2. N >= 1 时**加入**，不新建。URL 取自输出，或读取全局入口 `C:\Users\hanfeng\.workbuddy\shared-term.json`。

3. N == 0 时**新建**：让用户双击 `C:\Users\hanfeng\WorkBuddy\2026-12-26-15-35-41\shared-term\start.cmd`；如需由助手启动服务，运行 `node "C:\Users\hanfeng\WorkBuddy\2026-12-26-15-35-41\shared-term\boot.js"`。端口 3787 与 token 持久化复用，服务重启后 URL 不变。

4. 执行具体命令（仅当用户给出命令时）：

   `node "...\ctl.js" exec "<命令>"`

   命令写入同一个 ConPTY 会话，用户浏览器里逐字可见。

5. 只查看屏幕内容时使用 `node "...\ctl.js" snapshot 100`。

## 关键事实

- 服务仅监听 `127.0.0.1:3787`，当前 URL：`http://127.0.0.1:3787/?token=da82eda5f08570a41a2c684d`（以全局入口文件为准）。
- 终端会话与 WorkBuddy 的问答上下文无关：新开问答只要触发本技能，就接回同一个终端。
- 助手执行期间前端锁定键盘，用户可点「强制接管」；双方避免同时敲击同一 stdin。
- 若页面提示「shell 已退出」，运行 `node "...\ctl.js" restart` 恢复。
