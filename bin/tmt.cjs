#!/usr/bin/env node
// TooManyTerminals CLI — talk to the daemon from any terminal.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.TMT_HOME || path.join(os.homedir(), '.toomanyterminals');
const DAEMON_FILE = path.join(DATA_DIR, 'daemon.json');

const HELP = `TooManyTerminals — organize your Claude Code sessions

Usage:
  tmt                 Open the TooManyTerminals app
  tmt new [folder]    Start a Claude session (default: current folder)
      --shell                 start a shell instead of Claude
      --name <name>           session name
      --model <model>         e.g. opus, sonnet
      --mode <mode>           permission mode, e.g. plan, acceptEdits, auto
      --worktree [name]       isolate in a new git worktree
      -p, --prompt <text>     first prompt
  tmt ls              List sessions and their status
  tmt open            Open the UI in your web browser instead of the app
  tmt url             Print the UI URL (contains the access token)
  tmt stop            Stop the daemon and every session (they resume next start)
`;

function readDaemon() {
  try {
    return JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function request(d, method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const req = http.request(
      {
        host: '127.0.0.1',
        port: d.port,
        path: p,
        method,
        headers: { 'x-tmt-token': d.token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
        timeout: 10000,
      },
      (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(b));
          } catch {
            reject(new Error('Bad response from daemon'));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Daemon did not respond')));
    req.end(data);
  });
}

async function alive(d) {
  if (!d) return false;
  try {
    return (await request(d, 'GET', '/health')).ok === true;
  } catch {
    return false;
  }
}

async function ensureDaemon() {
  let d = readDaemon();
  if (await alive(d)) return d;
  const entry = path.join(ROOT, 'dist', 'daemon', 'index.js');
  if (!fs.existsSync(entry)) throw new Error('TooManyTerminals is not built. Run "npm run build" in ' + ROOT);
  const env = { ...process.env };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  spawn(process.execPath, [entry], { detached: true, stdio: 'ignore', windowsHide: true, env, cwd: os.homedir() }).unref();
  for (let i = 0; i < 75; i++) {
    await new Promise((r) => setTimeout(r, 200));
    d = readDaemon();
    if (await alive(d)) return d;
  }
  throw new Error('Daemon did not start — see ' + path.join(DATA_DIR, 'daemon.log'));
}

function openApp() {
  let electron;
  try {
    electron = require(path.join(ROOT, 'node_modules', 'electron'));
  } catch {
    console.error('Electron is not installed. Run "npm install" in ' + ROOT + ', or use "tmt open".');
    process.exit(1);
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn(electron, [ROOT], { detached: true, stdio: 'ignore', env }).unref();
}

function openBrowser(url) {
  if (process.platform === 'win32') spawn('cmd.exe', ['/d', '/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

const ICON = { working: '◐', 'needs-input': '!', done: '✓', idle: '○', starting: '…', exited: '■', dead: '⏸' };

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === 'app') return openApp();
  if (cmd === '-h' || cmd === '--help' || cmd === 'help') return console.log(HELP);

  if (cmd === 'stop') {
    const d = readDaemon();
    if (!(await alive(d))) return console.log('Daemon is not running.');
    await request(d, 'POST', '/api/shutdown', {});
    return console.log('Stopped. Sessions will resume the next time TooManyTerminals starts.');
  }

  const d = await ensureDaemon();
  const url = `http://127.0.0.1:${d.port}/#token=${d.token}`;
  if (cmd === 'url') return console.log(url);
  if (cmd === 'open') return openBrowser(url);

  if (cmd === 'ls' || cmd === 'list' || cmd === 'status') {
    const r = await request(d, 'POST', '/api/list', {});
    if (!r.data.length) return console.log('No sessions.');
    for (const s of r.data) {
      const detail = s.status === 'needs-input' ? s.lastMessage : s.status === 'working' ? s.activity : s.lastPrompt;
      console.log(`${ICON[s.status] || '?'} ${s.status.padEnd(11)} ${s.name.padEnd(24)} ${s.cwd}${detail ? `\n                ${String(detail).slice(0, 100)}` : ''}`);
    }
    return;
  }

  if (cmd === 'new') {
    const launch = {};
    let kind = 'claude';
    let name;
    let cwd;
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      const next = () => args[++i];
      if (a === '--shell') kind = 'shell';
      else if (a === '--name') name = next();
      else if (a === '--model') launch.model = next();
      else if (a === '--mode') launch.permissionMode = next();
      else if (a === '--worktree') launch.worktree = args[i + 1] && !args[i + 1].startsWith('-') ? next() : '';
      else if (a === '-p' || a === '--prompt') launch.initialPrompt = next();
      else if (!cwd) cwd = a;
    }
    const r = await request(d, 'POST', '/api/create', { kind, name, cwd: path.resolve(cwd || process.cwd()), launch });
    if (!r.ok) throw new Error(r.error);
    console.log(`Started “${r.data.name}” (${r.data.id}) in ${r.data.cwd}`);
    return;
  }

  console.log(HELP);
  process.exitCode = 1;
}

main().catch((e) => {
  console.error('tmt:', e.message || e);
  process.exit(1);
});
