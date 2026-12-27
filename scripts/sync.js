'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HOME = os.homedir();
const COMMANDS_DIR = path.join(ROOT, 'commands');
const PROJECT_DIR = ROOT.replace(/\\/g, '/');
const HOME_DIR = HOME.replace(/\\/g, '/');

function render(src) {
  return src
    .replace(/\{\{PROJECT_DIR\}\}/g, PROJECT_DIR)
    .replace(/\{\{HOME\}\}/g, HOME_DIR);
}

const pairs = [
  [path.join(ROOT, 'skill', 'SKILL.md'), path.join(HOME, '.workbuddy', 'skills', 'shared-term', 'SKILL.md')]
];

for (const name of fs.readdirSync(COMMANDS_DIR)) {
  if (name.endsWith('.md')) {
    pairs.push([path.join(COMMANDS_DIR, name), path.join(HOME, '.codebuddy', 'commands', name)]);
  }
}

const checkOnly = process.argv.includes('--check');
let diff = 0;

for (const [src, dst] of pairs) {
  const a = render(fs.readFileSync(src, 'utf8'));
  const b = fs.existsSync(dst) ? fs.readFileSync(dst, 'utf8') : null;
  const label = path.relative(HOME, dst);
  if (a === b) {
    console.log('OK      ', label);
    continue;
  }
  diff++;
  if (checkOnly) {
    console.log('DIFF    ', label);
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, a, 'utf8');
    console.log('SYNCED  ', label);
  }
}

console.log(checkOnly ? `检查完成：${diff} 处差异` : `同步完成：${pairs.length} 个入口文件`);
if (checkOnly && diff) process.exit(1);
