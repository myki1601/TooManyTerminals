import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const APP_ROOT = path.resolve(__dirname, '..', '..');
export const DATA_DIR = process.env.TMT_HOME || path.join(os.homedir(), '.toomanyterminals');
export const DAEMON_FILE = path.join(DATA_DIR, 'daemon.json');
export const STATE_FILE = path.join(DATA_DIR, 'state.json');
export const SCREENS_DIR = path.join(DATA_DIR, 'screens');
export const HOOK_SCRIPT = path.join(DATA_DIR, 'hook.cjs');
export const HOOK_SETTINGS = path.join(DATA_DIR, 'claude-hooks.json');
export const STATUS_SCRIPT = path.join(DATA_DIR, 'statusline.cjs');
export const LOG_FILE = path.join(DATA_DIR, 'daemon.log');
export const UI_DIR = path.join(APP_ROOT, 'dist', 'ui');
/** Fingerprint of the code this daemon started with (see scripts/build-id.cjs). */
export const BUILD_ID: string = (() => {
  try {
    return require(path.join(APP_ROOT, 'scripts', 'build-id.cjs'))(APP_ROOT);
  } catch {
    return '';
  }
})();

export const VERSION: string = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
})();

export function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SCREENS_DIR, { recursive: true });
}

let logFd: number | null = null;
export function log(...args: unknown[]) {
  const line = `[${new Date().toISOString()}] ${args
    .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a)))
    .join(' ')}\n`;
  try {
    if (logFd === null) {
      try {
        if (fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
      } catch {}
      logFd = fs.openSync(LOG_FILE, 'a');
    }
    fs.writeSync(logFd, line);
  } catch {}
  if (process.stdout.isTTY) process.stdout.write(line);
}

export function writeFileAtomic(file: string, data: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
