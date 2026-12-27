'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const pty = require('node-pty');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_FILE = path.join(__dirname, '.session.json');
const GLOBAL_FILE = path.join(os.homedir(), '.workbuddy', 'shared-term.json');
const REGISTRY_FILE = path.join(os.homedir(), '.workbuddy', 'shared-term-sessions.json');

let saved = {};
try {
  if (fs.existsSync(SESSION_FILE)) saved = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
} catch (e) {}

const PORT = Number(arg('port', process.env.ST_PORT || saved.port || 3787));
const HOST = '127.0.0.1';
const SHELL = arg('shell', process.env.ST_SHELL || saved.shell || 'cmd.exe');
const CWD = arg('cwd', process.env.ST_CWD || process.cwd());
const TOKEN = arg('token', process.env.ST_TOKEN || saved.token || crypto.randomBytes(12).toString('hex'));
let COLS = Number(arg('cols', 120));
let ROWS = Number(arg('rows', 32));
const MAX_HISTORY = 2 * 1024 * 1024;
const MAX_CHUNKS = 4000;

const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
function stripAnsi(s) {
  return s
    .replace(ANSI_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

let pendingAnsi = '';
let vRow = 1;
let vCol = 1;

// 将 ConPTY 的绝对光标定位转为相对移动，保留清屏/行擦除/SGR 序列，
// 使不同尺寸的浏览器窗口都按同一条 ANSI 字节流同步光标，不会互相错位。
function normalizeStream(s) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\x1B') {
      if (s[i + 1] === '[') {
        let j = i + 2;
        while (j < s.length && !/[A-Za-z]/.test(s[j])) j++;
        if (j >= s.length) break;
        const params = s.slice(i + 2, j);
        const cmd = s[j];
        const nums = params.split(';').map(x => x === '' ? 1 : (parseInt(x, 10) || 0));
        if (cmd === 'H' || cmd === 'f') {
          const row = Math.max(1, nums[0] || 1);
          const col = Math.max(1, nums[1] || 1);
          const dr = row - vRow;
          const dc = col - vCol;
          if (dr < 0) out += `\x1B[${-dr}A`;
          else if (dr > 0) out += `\x1B[${dr}B`;
          if (dc < 0) out += `\x1B[${-dc}D`;
          else if (dc > 0) out += `\x1B[${dc}C`;
          vRow = row;
          vCol = col;
        } else if (cmd === 'A' || cmd === 'B' || cmd === 'C' || cmd === 'D') {
          const n = Math.max(1, nums[0] || 1);
          if (cmd === 'A') vRow = Math.max(1, vRow - n);
          else if (cmd === 'B') vRow = Math.min(ROWS, vRow + n);
          else if (cmd === 'C') vCol = Math.min(COLS, vCol + n);
          else if (cmd === 'D') vCol = Math.max(1, vCol - n);
          out += `\x1B[${n}${cmd}`;
        } else if (cmd === 'J') {
          const n = nums[0] || 0;
          // ConPTY 用 3J 表示清屏并归位；xterm.js 中 3J 只清 scrollback，
          // 需补 2J + H 才能真正清屏并把光标归零。
          out += n === 3 ? '\x1B[3J\x1B[2J\x1B[H' : `\x1B[${n}J`;
          if (n === 2 || n === 3) { vRow = 1; vCol = 1; }
        } else if (cmd === 'K' || cmd === 'm' || cmd === 'h' || cmd === 'l') {
          out += `\x1B[${params}${cmd}`;
        }
        i = j + 1;
        continue;
      }
      if (s[i + 1] === ']') {
        const end = s.indexOf('\x07', i + 2);
        if (end === -1) break;
        i = end + 1;
        continue;
      }
      i += 2;
      continue;
    }
    if (ch === '\r') {
      out += '\r\n';
      vRow = Math.min(ROWS, vRow + 1);
      vCol = 1;
      i++;
      continue;
    }
    if (ch === '\n') { i++; continue; }
    out += ch;
    vCol++;
    if (vCol > COLS) { vCol = 1; vRow = Math.min(ROWS, vRow + 1); }
    i++;
  }
  return out;
}

function normalizeChunk(chunk) {
  let s = pendingAnsi + chunk;
  pendingAnsi = '';
  const lastEsc = s.lastIndexOf('\x1B');
  if (lastEsc !== -1) {
    const tail = s.slice(lastEsc);
    if (tail === '\x1B' || /^\x1B\[[0-9;?]*$/.test(tail) || /^\x1B\][^\x07\x1B]*$/.test(tail)) {
      pendingAnsi = tail;
      s = s.slice(0, lastEsc);
    }
  }
  return normalizeStream(s);
}

function fixUserInput(s) {
  return /^\s*clear\s*\r?\n?$/i.test(s) ? s.replace(/clear/i, 'cls') : s;
}

function writeInput(data) {
  if (child) child.write(fixUserInput(data));
}

let history = '';
let chunks = [];
let seq = 0;
let aiBusy = false;
let lastHumanInput = 0;
let startedAt = Date.now();
let child = null;
let clients = new Map();
let waiters = [];
let nextClientId = 1;

function broadcast(obj, except) {
  const msg = JSON.stringify(obj);
  for (const [id, c] of clients) {
    if (c.ws !== except && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(msg);
    }
  }
}

function presence() {
  return {
    type: 'presence',
    clients: Array.from(clients.values()).map(c => ({ id: c.id, mode: c.mode, label: c.label })),
    aiBusy,
    lastHumanInput
  };
}

function pushData(raw) {
  const data = normalizeChunk(raw);
  if (!data) return;
  history += data;
  if (history.length > MAX_HISTORY) {
    history = history.slice(-MAX_HISTORY);
  }
  chunks.push({ seq: ++seq, data });
  if (chunks.length > MAX_CHUNKS) {
    chunks = chunks.slice(-MAX_CHUNKS);
  }
  broadcast({ type: 'data', data, seq });
  for (let i = waiters.length - 1; i >= 0; i--) {
    const w = waiters[i];
    if (history.slice(w.fromLen).includes(w.text)) {
      clearTimeout(w.timer);
      waiters.splice(i, 1);
      w.resolve(true);
    }
  }
}

function spawnShell() {
  const shellArgs = /powershell/i.test(SHELL) ? ['-NoLogo'] : [];
  child = pty.spawn(SHELL, shellArgs, {
    name: 'Windows Console',
    cols: COLS,
    rows: ROWS,
    cwd: CWD,
    env: Object.assign({}, process.env, {
      ST_TOKEN: TOKEN,
      ST_PORT: String(PORT)
    })
  });
  child.onData(pushData);
  child.onExit(({ exitCode }) => {
    pushData(`\r\n[共享终端] shell 已退出 (code=${exitCode})，可通过 /api/restart 重启。\r\n`);
    broadcast({ type: 'exit', exitCode });
    child = null;
  });
  return child;
}

function checkAuth(req, url) {
  const h = req.headers;
  const bearer = (h.authorization || '').replace(/^Bearer\s+/i, '');
  const token = url.searchParams.get('token') || h['x-token'] || bearer;
  return token === TOKEN;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => {
      s += c;
      if (s.length > 1024 * 1024) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

function waitForText(text, timeoutMs, fromLen) {
  if (history.slice(fromLen).includes(text)) return Promise.resolve(true);
  return new Promise(resolve => {
    const w = { text, fromLen, resolve, timer: null };
    w.timer = setTimeout(() => {
      const i = waiters.indexOf(w);
      if (i >= 0) waiters.splice(i, 1);
      resolve(false);
    }, timeoutMs);
    waiters.push(w);
  });
}

function waitForSettle(fromSeq, settleMs, timeoutMs) {
  return new Promise(resolve => {
    const start = Date.now();
    let lastChange = Date.now();
    const timer = setInterval(() => {
      if (seq !== fromSeq) lastChange = Date.now();
      if (Date.now() - lastChange >= settleMs || Date.now() - start >= timeoutMs) {
        clearInterval(timer);
        resolve();
      }
    }, 80);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

function serveStatic(res, rel) {
  const safe = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
  const file = path.join(PUBLIC_DIR, safe);
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file)) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

async function handleApi(req, res, url, method) {
  const ep = url.pathname;
  if (!checkAuth(req, url)) return sendJson(res, 401, { error: 'unauthorized' });

  if (ep === '/api/status' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      running: !!child,
      pid: child ? child.pid : null,
      shell: SHELL,
      cwd: CWD,
      cols: COLS,
      rows: ROWS,
      clients: clients.size,
      aiBusy,
      lastHumanInput,
      historyBytes: history.length,
      seq,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      url: `http://${HOST}:${PORT}/?token=${TOKEN}`
    });
  }

  if (ep === '/api/send' && method === 'POST') {
    const body = await readBody(req);
    if (!child) return sendJson(res, 503, { error: 'shell not running' });
    const data = body.raw !== undefined ? String(body.raw) : String(body.input || '') + '\r';
    writeInput(data);
    return sendJson(res, 200, { ok: true, seq });
  }

  if (ep === '/api/exec' && method === 'POST') {
    const body = await readBody(req);
    if (!child) return sendJson(res, 503, { error: 'shell not running' });
    const command = String(body.command || '');
    const settleMs = Math.min(Math.max(Number(body.settleMs) || 700, 100), 10000);
    const timeoutMs = Math.min(Math.max(Number(body.timeoutMs) || 20000, 500), 120000);
    const fromLen = history.length;
    const fromSeq = seq;
    aiBusy = true;
    broadcast(presence());
    try {
      if (body.raw !== undefined) {
        writeInput(String(body.raw));
      } else {
        writeInput(command + '\r');
      }
      if (body.waitFor) {
        await waitForText(String(body.waitFor), timeoutMs, fromLen);
      } else {
        await waitForSettle(fromSeq, settleMs, timeoutMs);
      }
      return sendJson(res, 200, {
        ok: true,
        command,
        output: stripAnsi(history.slice(fromLen)),
        fromSeq,
        seq,
        fromLen,
        len: history.length
      });
    } finally {
      aiBusy = false;
      broadcast(presence());
    }
  }

  if (ep === '/api/output' && method === 'GET') {
    const since = Number(url.searchParams.get('since') || 0);
    const list = chunks.filter(c => c.seq > since);
    return sendJson(res, 200, {
      seq,
      from: since,
      count: list.length,
      data: list.map(c => c.data).join('')
    });
  }

  if (ep === '/api/snapshot' && method === 'GET') {
    const lines = Math.min(Math.max(Number(url.searchParams.get('lines') || 100), 1), 5000);
    const plain = stripAnsi(history);
    return sendJson(res, 200, { ok: true, seq, lines: plain.split('\n').slice(-lines).join('\n') });
  }

  if (ep === '/api/wait' && method === 'GET') {
    const text = url.searchParams.get('text');
    if (!text) return sendJson(res, 400, { error: 'text required' });
    const fromLen = Number(url.searchParams.get('fromLen') || 0);
    const timeoutMs = Math.min(Math.max(Number(url.searchParams.get('timeout') || 15000), 500), 120000);
    const found = await waitForText(text, timeoutMs, fromLen);
    return sendJson(res, 200, { ok: found, found, fromLen, len: history.length });
  }

  if (ep === '/api/resize' && method === 'POST') {
    const body = await readBody(req);
    const c = Math.min(Math.max(Number(body.cols) || COLS, 20), 300);
    const r = Math.min(Math.max(Number(body.rows) || ROWS, 5), 100);
    COLS = c;
    ROWS = r;
    vRow = Math.min(vRow, r);
    vCol = Math.min(vCol, c);
    if (child) child.resize(c, r);
    return sendJson(res, 200, { ok: true, cols: c, rows: r });
  }

  if (ep === '/api/restart' && method === 'POST') {
    if (child) { try { child.kill(); } catch (e) {} }
    history = '';
    chunks = [];
    seq = 0;
    pendingAnsi = '';
    vRow = 1;
    vCol = 1;
    startedAt = Date.now();
    spawnShell();
    broadcast({ type: 'restart' });
    return sendJson(res, 200, { ok: true, pid: child ? child.pid : null });
  }

  return sendJson(res, 404, { error: 'unknown endpoint' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const method = req.method;

  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url, method).catch(e => sendJson(res, 400, { error: e.message }));
    return;
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    if (!url.searchParams.get('token')) {
      res.writeHead(302, { Location: `/?token=${TOKEN}` });
      res.end();
      return;
    }
    if (!checkAuth(req, url)) {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('无效的访问令牌');
      return;
    }
    return serveStatic(res, 'index.html');
  }

  return serveStatic(res, url.pathname.replace(/^\//, ''));
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (url.pathname !== '/ws' || !checkAuth(req, url)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, ws => {
    const mode = url.searchParams.get('mode') === 'ro' ? 'ro' : 'rw';
    const label = url.searchParams.get('label') || (mode === 'ro' ? '观看者' : '地瓜');
    const client = { id: nextClientId++, ws, mode, label };
    clients.set(client.id, client);

    ws.send(JSON.stringify({
      type: 'hello',
      clientId: client.id,
      mode,
      history,
      seq,
      cols: COLS,
      rows: ROWS,
      shell: SHELL,
      cwd: CWD,
      running: !!child
    }));
    broadcast(presence());

    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch (e) { return; }
      if (msg.type === 'input' && mode === 'rw') {
        if (child) {
          writeInput(String(msg.data || ''));
          lastHumanInput = Date.now();
          broadcast({ type: 'human-input', clientId: client.id });
        }
      } else if (msg.type === 'resize') {
        const c = Math.min(Math.max(Number(msg.cols) || COLS, 20), 300);
        const r = Math.min(Math.max(Number(msg.rows) || ROWS, 5), 100);
        COLS = c;
        ROWS = r;
        vRow = Math.min(vRow, r);
        vCol = Math.min(vCol, c);
        if (child) child.resize(c, r);
      } else if (msg.type === 'takeOver') {
        aiBusy = false;
        broadcast(presence());
      }
    });

    ws.on('close', () => {
      clients.delete(client.id);
      broadcast(presence());
    });
  });
});

spawnShell();

server.listen(PORT, HOST, () => {
  const info = {
    port: PORT,
    host: HOST,
    token: TOKEN,
    shell: SHELL,
    cwd: CWD,
    pid: child ? child.pid : null,
    url: `http://${HOST}:${PORT}/?token=${TOKEN}`,
    startedAt: new Date().toISOString()
  };
  fs.writeFileSync(SESSION_FILE, JSON.stringify(info, null, 2), 'utf8');
  const entry = Object.assign({}, info, {
    sessionFile: SESSION_FILE,
    projectDir: __dirname,
    ctl: path.join(__dirname, 'ctl.js')
  });
  try {
    fs.mkdirSync(path.dirname(GLOBAL_FILE), { recursive: true });
    fs.writeFileSync(GLOBAL_FILE, JSON.stringify(entry, null, 2), 'utf8');
    let reg = {};
    if (fs.existsSync(REGISTRY_FILE)) {
      try { reg = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')); } catch (e) {}
    }
    reg[String(PORT)] = entry;
    fs.writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2), 'utf8');
  } catch (e) {}
  console.log('共享终端已启动:', info.url);
  console.log('会话信息:', SESSION_FILE);
});

process.on('SIGINT', () => {
  if (child) { try { child.kill(); } catch (e) {} }
  try {
    if (fs.existsSync(REGISTRY_FILE)) {
      const reg = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
      delete reg[String(PORT)];
      fs.writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2), 'utf8');
    }
  } catch (e) {}
  server.close(() => process.exit(0));
});
