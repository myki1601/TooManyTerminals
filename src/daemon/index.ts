// TooManyTerminals daemon: owns every terminal so sessions survive the UI closing.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { APP_ROOT, DAEMON_FILE, HOOK_SCRIPT, HOOK_SETTINGS, STATUS_SCRIPT, VERSION, ensureDirs, log, writeFileAtomic } from './paths';
import { Store } from './store';
import { SessionManager } from './sessions';
import { createServer } from './server';

function probe(port: number, token: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/health', headers: { 'x-tmt-token': token }, timeout: 1500 },
      (res) => {
        let b = '';
        res.on('data', (d) => (b += d));
        res.on('end', () => {
          try {
            resolve(JSON.parse(b).ok === true);
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function installHooks() {
  fs.copyFileSync(path.join(APP_ROOT, 'hook', 'hook.cjs'), HOOK_SCRIPT);
  fs.copyFileSync(path.join(APP_ROOT, 'hook', 'statusline.cjs'), STATUS_SCRIPT);
  const nodeCmd = (file: string) => {
    const f = file.replace(/\\/g, '/');
    return /\s/.test(f) ? `node "${f}"` : `node ${f}`;
  };
  const command = nodeCmd(HOOK_SCRIPT);
  const h = [{ type: 'command', command, timeout: 10 }];
  const events = [
    'SessionStart',
    'UserPromptSubmit',
    'Notification',
    'PermissionRequest',
    'Stop',
    'StopFailure',
    'SubagentStop',
    'PreCompact',
    'SessionEnd',
  ];
  const hooks: Record<string, unknown> = {};
  for (const e of events) hooks[e] = [{ hooks: h }];
  hooks.PreToolUse = [{ matcher: '*', hooks: h }];
  hooks.PostToolUse = [{ matcher: '*', hooks: h }];
  // The status line feeds each session's context use and the plan quotas to the daemon.
  const statusLine = { type: 'command', command: nodeCmd(STATUS_SCRIPT), padding: 0 };
  writeFileAtomic(HOOK_SETTINGS, JSON.stringify({ hooks, statusLine }, null, 2));
}

async function main() {
  ensureDirs();
  try {
    const existing = JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8'));
    if (existing.pid !== process.pid && (await probe(existing.port, existing.token))) {
      log('daemon already running on port', existing.port, '— exiting');
      process.exit(0);
    }
  } catch {}

  log(`TooManyTerminals daemon ${VERSION} starting (pid ${process.pid}, node ${process.version})`);
  installHooks();
  const token = randomBytes(24).toString('hex');
  const store = new Store();
  const mgr = new SessionManager(store);

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log('shutting down');
    try {
      mgr.shutdown();
      store.saveNow();
      const cur = JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8'));
      if (cur.pid === process.pid) fs.unlinkSync(DAEMON_FILE);
    } catch {}
    setTimeout(() => process.exit(0), 300);
  };

  const { listen } = createServer(store, mgr, token, shutdown);
  const port = await listen();
  mgr.port = port;
  mgr.token = token;
  writeFileAtomic(DAEMON_FILE, JSON.stringify({ port, token, pid: process.pid, version: VERSION, startedAt: Date.now() }));
  log('listening on 127.0.0.1:' + port);
  mgr.autoRevive();

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
  process.on('uncaughtException', (e) => log('uncaught', e));
  process.on('unhandledRejection', (e) => log('unhandled rejection', e as any));
  setInterval(() => store.saveNow(), 60_000).unref();
}

main().catch((e) => {
  log('fatal', e);
  process.exit(1);
});
