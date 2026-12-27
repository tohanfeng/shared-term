'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const SESSION_FILE = path.join(__dirname, '.session.json');

async function main() {
  if (fs.existsSync(SESSION_FILE)) {
    let S;
    try { S = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch (e) {}
    if (S) {
      try {
        const r = await fetch(`http://${S.host}:${S.port}/api/status?token=${S.token}`);
        if (r.ok) {
          cp.exec(`start "" "${S.url}"`, { shell: 'cmd.exe', windowsHide: true });
          console.log('共享终端已在运行，已打开会话:', S.url);
          return;
        }
      } catch (e) {}
    }
  }
  const p = cp.spawn(process.execPath,
    [path.join(__dirname, 'server.js'), ...process.argv.slice(2)],
    { stdio: 'inherit', cwd: __dirname });
  p.on('exit', code => process.exit(code || 0));
}

main();
