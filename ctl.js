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

async function main() {
  const cmd = process.argv[2] || 'status';
  const arg1 = process.argv[3] || '';

  if (cmd === 'list') {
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
    console.log(`现有 ${alive.length} 个共享终端会话 -> ${alive.length ? '加入' : '新建'}`);
    for (const a of alive) {
      console.log(JSON.stringify({
        port: a.port, url: a.item.url, shell: a.st.shell,
        shellRunning: a.st.running, clients: a.st.clients
      }));
    }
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
    console.error('用法: node ctl.js <list|status|url|exec|send|snapshot|output|wait|restart> [参数]');
    process.exit(1);
  }
}

main().catch(e => { console.error('错误:', e.message); process.exit(1); });
