# shared-term

Windows 原生共享终端：让**人**与 **AI 助手（WorkBuddy）**实时看到并共同操作同一块终端屏幕，体验对标 `tmux` 的共享会话，但不依赖 WSL、MSYS2 或 Linux tmux。

- 常驻 `node-pty` Windows ConPTY 会话，双方输入汇聚到同一个 stdin
- 浏览器端 xterm.js 实时显示，断线重连自动回放最近 2 MB 输出历史
- HTTP 控制 API + CLI，AI 执行命令时全程在用户屏幕上可见
- 只读观看模式、键盘锁与「强制接管」、双方清屏同步
- 与 WorkBuddy 技能 / 斜杠命令打通，新问答也能接回同一会话

## 工作原理

```
  AI 助手 (WorkBuddy) ── HTTP /api/exec ──┐
                                          ├──> 同一个常驻 ConPTY (cmd.exe / powershell.exe)
  用户 (浏览器 / xterm.js) ── WebSocket ──┘          │
                                                     └──> 输出实时广播给所有客户端
```

服务端用 `node-pty` 创建真实 ConPTY 子进程；所有客户端（浏览器与 AI 控制接口）共享这一个 PTY 的输入和输出流。服务端不解析 ANSI：ConPTY 输出的原始字节直接透传给 xterm.js，光标定位、清屏、颜色等全部由 xterm.js 自己解析。服务端维护唯一权威字符网格（`cols × rows`，默认 `120 × 32`），客户端**不自动上报尺寸**，只按该网格渲染并等比缩放适配容器；需要换网格时用页面右上角「网格」按钮或 `/api/resize` 显式调整，服务端同步 `pty.resize()` 并广播给所有窗口。因此窄窗口不会压窄共享 PTY、不会触发 cmd 反复重绘提示符，不同宽度的浏览器窗口始终看到同一份画面，光标位置对齐。

服务只监听 `127.0.0.1`，所有 HTTP / WebSocket 接口均需 token 鉴权。

## 环境要求

- Windows 10 / 11
- Node.js 18+（已在 Node 22 上验证）
- npm
- 可选：WorkBuddy 桌面端（用于 `/共享终端` 技能与斜杠命令）

终端默认使用 UTF-8 代码页，浏览器与终端的中文始终一致。若希望 Git 也按 UTF-8 输出（提交信息、中文路径），执行一次：

```bash
git config --global i18n.logOutputEncoding utf-8
```

## 快速开始

```bash
npm install
```

然后**双击 `start.cmd`**（或执行 `npm start`）：

- 若服务未运行：启动常驻服务，并自动打开浏览器进入共享终端；
- 若服务已在运行：直接打开浏览器加入原有会话，不会重复起服务。

首次启动会在项目目录生成 `.session.json`，包含固定端口 `3787`、随机 token 与访问地址：

```
http://127.0.0.1:3787/?token=<your-token>
```

该端口与 token 会持久化复用，服务重启后链接不变。保持启动它的窗口开启即可维持服务常驻；关闭窗口会结束服务与 PTY 子进程。

### 首次安装 WorkBuddy 技能与斜杠命令

双击 `install.cmd`，等价于：

```bash
npm run setup      # 同步 skill 与 commands 到用户目录
npm start          # 启动或加入共享终端
```

同步目标：

| 项目内源码 | 安装位置 |
|---|---|
| `skill/SKILL.md` | `~/.workbuddy/skills/shared-term/SKILL.md` |
| `commands/共享终端.md` | `~/.codebuddy/commands/共享终端.md` |
| `commands/shared-term.md` | `~/.codebuddy/commands/shared-term.md` |

项目内源码使用 `{{PROJECT_DIR}}` 与 `{{HOME}}` 占位符，不写死任何机器路径；同步时由 `scripts/sync.js` 自动注入当前项目目录与用户主目录（统一为正斜杠形式）。用 `npm run check` 可校验项目源码与已安装入口是否一致。

## 使用教程

### 第 1 步：启动并敲下第一条命令

1. 双击 `start.cmd`，保持弹出的黑色窗口开启（它是常驻服务，关掉即停止）。
2. 浏览器会自动打开 `http://127.0.0.1:3787/?token=...`，顶部显示绿色圆点「已连接」和「读写协作」。
3. 直接在终端里敲 `dir` 回车，输出会实时出现；再敲 `cls` 清屏（输入 `clear` 也会自动转成 `cls`）。

顶部状态栏含义：

| 显示 | 含义 |
|---|---|
| 连接中 / 已连接 / 重连中 | WebSocket 连接状态，断线会自动重连并回放历史 |
| 读写协作 / 只读观看 | 当前页面能否输入 |
| N 人在线 | 同时 attach 到该会话的客户端数 |
| 空闲 / 土豆执行中 | AI 是否正在往该会话写命令 |

### 第 2 步：两个人或人机同屏协作

1. 点右上角「**复制协同链接**」，把带 token 的地址发给对方，或在同一台机器再开一个浏览器标签页打开它。
2. 两个窗口看到的是**同一块屏幕**：任一方敲命令、清屏、重启，另一方实时同步。
3. 只需要对方观看、不允许输入时，点「**只读链接**」生成带 `mode=ro` 的地址；只读窗口的键盘被锁定，状态栏显示「只读观看」。
4. 当 AI 正在执行时，页面自动锁键盘并提示「土豆正在输入命令，暂不可抢占键盘」；需要紧急插手时点「**强制接管**」夺回输入。
5. 点「**清屏**」会让所有客户端同时清空；点「**重启会话**」会重建 shell 进程（有二次确认，屏幕历史会清空）。

> 约定：所有人共享同一个 stdin，**不要在同一瞬间同时敲键盘**，否则字符会交错。

### 第 3 步：让 AI 在共享终端里执行命令

在 WorkBuddy 对话里直接说：

```
/共享终端 dir
```

或在任意新问答里说：

```
接回共享终端，帮我跑一下 npm test
```

助手会先清点本机会话（有则加入、不新建），然后把命令写入同一个 ConPTY。你能看到命令逐字出现在浏览器里、输出实时滚动，全程可随时接管或按 Ctrl+C 中断。

也可以不带命令，只做清点：

```
/共享终端
→ 现有 1 个共享终端会话 -> 加入
   http://127.0.0.1:3787/?token=...
```

### 第 4 步：断开、重启与新问答

- **刷新网页 / 关掉浏览器**：服务仍在后台运行，重新打开同一个链接会自动回放最近 2 MB 历史，如同 `tmux attach`。
- **WorkBuddy 重启**：无需重新配置，双击 `start.cmd` 加入；新问答里说「接回共享终端」，助手通过全局入口 `~/.workbuddy/shared-term.json` 自动定位。
- **服务进程被结束**：再双击 `start.cmd`，端口与 token 不变，链接照旧；只有 PTY 屏幕历史会重建。
- **shell 被 `exit` 掉**：页面提示「shell 已退出」，点「重启会话」或执行 `node ctl.js restart`。

### 第 5 步：换 shell、换目录、多开会话

```bash
:: 用 PowerShell 启动，并指定初始目录
node server.js --shell powershell.exe --cwd D:\project

:: 在另一个端口开一个完全独立的会话
node server.js --port 3788
```

每个端口对应独立的历史、token 和访问地址；`node ctl.js list` 会列出所有存活会话。

## 与 WorkBuddy 协作

安装技能后，在任意新问答中触发：

- `/共享终端` 或 `/shared-term`（原生斜杠命令，支持补全）
- `$共享终端`、`共享终端`、`接回共享终端`
- `/共享终端 <命令>`：加入后直接在共享终端执行该命令

无参数时，助手只清点本机存活会话并回答固定格式：

```
现有 1 个共享终端会话 -> 加入
http://127.0.0.1:3787/?token=...
```

默认执行通道：凡是需要操作项目目录内的命令（git / npm / 构建 / 测试等），助手都会写进共享终端执行，全过程在浏览器里实时可见；只有纯查询、临时排查或会终止 shell 的命令才走后台。助手执行期间浏览器端自动锁定键盘并显示「执行中」，可点「强制接管」夺回输入；双方应避免同一瞬间敲击同一个 stdin。终端会话与 WorkBuddy 的问答上下文无关，新开问答只要触发技能就接回同一块屏幕。

## 其他 agent 接入（MCP server）

共享终端的能力已封装为标准 MCP server（`mcp-server.js`），任何支持 MCP 的 agent（WorkBuddy、Trae、Cursor、Claude 等）加一条配置即可接入同一块屏幕：

```json
{
  "mcpServers": {
    "shared-term": {
      "command": "node",
      "args": ["<本项目目录>/mcp-server.js"]
    }
  }
}
```

MCP server 通过 stdio JSON-RPC 与 agent 通信，自身不持有 PTY，而是调用共享终端服务的 HTTP API，因此使用前仍需先双击 `start.cmd` 启动服务。

提供的工具：

| 工具 | 作用 |
|---|---|
| `term_list` | 清点存活会话（现有 N 个 -> 加入/新建） |
| `term_join` | 加入会话并写入标记命令宣告到场 |
| `term_exec` | 在共享终端执行命令并取回输出（用户实时可见） |
| `term_send` | 发送原始按键（含 Ctrl+C 等控制字符），适合交互式程序 |
| `term_snapshot` | 读取当前屏幕文本快照 |
| `term_output` | 增量读取原始输出流 |
| `term_wait` | 等待屏幕出现指定文本（轮询长任务） |
| `term_status` | 查看服务状态（shell 存活、客户端数、网格） |
| `term_restart` | 重启 shell（页面提示 shell 已退出时使用） |

接入约定与人类用户一致：所有客户端共享同一个 stdin/stdout，`term_exec` 执行期间浏览器锁定键盘；多个 agent 同时输入会交错，建议各自用 `term_join` 写不同的标记命令宣示身份。

WorkBuddy 的配置已写入 `~/.workbuddy/mcp.json`；在连接器管理页对该 server 点「信任」后即可使用。

## 命令行控制

```bash
node ctl.js list                  # 清点本机所有存活会话，输出「现有 N 个 -> 加入/新建」
node ctl.js join                  # 清点并加入现有会话，同时在共享终端写入一条标记命令
node ctl.js join --port 3788 --mark "echo 土豆在此"
node ctl.js status                # 查看当前会话状态（shell、cwd、在线人数、历史大小）
node ctl.js url                   # 打印访问地址
node ctl.js exec "dir"            # 在共享终端执行命令并等待输出稳定
node ctl.js exec "npm test" --wait "passed" --timeout 60000
node ctl.js send "echo hi"        # 只写入输入，不等待
node ctl.js snapshot 100          # 读取最近 100 行纯文本屏幕快照
node ctl.js output 0              # 读取 seq>0 的原始输出块
node ctl.js wait "BUILD OK"       # 等待屏幕出现指定文本
node ctl.js restart               # 重启 PTY 子进程（清空屏幕历史）
```

`ctl.js` 优先读取项目内 `.session.json`，找不到时回退到全局入口 `~/.workbuddy/shared-term.json`，因此可在任意工作目录下用绝对路径调用。

## HTTP API

所有接口需带 `?token=<TOKEN>`（或 `X-Token` / `Authorization: Bearer` 头）。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/status` | 会话状态、shell、在线人数、运行时间 |
| POST | `/api/send` | 写入原始输入或 `{ input }` |
| POST | `/api/exec` | 写入命令并等待稳定或 `waitFor`，返回纯文本输出 |
| GET | `/api/output?since=N` | 获取 `seq > N` 的原始输出块 |
| GET | `/api/snapshot?lines=100` | 最近 N 行纯文本快照 |
| GET | `/api/wait?text=...&timeout=...` | 等待屏幕出现文本 |
| POST | `/api/resize` | 调整 PTY 行列尺寸 |
| POST | `/api/restart` | 重建 shell 进程并广播 restart |

WebSocket 端点：`/ws?token=<TOKEN>&mode=rw|ro&label=<名称>`。`mode=ro` 为只读观看，输入会被服务端忽略。连接时服务端先下发 `hello`（含历史回放），随后广播 `data`、`presence`、`clear`、`exit`、`restart` 等事件。

## 配置与多实例

启动参数（也可用环境变量 `ST_PORT` / `ST_SHELL` / `ST_CWD` / `ST_TOKEN`）：

```bash
node server.js --port 3788 --shell powershell.exe --cwd D:\project
```

- `--port`：默认 `3787`
- `--shell`：默认 `cmd.exe`，可设为 `powershell.exe`
- `--cwd`：PTY 初始工作目录，默认服务所在目录
- `--cols` / `--rows`：默认 `120` × `32`
- `ST_UNIX_TOOLS`：`0` 关闭 Unix 工具集注入；给绝对路径则使用指定目录。默认开启。

### 为什么从 cmd 和从 Git Bash 启动的能力不一样

`ls`、`grep`、`head`、`tail`、`cat` 这类命令不是 Windows 自带，而是 Git Bash 的 Unix 工具集，位于 `Git\usr\bin`。系统 `PATH` 里通常只有 `Git\cmd`（仅含 `git.exe`），因此：

- 从 Git Bash 启动服务 → 子进程继承 Git Bash 的 `PATH` → 共享终端里能敲 `ls`；
- 双击 `start.cmd` 启动服务 → 继承 explorer 的系统 `PATH` → 敲 `ls` 报「不是内部或外部命令」。

服务端会自动探测 Git 的 `usr\bin` 并**追加**到 `PATH` 末尾，使两种启动方式能力一致。放末尾是有意为之：Windows 自带的同名命令（`find.exe`、`sort.exe`）仍优先命中系统目录，不改变既有脚本行为。

每个实例在 `~/.workbuddy/shared-term-sessions.json` 里按端口独立登记（端口 → token → URL），`ctl.js list` 会逐个探活；项目内 `.session.json` 与全局入口 `~/.workbuddy/shared-term.json` 始终指向**最后启动**的那个实例。

## 目录结构

```
shared-term/
├── server.js                  ConPTY + WebSocket 广播 + HTTP API + 输出规范化
├── boot.js                    启动或加入（探测存活服务后直接开浏览器）
├── ctl.js                     命令行控制工具
├── mcp-server.js              MCP server（供任意 MCP agent 接入同一终端）
├── start.cmd                  一键启动或加入
├── join.cmd                   一键加入现有会话（清点 + 写入标记命令）
├── install.cmd                同步技能与命令 + 启动或加入
├── public/
│   ├── index.html             xterm.js 前端界面
│   └── vendor/                本地化 xterm.js / addon-fit / CSS（离线可用）
├── skill/SKILL.md             用户级技能源码
├── commands/                  斜杠命令源码（中英文别名）
├── scripts/sync.js            技能与命令同步 / --check 校验
├── package.json
└── .gitignore
```

运行时生成且不入库：`.session.json`、`node_modules/`、`.alive.tmp`、`*.log`。

## 常见问题

**输入 `clear` 报 `terminals database is inaccessible`**
cmd 没有内置 `clear`，会调用 Git Bash 的 `clear.exe`。服务端已把 `clear` 自动映射为 `cls`，ConPTY 的清屏序列会同步给所有客户端；直接使用 `cls` 或点页面右上角「清屏」按钮即可。

**页面里的中文变成乱码**
终端以 UTF-8 代码页运行，服务端启动 shell 时会自动执行 `chcp 65001`（见 `server.js` 的 `spawnShell`），保证「命令输出 → ConPTY → xterm.js」全链路一致。若仍有个别工具输出乱码，说明该工具固定输出 GBK 字节；Git 可用 `git config --global i18n.logOutputEncoding utf-8` 修正，其它工具需自行设置输出编码。

**页面提示「shell 已退出」**
在 shell 里敲了 `exit` 或子进程异常结束。点「重启会话」，或执行 `node ctl.js restart`。

**WorkBuddy 重启后怎么加入**
端口与 token 已持久化，直接双击 `start.cmd` 或打开保存的链接；新问答里说「接回共享终端」即可让助手通过全局入口接回。若服务进程本身被结束，重新双击 `start.cmd`，链接不变，但 PTY 屏幕历史会重建（与 tmux server 退出行为一致）。

**两个窗口宽度不同，光标位置会错吗**
不会。服务端持有固定权威字符网格（默认 120×32），所有窗口都按该网格渲染并等比缩放，窄窗口不会把共享 PTY 压窄；原始 ANSI 光标定位在每个窗口都指向同一位置。需要改变列数时点右上角「网格」按钮统一切换，不会出现某一窗口硬折行而另一窗口不折行的情况。

**多人同时打字**
所有客户端共享同一个 stdin，同一时刻输入会交错，需约定谁在输入。只读观看可用页面上的「只读链接」按钮（带 `mode=ro`）。

**迁移到别的机器**
复制项目目录（可不含 `node_modules` 与 `.session.json`），执行 `npm install` 后双击 `install.cmd`。技能与命令源码不含硬编码路径，`npm run setup` 会自动按当前位置注入路径，无需手工修改。

## 安全说明

服务仅绑定本机回环地址 `127.0.0.1`，不对外暴露；页面、API 与 WebSocket 均要求 token。token 相当于该终端的完整控制权，请勿把带 token 的链接分享给不受信任的人；需要给他人观看时请使用「只读链接」。在此终端中执行的命令以启动服务的 Windows 用户权限运行。

## License

ISC
