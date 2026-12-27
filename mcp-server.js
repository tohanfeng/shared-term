#!/usr/bin/env node
'use strict';

// shared-term MCP Server
// 把共享终端（ConPTY + WebSocket）的能力暴露为 MCP 工具，任何支持 MCP 的
// agent（WorkBuddy / Trae / Cursor / Claude 等）配置本文件即可接入同一终端。
//
// 工作方式：stdio JSON-RPC（MCP 标准传输），本进程不持有 PTY，
// 而是通过 shared-term 服务的 HTTP API（127.0.0.1:<port>，token 鉴权）操作终端。
// 因此必须先由用户双击 start.cmd 启动共享终端服务，本 MCP 才有可操作的对象。
//
// 配置示例（加到各 agent 的 mcp 配置里）：
//   {
//     "mcpServers": {
//       "shared-term": {
//         "command": "node",
//         "args": ["<本项目目录>/mcp-server.js"]
//       }
//     }
//   }

const fs = require('fs');
const os = require('os');
const path = require('path');

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema
} = require('@modelcontextprotocol/sdk/types.js');

// ---------- 会话解析（与 ctl.js 同一套约定） ----------

const PROJECT_DIR = __dirname;
const GLOBAL_FILE = path.join(os.homedir(), '.workbuddy', 'shared-term.json');
const REGISTRY_FILE = path.join(os.homedir(), '.workbuddy', 'shared-term-sessions.json');

function loadDefaultSession() {
  let sessionFile = path.join(PROJECT_DIR, '.session.json');
  if (!fs.existsSync(sessionFile) && fs.existsSync(GLOBAL_FILE)) {
    try {
      const g = JSON.parse(fs.readFileSync(GLOBAL_FILE, 'utf8'));
      sessionFile = g.sessionFile || path.join(g.projectDir || PROJECT_DIR, '.session.json');
    } catch (e) {}
  }
  if (!fs.existsSync(sessionFile)) return null;
  try { return JSON.parse(fs.readFileSync(sessionFile, 'utf8')); } catch (e) { return null; }
}

async function scanSessions() {
  let reg = {};
  if (fs.existsSync(REGISTRY_FILE)) {
    try { reg = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')); } catch (e) {}
  }
  const alive = [];
  for (const [port, item] of Object.entries(reg)) {
    try {
      const r = await fetch(`http://${item.host}:${port}/api/status?token=${encodeURIComponent(item.token)}`);
      if (r.ok) alive.push({ port, item, st: await r.json() });
    } catch (e) {}
  }
  return alive;
}

async function callSessionApi(session, ep, method = 'GET', body) {
  const q = 'token=' + encodeURIComponent(session.token);
  const res = await fetch(`http://${session.host}:${session.port}${ep}${ep.includes('?') ? '&' : '?'}${q}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

function describeSession(port, item, st) {
  return {
    port,
    url: item.url,
    shell: st.shell,
    shellRunning: st.running,
    clients: st.clients
  };
}

// ---------- 工具实现 ----------

async function toolList() {
  const alive = await scanSessions();
  const verdict = `现有 ${alive.length} 个共享终端会话 -> ${alive.length ? '加入' : '新建'}`;
  const detail = alive.map(a => JSON.stringify(describeSession(a.port, a.item, a.st))).join('\n');
  return `${verdict}\n${detail || '（无存活实例；如需新建，请用户双击项目内 start.cmd）'}`;
}

async function toolJoin(args) {
  const alive = await scanSessions();
  if (!alive.length) {
    return '现有 0 个共享终端会话 -> 新建（请让用户双击 start.cmd 启动服务后重试）';
  }
  const target = args.port
    ? (alive.find(a => a.port === String(args.port)) || alive[0])
    : alive[0];
  const mark = args.mark || 'echo 助手已加入共享终端';
  const j = await callSessionApi(target.item, '/api/exec', 'POST', {
    command: mark,
    settleMs: Number(args.settleMs ?? 700)
  });
  return [
    `现有 ${alive.length} 个共享终端会话 -> 加入（port=${target.port}）`,
    JSON.stringify(describeSession(target.port, target.item, target.st)),
    '已写入标记命令: ' + mark,
    j.output || ''
  ].join('\n');
}

async function toolExec(args) {
  const s = loadDefaultSession();
  if (!s) throw new Error('未找到会话信息，请先让用户运行 start.cmd');
  const j = await callSessionApi(s, '/api/exec', 'POST', {
    command: args.command,
    settleMs: Number(args.settleMs ?? 700),
    timeoutMs: Number(args.timeoutMs ?? 20000),
    waitFor: args.waitFor || ''
  });
  return j.output || '(无输出)';
}

async function toolSend(args) {
  const s = loadDefaultSession();
  if (!s) throw new Error('未找到会话信息，请先让用户运行 start.cmd');
  return JSON.stringify(await callSessionApi(s, '/api/send', 'POST', { input: args.input }));
}

async function toolSnapshot(args) {
  const s = loadDefaultSession();
  if (!s) throw new Error('未找到会话信息，请先让用户运行 start.cmd');
  const j = await callSessionApi(s, '/api/snapshot?lines=' + encodeURIComponent(String(args.lines ?? 100)));
  return j.lines;
}

async function toolOutput(args) {
  const s = loadDefaultSession();
  if (!s) throw new Error('未找到会话信息，请先让用户运行 start.cmd');
  const j = await callSessionApi(s, '/api/output?since=' + encodeURIComponent(String(args.since ?? 0)));
  return `${j.data}\n[seq ${j.from} -> ${j.seq}, ${j.count} chunks]`;
}

async function toolWait(args) {
  const s = loadDefaultSession();
  if (!s) throw new Error('未找到会话信息，请先让用户运行 start.cmd');
  const j = await callSessionApi(s, '/api/wait?text=' + encodeURIComponent(args.text) +
    '&timeout=' + encodeURIComponent(String(args.timeout ?? 15000)));
  return JSON.stringify(j);
}

async function toolStatus() {
  const s = loadDefaultSession();
  if (!s) return JSON.stringify({ error: '未找到会话信息（.session.json / shared-term.json 均缺失）' });
  return JSON.stringify(await callSessionApi(s, '/api/status'), null, 2);
}

async function toolRestart() {
  const s = loadDefaultSession();
  if (!s) throw new Error('未找到会话信息，请先让用户运行 start.cmd');
  return JSON.stringify(await callSessionApi(s, '/api/restart', 'POST', {}));
}

// ---------- 工具定义 ----------

const TOOLS = [
  {
    name: 'term_list',
    description: '清点本机存活的共享终端会话，返回「现有 N 个 -> 加入/新建」与每个实例的 URL。接入共享终端前先调用它。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'term_join',
    description: '加入共享终端：清点存活实例、写入一条标记命令宣告加入（例如 echo 某某已加入）。N>=1 时加入而不是新建；N=0 时提示用户双击 start.cmd。',
    inputSchema: {
      type: 'object',
      properties: {
        mark: { type: 'string', description: '加入时写入终端的标记命令，默认 "echo 助手已加入共享终端"' },
        port: { type: 'string', description: '指定要加入的实例端口；缺省取第一个存活实例' },
        settleMs: { type: 'number', description: '等待输出稳定的毫秒数，默认 700' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'term_exec',
    description: '在共享终端里执行一条命令，用户浏览器里逐字可见，返回命令输出。执行期间前端锁定键盘。长命令请设置 timeoutMs。',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的命令，例如 git status' },
        settleMs: { type: 'number', description: '等待输出稳定的毫秒数，默认 700' },
        timeoutMs: { type: 'number', description: '整体超时毫秒数，默认 20000' },
        waitFor: { type: 'string', description: '可选：等待屏幕出现该文本后才返回' }
      },
      required: ['command'],
      additionalProperties: false
    }
  },
  {
    name: 'term_send',
    description: '向共享终端发送原始按键（不回车，可发控制字符如 \\u0003 表示 Ctrl+C）。适合交互式程序（如确认提示）。',
    inputSchema: {
      type: 'object',
      properties: { input: { type: 'string', description: '要写入 PTY stdin 的原始文本' } },
      required: ['input'],
      additionalProperties: false
    }
  },
  {
    name: 'term_snapshot',
    description: '读取共享终端当前屏幕内容的纯文本快照（默认最后 100 行），不产生新输出。',
    inputSchema: {
      type: 'object',
      properties: { lines: { type: 'number', description: '快照行数，默认 100' } },
      additionalProperties: false
    }
  },
  {
    name: 'term_output',
    description: '增量读取共享终端自 since 序号以来的原始输出流（含 ANSI 序列）。',
    inputSchema: {
      type: 'object',
      properties: { since: { type: 'number', description: '起始 seq，默认 0 表示从头' } },
      additionalProperties: false
    }
  },
  {
    name: 'term_wait',
    description: '阻塞等待共享终端屏幕出现指定文本（或超时），用于轮询长任务的完成标志。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要等待的文本' },
        timeout: { type: 'number', description: '超时毫秒数，默认 15000' }
      },
      required: ['text'],
      additionalProperties: false
    }
  },
  {
    name: 'term_status',
    description: '查看共享终端服务状态（shell 是否存活、客户端数、网格尺寸等）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'term_restart',
    description: '重启共享终端里的 shell（仅在页面提示 shell 已退出时使用；不会重启服务进程本身）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

// ---------- MCP 服务 ----------

const server = new Server(
  { name: 'shared-term', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  const impl = {
    term_list: toolList,
    term_join: toolJoin,
    term_exec: toolExec,
    term_send: toolSend,
    term_snapshot: toolSnapshot,
    term_output: toolOutput,
    term_wait: toolWait,
    term_status: toolStatus,
    term_restart: toolRestart
  }[name];

  if (!impl) {
    return { content: [{ type: 'text', text: `未知工具: ${name}` }], isError: true };
  }
  try {
    const text = await impl(args);
    return { content: [{ type: 'text', text: String(text) }] };
  } catch (e) {
    return { content: [{ type: 'text', text: `错误: ${e.message}` }], isError: true };
  }
});

// stdio 传输下绝不能向 stdout 打日志（会破坏 JSON-RPC 协议）
process.stderr.write(`[shared-term-mcp] started, project dir: ${PROJECT_DIR}\n`);

server.connect(new StdioServerTransport()).catch((e) => {
  process.stderr.write(`[shared-term-mcp] fatal: ${e.stack}\n`);
  process.exit(1);
});
