'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const GLOBAL_FILE = path.join(os.homedir(), '.workbuddy', 'shared-term.json');
let sessionFile = path.join(__dirname, '.session.json');
if (!fs.existsSync(sessionFile) && fs.existsSync(GLOBAL_FILE)) {
  try {
    const g = JSON.parse(fs.readFileSync(GLOBAL_FILE, 'utf8'));
    sessionFile = g.sessionFile || path.join(g.projectDir || __dirname, '.session.json');
  } catch (e) {}
}
const S = fs.existsSync(sessionFile) ? JSON.parse(fs.readFileSync(sessionFile, 'utf8')) : null;
const BASE = S ? `http://${S.host}:${S.port}` : '';
const Q = S ? 'token=' + encodeURIComponent(S.token) : '';

function opt(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

async function api(ep, method = 'GET', body) {
  if (!S) throw new Error('未找到会话信息，请先运行 start.cmd');
  const res = await fetch(BASE + ep + (ep.includes('?') ? '&' : '?') + Q, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

async function scanSessions() {
  const REG = path.join(os.homedir(), '.workbuddy', 'shared-term-sessions.json');
  let reg = {};
  if (fs.existsSync(REG)) {
    try { reg = JSON.parse(fs.readFileSync(REG, 'utf8')); } catch (e) {}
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

async function main() {
  const cmd = process.argv[2] || 'status';
  const arg1 = process.argv[3] || '';

  if (cmd === 'list') {
    const alive = await scanSessions();
    console.log(`现有 ${alive.length} 个共享终端会话 -> ${alive.length ? '加入' : '新建'}`);
    for (const a of alive) {
      console.log(JSON.stringify({
        port: a.port, url: a.item.url, shell: a.st.shell,
        shellRunning: a.st.running, clients: a.st.clients
      }));
    }
  } else if (cmd === 'join') {
    // 一条命令完成「清点 → 加入 → 写入标记命令」，用于助手或脚本加入现有会话
    const alive = await scanSessions();
    if (!alive.length) {
      console.log('现有 0 个共享终端会话 -> 新建（请先双击 start.cmd 启动服务）');
      process.exit(2);
    }
    const want = opt('port', '');
    const target = (want && alive.find(a => a.port === String(want))) || alive[0];
    const q = 'token=' + encodeURIComponent(target.item.token);
    const mark = opt('mark', 'echo 土豆已加入共享终端');
    const res = await fetch(`http://${target.item.host}:${target.port}/api/exec?${q}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: mark, settleMs: Number(opt('settle', 700)) })
    });
    const j = await res.json();
    console.log(`现有 ${alive.length} 个共享终端会话 -> 加入`);
    console.log(JSON.stringify({
      port: target.port, url: target.item.url, shell: target.st.shell,
      shellRunning: target.st.running, clients: target.st.clients
    }));
    console.log('已写入共享终端: ' + mark);
    if (j.output) process.stdout.write(j.output);
  } else if (cmd === 'status') {
    console.log(JSON.stringify(await api('/api/status'), null, 2));
  } else if (cmd === 'url') {
    console.log(S.url);
  } else if (cmd === 'exec') {
    const r = await api('/api/exec', 'POST', {
      command: arg1,
      settleMs: Number(opt('settle', 700)),
      timeoutMs: Number(opt('timeout', 20000)),
      waitFor: opt('wait', '')
    });
    process.stdout.write(r.output);
  } else if (cmd === 'send') {
    console.log(JSON.stringify(await api('/api/send', 'POST', { input: arg1 })));
  } else if (cmd === 'snapshot') {
    const r = await api('/api/snapshot?lines=' + encodeURIComponent(arg1 || '100'));
    process.stdout.write(r.lines + '\n');
  } else if (cmd === 'output') {
    const r = await api('/api/output?since=' + encodeURIComponent(arg1 || '0'));
    process.stdout.write(r.data);
    console.error(`\n[seq ${r.from} -> ${r.seq}, ${r.count} chunks]`);
  } else if (cmd === 'wait') {
    const r = await api('/api/wait?text=' + encodeURIComponent(arg1) +
      '&timeout=' + encodeURIComponent(opt('timeout', 15000)) +
      '&fromLen=' + encodeURIComponent(opt('fromLen', 0)));
    console.log(JSON.stringify(r));
  } else if (cmd === 'restart') {
    console.log(JSON.stringify(await api('/api/restart', 'POST', {})));
  } else {
    console.error('用法: node ctl.js <list|join|status|url|exec|send|snapshot|output|wait|restart> [参数]');
    console.error('  join  [--port 端口] [--mark "标记命令"]   清点并加入现有会话，写入标记命令');
    console.error('  exec  "命令" [--settle 毫秒] [--timeout 毫秒] [--wait 文本]');
    process.exit(1);
  }
}

main().catch(e => { console.error('错误:', e.message); process.exit(1); });
