---
name: shared-term
description: 本机 Windows 共享终端（土豆 & 地瓜同一块屏幕）的清点、接回与命令执行。This skill should be used when the user types "$共享终端"、"共享终端"、"接回共享终端"、"$共享终端 加命令"、"/共享终端"，或询问"现有几个会话、是加入还是新建"。仅操作本机 127.0.0.1 的共享终端服务，不考虑其他主机、SSH 或 Linux tmux。
agent_created: true
---

# 共享终端

## 用途

维护本机常驻共享终端服务（Windows ConPTY + WebSocket + xterm.js），让用户与 WorkBuddy 实时看到并共同操作同一块终端屏幕。项目目录：`{{PROJECT_DIR}}`。

## 响应约定

- 触发词：`$共享终端`、`/共享终端`、`共享终端`、`接回共享终端`，或 `$共享终端 <命令>`。
- 无附带命令时，只做清点并输出固定格式：`现有 N 个共享终端会话 → 加入`（或 `新建`），随后附一行 URL。不展开解释，不提其他主机。
- 附带命令时，加入后在共享终端中执行该命令，让用户实时可见。
- **默认执行通道**：凡是需要操作 `{{PROJECT_DIR}}` 内项目的命令（git / npm / 构建 / 测试等），默认写进共享终端执行，让用户在同一块屏幕上实时看到全过程；只有纯查询、临时排查或会终止 shell 的命令（如 `exit`、`taskkill`）才使用后台终端。
- 明确排除：不讨论其他主机、SSH、Linux tmux socket（如 `/tmp/tmux-1000/default`、`wb_by_me`、`uuyc-terminal-session1`）。

## 标准流程

1. 清点存活会话：

   `node "{{PROJECT_DIR}}/ctl.js" list`

   该命令读取注册表 `{{HOME}}/.workbuddy/shared-term-sessions.json` 并逐个探活，输出 `现有 N 个共享终端会话 -> 加入/新建` 及每个存活实例的 URL。

2. N >= 1 时**加入**，不新建。URL 取自输出，或读取全局入口 `{{HOME}}/.workbuddy/shared-term.json`。

   也可以一步完成「清点 + 加入 + 写入标记命令」：

   `node "{{PROJECT_DIR}}/ctl.js" join`

   输出同样是 `现有 N 个共享终端会话 -> 加入` 与 URL，并在共享终端里留下一条标记命令（默认 `echo 土豆已加入共享终端`，可用 `--mark` 改写、`--port` 指定实例）。

3. N == 0 时**新建**：让用户双击 `{{PROJECT_DIR}}/start.cmd`；如需由助手启动服务，运行 `node "{{PROJECT_DIR}}/boot.js"`。端口 3787 与 token 持久化复用，服务重启后 URL 不变。

4. 执行具体命令（用户给出命令，或需要操作项目目录时）：

   `node "{{PROJECT_DIR}}/ctl.js" exec "<命令>"`

   命令写入同一个 ConPTY 会话，用户浏览器里逐字可见。执行期间前端自动锁定键盘并显示「执行中」，避免双方同时输入。

5. 只查看屏幕内容时使用 `node "{{PROJECT_DIR}}/ctl.js" snapshot 100`。

## 关键事实

- 服务仅监听 `127.0.0.1:3787`，访问 URL 形如 `http://127.0.0.1:3787/?token=<TOKEN>`（以全局入口文件 `{{HOME}}/.workbuddy/shared-term.json` 为准）。
- 终端会话与 WorkBuddy 的问答上下文无关：新开问答只要触发本技能，就接回同一个终端。
- 助手执行期间前端锁定键盘，用户可点「强制接管」；双方避免同时敲击同一 stdin。
- 若页面提示「shell 已退出」，运行 `node "{{PROJECT_DIR}}/ctl.js" restart` 恢复。
- 终端为 UTF-8 代码页（服务端 spawn shell 时自动 `chcp 65001`），浏览器与终端中文一致；若看到中文乱码，先查该工具是否输出 GBK（Git 用 `git config --global i18n.logOutputEncoding utf-8` 修正），不要去改前端解码。
- 项目目录里的命令一律写进共享终端执行；改代码后若需重启**服务进程**（非 shell），由用户双击 `start.cmd` 完成，助手不要擅自结束服务。
- 共享终端的 PATH 已自动补上 Git 的 `usr\bin`，`ls`/`grep`/`head`/`tail`/`cat` 等 Unix 工具可直接用，不必为这些命令切到后台 bash。
- 终端能力已封装为 MCP server（`{{PROJECT_DIR}}/mcp-server.js`，工具 `term_list/term_join/term_exec/term_send/term_snapshot/term_output/term_wait/term_status/term_restart`）；若当前会话已加载该 MCP，优先用 MCP 工具操作共享终端，否则用上面的 ctl.js 命令。
