import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import { UI_DIR, DATA_DIR, VERSION, BUILD_ID, log } from './paths';
import { SessionManager, WINDOWS_BUILD, type Client } from './sessions';
import type { Store } from './store';
import { isValidLayout, removeSessionFromLayout } from '../shared/layout';
import type { ClientMsg, DaemonInfo, Note, ServerMsg, SessionGroup, Settings } from '../shared/types';
import { scanPastSessions } from './history';
import { refinePrompt } from './refine';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.map': 'application/json',
};

export function createServer(store: Store, mgr: SessionManager, token: string, onShutdown: () => void) {
  const startedAt = Date.now();
  let port = 0;
  let clientSeq = 0;

  const daemonInfo = (): DaemonInfo => ({
    pid: process.pid,
    version: VERSION,
    startedAt,
    dataDir: DATA_DIR,
    home: os.homedir(),
    platform: process.platform,
    windowsBuild: WINDOWS_BUILD,
    build: BUILD_ID,
  });

  const hostOk = (req: http.IncomingMessage) => {
    const h = String(req.headers.host || '');
    return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  };

  const readBody = (req: http.IncomingMessage) =>
    new Promise<string>((resolve, reject) => {
      let b = '';
      req.setEncoding('utf8');
      req.on('data', (d) => {
        b += d;
        if (b.length > 4 * 1024 * 1024) reject(new Error('too large'));
      });
      req.on('end', () => resolve(b));
      req.on('error', reject);
    });

  const json = (res: http.ServerResponse, code: number, data: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostOk(req)) return json(res, 403, { error: 'bad host' });
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const authed = req.headers['x-tmt-token'] === token;

      if (url.pathname.startsWith('/hook/') && req.method === 'POST') {
        if (!authed) return json(res, 401, {});
        const id = decodeURIComponent(url.pathname.slice(6));
        const body = await readBody(req);
        let payload: any = {};
        try {
          payload = JSON.parse(body);
        } catch {}
        mgr.handleHook(id, payload);
        return json(res, 200, {});
      }
      if (url.pathname.startsWith('/status/') && req.method === 'POST') {
        if (!authed) return json(res, 401, {});
        const id = decodeURIComponent(url.pathname.slice(8));
        const body = await readBody(req);
        try {
          mgr.handleStatusLine(id, JSON.parse(body));
        } catch {}
        return json(res, 200, {});
      }
      if (url.pathname === '/health') {
        return json(res, 200, authed ? { app: 'toomanyterminals', ok: true, ...daemonInfo() } : { app: 'toomanyterminals' });
      }
      if (url.pathname.startsWith('/api/')) {
        if (!authed) return json(res, 401, { error: 'unauthorized' });
        const body = req.method === 'POST' ? await readBody(req) : '';
        let args: any = {};
        try {
          args = body ? JSON.parse(body) : {};
        } catch {}
        const op = url.pathname.slice(5);
        try {
          const data = await handleOp(op, args, null);
          return json(res, 200, { ok: true, data });
        } catch (e: any) {
          return json(res, 400, { ok: false, error: e?.message || String(e) });
        }
      }
      // static UI
      if (req.method !== 'GET') return json(res, 405, {});
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const file = path.normalize(path.join(UI_DIR, rel));
      if (!file.startsWith(UI_DIR)) return json(res, 403, {});
      fs.readFile(file, (err, data) => {
        if (err) {
          if (rel === '/index.html') {
            res.writeHead(500, { 'content-type': 'text/plain' });
            return res.end('UI not built. Run: npm run build');
          }
          res.writeHead(404);
          return res.end();
        }
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': rel === '/index.html' ? 'no-cache' : 'max-age=31536000, immutable',
        });
        res.end(data);
      });
    } catch (e) {
      log('http error', e);
      try {
        json(res, 500, { error: 'internal' });
      } catch {}
    }
  });

  async function handleOp(op: string, a: any, client: Client | null): Promise<any> {
    switch (op) {
      case 'create':
        return mgr.create(a);
      case 'kill':
        return mgr.kill(a.id);
      case 'revive':
        return mgr.revive(a.id, !!a.fresh);
      case 'remove': {
        mgr.remove(a.id);
        store.layout = removeSessionFromLayout(store.layout, a.id);
        mgr.broadcast({ t: 'layout', layout: store.layout });
        if (store.notes.some((n) => n.sessionId === a.id)) {
          store.notes = store.notes.filter((n) => n.sessionId !== a.id);
          mgr.broadcast({ t: 'notes', notes: store.notes });
        }
        store.save();
        return;
      }
      case 'update':
        return mgr.update(a.id, a.patch || {});
      case 'ack':
        return mgr.ack(a.id);
      case 'list':
        return mgr.list();
      case 'setSettings': {
        const patch = (a.patch || {}) as Partial<Settings>;
        store.settings = { ...store.settings, ...patch };
        store.save();
        mgr.broadcast({ t: 'settings', settings: store.settings });
        return store.settings;
      }
      case 'listDir':
        return listDir(String(a.path || ''));
      case 'openPath':
        return openPath(String(a.path || ''), String(a.app || 'explorer'));
      case 'shutdown':
        setTimeout(onShutdown, 50);
        return;
      case 'listPast': {
        const known = mgr.knownClaudeIds();
        return (await scanPastSessions()).filter((p) => !known.has(p.id));
      }
      case 'importPast': {
        const all = await scanPastSessions();
        const ids: string[] | undefined = Array.isArray(a.ids) ? a.ids : undefined;
        return { imported: mgr.importPast(ids ? all.filter((p) => ids.includes(p.id)) : all) };
      }
      case 'fork':
        return mgr.fork(a.id);
      case 'send':
        return mgr.sendText(a.id, String(a.text ?? ''));
      case 'setGroups': {
        if (!Array.isArray(a.groups)) throw new Error('groups must be a list');
        const seen = new Set<string>();
        store.groups = (a.groups as SessionGroup[])
          .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && !seen.has(g.id) && seen.add(g.id))
          .slice(0, 200)
          .map((g) => ({ id: g.id, name: g.name.trim().slice(0, 60) || 'Group' }));
        // sessions in a group that no longer exists fall back to Default
        for (const s of mgr.list()) if (s.groupId && !seen.has(s.groupId)) mgr.update(s.id, { groupId: undefined });
        store.save();
        mgr.broadcast({ t: 'groups', groups: store.groups }, client ?? undefined);
        return;
      }
      case 'refine':
      {
        const s = typeof a.sessionId === 'string' ? mgr.get(a.sessionId)?.info : undefined;
        const mode = a.mode === 'deep' ? 'deep' : 'quick';
        const text = await refinePrompt(String(a.text ?? '').slice(0, 20000), store.settings.claudeCommand, mode, { cwd: s?.cwd, sessionName: s?.name });
        return { text };
      }
      case 'setNotes': {
        if (!Array.isArray(a.notes)) throw new Error('notes must be a list');
        store.notes = (a.notes as Note[])
          .filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string')
          .slice(0, 1000)
          .map((n) => ({ id: n.id, sessionId: typeof n.sessionId === 'string' ? n.sessionId : undefined, text: n.text.slice(0, 20000), createdAt: Number(n.createdAt) || Date.now(), sentAt: n.sentAt, sentTo: n.sentTo, refined: n.refined === 'quick' || n.refined === 'deep' ? n.refined : undefined }));
        store.save();
        mgr.broadcast({ t: 'notes', notes: store.notes }, client ?? undefined);
        return;
      }
      case 'info':
        return daemonInfo();
      default:
        throw new Error(`Unknown op: ${op}`);
    }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

  server.on('upgrade', (req, sock, head) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const origin = String(req.headers.origin || '');
    const originOk = !origin || origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
    if (!hostOk(req) || !originOk || url.pathname !== '/ws' || url.searchParams.get('token') !== token) {
      sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      sock.destroy();
      return;
    }
    wss.handleUpgrade(req, sock, head, (ws) => onConnection(ws));
  });

  function onConnection(ws: WebSocket) {
    const client: Client = {
      id: ++clientSeq,
      send(msg: ServerMsg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    mgr.clients.add(client);
    client.send({ t: 'init', sessions: mgr.list(), layout: store.layout, settings: store.settings, daemon: daemonInfo(), notes: store.notes, groups: store.groups, limits: store.limits });
    ws.on('message', async (raw) => {
      let m: ClientMsg;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      try {
        switch (m.t) {
          case 'attach':
            mgr.attach(client, m.id, m.cols, m.rows);
            break;
          case 'detach':
            mgr.detach(client, m.id);
            break;
          case 'in':
            mgr.input(m.id, m.d);
            break;
          case 'resize':
            mgr.resize(m.id, m.cols, m.rows);
            break;
          case 'layout':
            if (isValidLayout(m.layout)) {
              store.layout = m.layout;
              store.save();
              mgr.broadcast({ t: 'layout', layout: m.layout }, client);
            }
            break;
          case 'req':
            try {
              const data = await handleOp(m.op, m.args || {}, client);
              client.send({ t: 'res', rid: m.rid, ok: true, data });
            } catch (e: any) {
              client.send({ t: 'res', rid: m.rid, ok: false, error: e?.message || String(e) });
            }
            break;
        }
      } catch (e) {
        log('ws message error', e);
      }
    });
    ws.on('close', () => {
      mgr.clients.delete(client);
      mgr.detach(client);
    });
    ws.on('error', () => {});
  }

  return {
    server,
    listen: () =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(Number(process.env.TMT_PORT_FIXED) || 0, '127.0.0.1', () => {
          port = (server.address() as any).port;
          resolve(port);
        });
      }),
  };
}

function listDir(input: string) {
  let p = input.trim();
  const home = os.homedir();
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(home, p.slice(1));
  if (!p) p = home;
  let dir: string;
  let prefix: string;
  const endsWithSep = /[\\/]$/.test(p);
  try {
    if (endsWithSep || (fs.existsSync(p) && fs.statSync(p).isDirectory() && /[\\/]$/.test(p))) {
      dir = p;
      prefix = '';
    } else {
      dir = path.dirname(p);
      prefix = path.basename(p);
    }
    const exists = fs.existsSync(p) && fs.statSync(p).isDirectory();
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.toLowerCase().startsWith(prefix.toLowerCase()))
      .filter((e) => !e.name.startsWith('$') && e.name !== 'System Volume Information')
      .sort((a, b) => Number(a.name.startsWith('.')) - Number(b.name.startsWith('.')) || a.name.localeCompare(b.name))
      .slice(0, 60)
      .map((e) => path.join(dir, e.name));
    return { exists, resolved: path.resolve(p), entries };
  } catch {
    return { exists: false, resolved: p, entries: [] };
  }
}

function openPath(p: string, app: string) {
  if (!p || !fs.existsSync(p)) throw new Error('Path not found');
  const opts = { detached: true, stdio: 'ignore' as const, windowsHide: false };
  if (app === 'vscode') {
    spawn(process.platform === 'win32' ? 'cmd.exe' : 'code', process.platform === 'win32' ? ['/d', '/c', 'code', p] : [p], {
      ...opts,
      windowsHide: true,
    }).unref();
  } else if (app === 'terminal' && process.platform === 'win32') {
    spawn('cmd.exe', ['/d', '/c', 'start', '', 'wt.exe', '-d', p], { ...opts, windowsHide: true }).unref();
  } else if (process.platform === 'win32') {
    spawn('explorer.exe', [p], opts).unref();
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [p], opts).unref();
  }
}
