// TooManyTerminals desktop shell. The daemon owns the sessions; this window is just a client,
// so closing it (or crashing) never kills a Claude session.
import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, dialog, shell, globalShortcut, Notification, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';

const APP_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = process.env.TMT_HOME || path.join(os.homedir(), '.toomanyterminals');
const DAEMON_FILE = path.join(DATA_DIR, 'daemon.json');
const WINDOW_FILE = path.join(DATA_DIR, 'window.json');
const DAEMON_ENTRY = path.join(APP_ROOT, 'dist', 'daemon', 'index.js');

interface DaemonFile {
  port: number;
  token: string;
  pid: number;
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let daemon: DaemonFile | null = null;
let quitting = false;
let closeToTray = true;
let attention = { needsInput: 0, done: 0, working: 0 };

// ------------------------------------------------------------------ icons (generated PNGs)

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function png(size: number, draw: (x: number, y: number) => [number, number, number, number]) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = draw(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function inRoundRect(x: number, y: number, x0: number, y0: number, x1: number, y1: number, r: number) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x1 - r, x));
  const cy = Math.max(y0 + r, Math.min(y1 - r, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
/** The TooManyTerminals logo: four lit "switches"; `badge` paints the top-left one with a status colour. */
function appIcon(size: number, badge?: string) {
  const colors = [badge ?? '#e0875f', '#6cb6ff', '#4cc38a', '#f5b83d'].map(hex);
  const s = size / 24;
  return nativeImage.createFromBuffer(
    png(size, (px, py) => {
      const x = px + 0.5;
      const y = py + 0.5;
      const cells = [
        [5, 5],
        [13, 5],
        [5, 13],
        [13, 13],
      ];
      for (let i = 0; i < 4; i++) {
        const [cx, cy] = cells[i];
        if (inRoundRect(x, y, cx * s, cy * s, (cx + 6) * s, (cy + 6) * s, 1.6 * s)) return [...colors[i], 255];
      }
      if (inRoundRect(x, y, 1 * s, 1 * s, 23 * s, 23 * s, 6 * s)) return [29, 33, 41, 255];
      return [0, 0, 0, 0];
    })
  );
}
function dotIcon(color: string) {
  const [r, g, b] = hex(color);
  return nativeImage.createFromBuffer(
    png(16, (x, y) => {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      if (d <= 6) return [r, g, b, 255];
      if (d <= 7.5) return [20, 20, 20, 255];
      return [0, 0, 0, 0];
    })
  );
}

// ------------------------------------------------------------------ daemon management

function readDaemonFile(): DaemonFile | null {
  try {
    return JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function health(d: DaemonFile): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port: d.port, path: '/health', headers: { 'x-tmt-token': d.token }, timeout: 1500 },
      (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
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

function findNode(): string | null {
  if (process.env.TMT_NODE && fs.existsSync(process.env.TMT_NODE)) return process.env.TMT_NODE;
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  const dirs = (process.env.PATH || '').split(path.delimiter);
  if (process.platform === 'win32') {
    dirs.push('C:\\Program Files\\nodejs', path.join(os.homedir(), 'AppData', 'Roaming', 'nvm', 'current'));
    try {
      const out = execFileSync('where.exe', ['node'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
      dirs.unshift(...out.split(/\r?\n/).filter(Boolean).map((p) => path.dirname(p)));
    } catch {}
  } else dirs.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin');
  for (const d of dirs) {
    const p = path.join(d, exe);
    if (d && fs.existsSync(p)) return p;
  }
  return null;
}

function cleanEnv() {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (/^ELECTRON_/i.test(k) || /^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SSE_PORT)$/i.test(k)) continue;
    env[k] = v;
  }
  return env;
}

async function ensureDaemon(): Promise<DaemonFile> {
  let d = readDaemonFile();
  if (d && (await health(d))) return d;
  const node = findNode();
  if (!node) {
    dialog.showErrorBox('TooManyTerminals', 'Node.js was not found. Install Node.js (https://nodejs.org) or set TMT_NODE to node.exe.');
    app.exit(1);
    throw new Error('node not found');
  }
  if (!fs.existsSync(DAEMON_ENTRY)) {
    dialog.showErrorBox('TooManyTerminals', `Daemon not built (${DAEMON_ENTRY}). Run "npm run build".`);
    app.exit(1);
    throw new Error('daemon not built');
  }
  const child = spawn(node, [DAEMON_ENTRY], { detached: true, stdio: 'ignore', windowsHide: true, env: cleanEnv(), cwd: os.homedir() });
  child.unref();
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    await new Promise((r) => setTimeout(r, 200));
    d = readDaemonFile();
    if (d && (await health(d))) return d;
  }
  dialog.showErrorBox('TooManyTerminals', `The daemon did not start. See ${path.join(DATA_DIR, 'daemon.log')}`);
  throw new Error('daemon failed to start');
}

function postDaemon(op: string, body: unknown = {}) {
  return new Promise<void>((resolve) => {
    if (!daemon) return resolve();
    const data = JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port: daemon.port,
        path: `/api/${op}`,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), 'x-tmt-token': daemon.token },
        timeout: 3000,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve());
      }
    );
    req.on('error', () => resolve());
    req.on('timeout', () => (req.destroy(), resolve()));
    req.end(data);
  });
}

function uiUrl(d: DaemonFile) {
  return `http://127.0.0.1:${d.port}/#token=${d.token}`;
}

// ------------------------------------------------------------------ window

function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(WINDOW_FILE, 'utf8'));
    const visible = screen.getAllDisplays().some((disp) => {
      const a = disp.workArea;
      return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 20 && b.y < a.y + a.height - 100;
    });
    return visible ? b : null;
  } catch {
    return null;
  }
}

function saveBounds() {
  if (!win) return;
  try {
    fs.writeFileSync(WINDOW_FILE, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {}
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow(d: DaemonFile) {
  const b = loadBounds();
  win = new BrowserWindow({
    width: b?.width ?? 1500,
    height: b?.height ?? 920,
    x: b?.x,
    y: b?.y,
    minWidth: 700,
    minHeight: 420,
    backgroundColor: '#0a0c0f',
    title: 'TooManyTerminals',
    icon: appIcon(64),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  win.removeMenu();
  if (b?.maximized) win.maximize();
  win.once('ready-to-show', () => win?.show());
  win.loadURL(uiUrl(d));

  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') {
      win?.webContents.toggleDevTools();
      e.preventDefault();
    } else if (input.key === 'F5' && input.control && input.shift) {
      win?.webContents.reloadIgnoringCache();
      e.preventDefault();
    }
  });
  // Links open in the real browser; never navigate the app window away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${daemon?.port}/`)) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  win.on('focus', () => win?.flashFrame(false));
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('close', (e) => {
    saveBounds();
    if (!quitting && closeToTray && tray) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => (win = null));
}

// ------------------------------------------------------------------ tray / badges

function updateTray() {
  if (!tray) return;
  const { needsInput, done, working } = attention;
  const badge = needsInput ? '#f5b83d' : done ? '#4cc38a' : working ? '#6cb6ff' : undefined;
  tray.setImage(appIcon(32, badge).resize({ width: 16, height: 16 }));
  const parts = [needsInput && `${needsInput} need you`, done && `${done} done`, working && `${working} working`].filter(Boolean);
  tray.setToolTip(`TooManyTerminals${parts.length ? ' — ' + parts.join(', ') : ''}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show TooManyTerminals', click: showWindow },
      {
        label: needsInput || done ? `Go to next that needs you (${needsInput + done})` : 'Nothing needs you',
        enabled: needsInput + done > 0,
        click: () => {
          showWindow();
          win?.webContents.send('sb:command', 'next-attention');
        },
      },
      {
        label: 'New session…',
        click: () => {
          showWindow();
          win?.webContents.send('sb:command', 'session.new');
        },
      },
      { type: 'separator' },
      { label: 'Quit window (sessions keep running)', click: () => ((quitting = true), app.quit()) },
      { label: 'Quit and stop all sessions', click: quitAll },
    ])
  );
  if (win && process.platform === 'win32') {
    if (needsInput) win.setOverlayIcon(dotIcon('#f5b83d'), `${needsInput} sessions need you`);
    else if (done) win.setOverlayIcon(dotIcon('#4cc38a'), `${done} sessions done`);
    else win.setOverlayIcon(null, '');
  }
}

async function quitAll() {
  const r = win
    ? await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Stop everything', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'TooManyTerminals',
        message: 'Stop all sessions and quit?',
        detail: 'Running Claude sessions will be stopped. Conversations are kept and resume next time you open TooManyTerminals.',
      })
    : { response: 0 };
  if (r.response !== 0) return;
  await postDaemon('shutdown');
  quitting = true;
  app.quit();
}

// ------------------------------------------------------------------ IPC

function setupIpc() {
  ipcMain.handle('sb:pickDirectory', async (_e, defaultPath?: string) => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.on('sb:notify', (_e, n: { title: string; body: string; sessionId: string }) => {
    if (!Notification.isSupported()) return;
    const notif = new Notification({ title: n.title, body: n.body, icon: appIcon(64), silent: true });
    notif.on('click', () => {
      showWindow();
      win?.webContents.send('sb:focusSession', n.sessionId);
    });
    notif.show();
    if (win && !win.isFocused()) win.flashFrame(true);
  });
  ipcMain.on('sb:attention', (_e, a) => {
    const prev = attention;
    attention = { needsInput: a.needsInput | 0, done: a.done | 0, working: a.working | 0 };
    if (prev.needsInput !== attention.needsInput || prev.done !== attention.done || prev.working !== attention.working) updateTray();
  });
  ipcMain.on('sb:openExternal', (_e, url: string) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  ipcMain.on('sb:restartDaemon', async () => {
    if (daemon && (await health(daemon))) {
      await postDaemon('shutdown');
      await new Promise((r) => setTimeout(r, 1200));
    }
    daemon = await ensureDaemon();
    win?.loadURL(uiUrl(daemon));
  });
  ipcMain.on('sb:quitAll', () => quitAll());
  ipcMain.on('sb:closeToTray', (_e, v: boolean) => (closeToTray = !!v));
  ipcMain.handle('sb:getLoginItem', () => app.getLoginItemSettings().openAtLogin);
  ipcMain.on('sb:setLoginItem', (_e, v: boolean) => {
    app.setLoginItemSettings({ openAtLogin: !!v, path: process.execPath, args: app.isPackaged ? [] : [APP_ROOT] });
  });
}

// ------------------------------------------------------------------ boot

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.setAppUserModelId(app.isPackaged ? 'com.toomanyterminals.app' : process.execPath);

  app.whenReady().then(async () => {
    setupIpc();
    daemon = await ensureDaemon();
    tray = new Tray(appIcon(32).resize({ width: 16, height: 16 }));
    tray.on('click', showWindow);
    updateTray();
    createWindow(daemon);
    globalShortcut.register('Control+Alt+Space', () => {
      if (win?.isVisible() && win.isFocused()) win.hide();
      else showWindow();
    });

    // Watchdog: if the daemon dies, start a new one (sessions are revived from disk).
    let failures = 0;
    setInterval(async () => {
      if (!daemon || quitting) return;
      if (await health(daemon)) {
        failures = 0;
        return;
      }
      if (++failures < 3) return;
      failures = 0;
      try {
        daemon = await ensureDaemon();
        win?.loadURL(uiUrl(daemon));
      } catch {}
    }, 5000);
  });

  app.on('before-quit', () => {
    quitting = true;
    saveBounds();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => {
    if (quitting || !tray) app.quit();
  });
}
