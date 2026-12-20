import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as pty from '@lydell/node-pty';
import { Terminal } from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { HOOK_SETTINGS, SCREENS_DIR, log } from './paths';
import { cleanChildEnv } from '../shared/env';
import type { Store } from './store';
import type { AttentionReason, CreateSessionOpts, LimitWindow, PastSession, SessionInfo, SessionStatus, ServerMsg, UsageLimits } from '../shared/types';

/** Claude's wording when a plan's usage limit stops a turn. */
export const USAGE_LIMIT = /usage limit|hit your limit|limit reached|rate.?limit/i;

/**
 * The parts of a Claude Code screen that are Claude's own UI rather than conversation text:
 * the footer under the input box ("⏸ manual mode on · esc to interrupt") and the spinner line
 * just above it ("✻ Baking… (12s · esc to interrupt)"). Without an input box on screen, only
 * the last few non-empty lines are used.
 */
export function claudeChrome(text: string): string {
  const lines = text.split('\n');
  const isBorder = (l: string) => /^[\s╭╰│]*─{5,}/.test(l);
  let p = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (/^[\s│]*❯/.test(lines[i]) && i > 0 && isBorder(lines[i - 1])) {
      p = i;
      break;
    }
  if (p < 0) return lines.filter((l) => l.trim()).slice(-3).join('\n');
  const out = lines.slice(p + 1);
  let i = p - 1;
  while (i >= 0 && (isBorder(lines[i]) || !lines[i].trim())) i--;
  if (i >= 0) out.push(lines[i]);
  return out.join('\n');
}

export interface Client {
  id: number;
  send(msg: ServerMsg): void;
}

const WIN = process.platform === 'win32';
export const WINDOWS_BUILD = WIN ? Number(os.release().split('.')[2]) || 0 : 0;

// Env vars that would make a nested `claude` think it runs inside another Claude Code session.
/** The daemon's environment minus anything that mustn't reach the processes it starts. */
export function childEnv(): Record<string, string> {
  return cleanChildEnv(process.env);
}

/** Mouse report formats: UTF-8, SGR, urxvt, SGR-pixels. */
const MOUSE_ENCODINGS = [1005, 1006, 1015, 1016];

/**
 * Turns off the input modes a program can switch on (mouse and focus reports, bracketed
 * paste, application cursor keys), so a new process doesn't get reports it never asked for
 * because the last one, or the saved screen, left them on.
 */
const RESET_INPUT_MODES = '\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1005l\x1b[?1006l\x1b[?1015l\x1b[?1016l\x1b[?2004l\x1b[?1l';

/** The screen and its modes, as a terminal that attaches needs them. */
function snapshot(s: Session, scrollback: number): string {
  const data = s.ser.serialize({ scrollback });
  return s.mouseEncoding && s.term.modes.mouseTrackingMode !== 'none' ? data + `\x1b[?${s.mouseEncoding}h` : data;
}

const ATTENTION_TOOLS: Record<string, { reason: string; msg: string }> = {
  AskUserQuestion: { reason: 'question', msg: 'Claude is asking you a question' },
  ExitPlanMode: { reason: 'plan', msg: 'Plan ready for your review' },
};

function cleanTitle(t: string | undefined): string {
  const title = (t || '').replace(/^[^\p{L}\p{N}]+\s*/u, '').trim();
  // Shells often set the title to their own executable path, which isn't useful.
  if (/^(administrator:\s*)?[a-z]:\\.*\.exe$/i.test(title) || title === 'Claude Code') return '';
  return title;
}

class Session {
  info: SessionInfo;
  proc: pty.IPty | null = null;
  term: Terminal;
  ser: SerializeAddon;
  subs = new Map<Client, string[] | null>();
  outBuf = '';
  outTimer: NodeJS.Timeout | null = null;
  screenDirty = false;
  // status heuristics
  lastHookAt = 0;
  toolPending = false;
  hintSeen = false;
  hintLastSeenAt = 0;
  hintStreak = 0;
  permStreak = 0;
  permSeenWhileWaiting = false;
  permLastSeenAt = 0;
  killedByUs = false;
  /** was running when the daemon last stopped → resume it automatically */
  resumeOnStart = false;

  /**
   * The mouse report format the program asked for (?1006h and friends). The serialize addon
   * restores mouse tracking but not its format, so a window that attaches later would send
   * mouse moves in the old X10 format, which the program then reads as typed characters.
   */
  mouseEncoding: number | null = null;

  constructor(info: SessionInfo, cols: number, rows: number) {
    this.info = info;
    this.term = new Terminal({
      cols,
      rows,
      scrollback: 5000,
      allowProposedApi: true,
      ...(WIN ? { windowsPty: { backend: 'conpty', buildNumber: WINDOWS_BUILD } } : {}),
    } as any);
    this.ser = new SerializeAddon();
    this.term.loadAddon(this.ser as any);
    try {
      this.term.loadAddon(new Unicode11Addon() as any);
      (this.term as any).unicode.activeVersion = '11';
    } catch {}
    const watchModes = (on: boolean) => (params: (number | number[])[]) => {
      for (const p of params) {
        const n = Array.isArray(p) ? p[0] : p;
        if (MOUSE_ENCODINGS.includes(n)) this.mouseEncoding = on ? n : this.mouseEncoding === n ? null : this.mouseEncoding;
      }
      return false; // only watching: the terminal still handles the sequence
    };
    this.term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, watchModes(true));
    this.term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, watchModes(false));
    this.term.onTitleChange((t) => {
      const title = cleanTitle(t);
      if (title && title !== this.info.title) {
        this.info.title = title;
        this.onChange?.();
      }
    });
  }
  onChange?: () => void;

  get running() {
    return !!this.proc;
  }
}

/** A permission mode as reported by Claude Code's hooks, in the form --permission-mode accepts. */
function cliPermissionMode(m: string | undefined): string | undefined {
  if (!m) return undefined;
  if (m === 'default') return 'manual';
  return ['manual', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions'].includes(m) ? m : undefined;
}

/** The status line command from the user's own Claude Code settings, which TooManyTerminals' relay runs too. */
function userStatusLineCommand(): string | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    const sl = raw?.statusLine;
    return sl?.type === 'command' && typeof sl.command === 'string' && sl.command.trim() ? sl.command : undefined;
  } catch {
    return undefined;
  }
}

export function resolveExe(cmd: string, envPath: string): string | null {
  const exts = WIN ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean) : [''];
  const hasExt = WIN && exts.includes(path.extname(cmd).toLowerCase());
  const candidates = (base: string) => (WIN && !hasExt ? exts.map((e) => base + e) : [base]);
  const isFile = (p: string) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (path.isAbsolute(cmd) || cmd.includes('/') || cmd.includes('\\')) {
    return candidates(cmd).find(isFile) ?? null;
  }
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  dirs.push(path.join(os.homedir(), '.local', 'bin'));
  for (const d of dirs) {
    const hit = candidates(path.join(d, cmd)).find(isFile);
    if (hit) return hit;
  }
  return null;
}

/** Split an argument string, honouring "double" and 'single' quotes. */
export function splitArgs(s: string | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  const re = /"((?:\\"|[^"])*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2] !== undefined ? m[2] : m[3]);
  return out;
}

function truncate(s: string, n: number) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function describeTool(name: string, input: any): string {
  const i = input || {};
  const base = (p: string) => (p ? path.basename(String(p)) : '');
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return `$ ${truncate(String(i.command ?? ''), 90)}`;
    case 'Read':
      return `Reading ${base(i.file_path)}`;
    case 'Edit':
    case 'MultiEdit':
      return `Editing ${base(i.file_path)}`;
    case 'Write':
      return `Writing ${base(i.file_path)}`;
    case 'NotebookEdit':
      return `Editing ${base(i.notebook_path)}`;
    case 'Grep':
      return `Searching “${truncate(String(i.pattern ?? ''), 40)}”`;
    case 'Glob':
      return `Finding ${truncate(String(i.pattern ?? ''), 40)}`;
    case 'WebFetch':
      try {
        return `Fetching ${new URL(i.url).hostname}`;
      } catch {
        return 'Fetching web page';
      }
    case 'WebSearch':
      return `Web search “${truncate(String(i.query ?? ''), 40)}”`;
    case 'Task':
    case 'Agent':
      return `Agent: ${truncate(String(i.description ?? i.subagent_type ?? ''), 60)}`;
    case 'TodoWrite':
      return 'Updating todo list';
    case 'AskUserQuestion':
      return 'Asking you a question';
    case 'ExitPlanMode':
      return 'Plan ready for review';
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `${mcp[1]} · ${mcp[2]}`;
  return name;
}

export class SessionManager {
  sessions = new Map<string, Session>();
  clients = new Set<Client>();
  shuttingDown = false;
  port = 0;
  token = '';
  private changeTimers = new Map<string, NodeJS.Timeout>();
  private counter = 0;

  constructor(private store: Store) {
    store.getSessions = () => [...this.sessions.values()].map((s) => s.info);
    for (const info of store.loadedSessions) this.restore(info);
    setInterval(() => this.scan(), 600).unref();
    setInterval(() => this.saveScreens(false), 20_000).unref();
    setInterval(() => this.refreshGitAll(), 30_000).unref();
  }

  broadcast(msg: ServerMsg, except?: Client) {
    for (const c of this.clients) if (c !== except) c.send(msg);
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()].map((s) => s.info);
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  private changed(s: Session) {
    this.store.save();
    if (this.changeTimers.has(s.info.id)) return;
    this.changeTimers.set(
      s.info.id,
      setTimeout(() => {
        this.changeTimers.delete(s.info.id);
        if (this.sessions.get(s.info.id) === s) this.broadcast({ t: 'session', s: s.info });
      }, 40)
    );
  }

  private makeSession(info: SessionInfo, cols = 120, rows = 30) {
    const s = new Session(info, cols, rows);
    s.onChange = () => this.changed(s);
    this.sessions.set(info.id, s);
    return s;
  }

  private restore(info: SessionInfo) {
    if (!info?.id) return;
    info.launch ??= {};
    info.turns ??= 0;
    info.workingMs ??= 0;
    info.toolCount ??= 0;
    // Only sessions that were actually running get resumed automatically; imported
    // past conversations and already-stopped sessions stay stopped until opened.
    const wasRunning = info.status !== 'exited' && info.status !== 'dead';
    if (wasRunning) info.status = 'dead';
    info.activity = undefined;
    info.pid = undefined;
    info.title = cleanTitle(info.title) || undefined;
    const s = this.makeSession(info);
    s.resumeOnStart = wasRunning;
    try {
      const screen = fs.readFileSync(path.join(SCREENS_DIR, `${info.id}.ans`), 'utf8');
      s.term.write(screen);
    } catch {}
  }

  autoRevive() {
    if (!this.store.settings.autoRevive) return;
    let delay = 0;
    for (const s of this.sessions.values()) {
      if (s.info.status !== 'dead' || !s.resumeOnStart) continue;
      setTimeout(() => {
        try {
          this.revive(s.info.id);
        } catch (e) {
          log('auto-revive failed', s.info.id, e);
        }
      }, delay);
      delay += 400;
    }
  }

  create(opts: CreateSessionOpts): SessionInfo {
    const settings = this.store.settings;
    const cwd = this.resolveCwd(opts.cwd);
    const kind = opts.kind === 'shell' ? 'shell' : 'claude';
    const id = randomUUID().slice(0, 8);
    this.counter++;
    const now = Date.now();
    const info: SessionInfo = {
      id,
      name: opts.name?.trim() || this.autoName(kind, cwd),
      kind,
      cwd,
      launch: { ...(opts.launch ?? {}) },
      hasConversation: false,
      status: 'starting',
      statusSince: now,
      createdAt: now,
      lastActiveAt: now,
      turns: 0,
      workingMs: 0,
      toolCount: 0,
    };
    if (opts.name?.trim() && kind === 'claude') info.launch.claudeName = opts.name.trim();
    if (info.launch.resumeId || info.launch.continueLast) info.hasConversation = true;
    const s = this.makeSession(info, opts.cols ?? 120, opts.rows ?? 30);
    try {
      this.spawn(s, 'new');
    } catch (e) {
      this.sessions.delete(id);
      throw e;
    }
    settings.recentDirs = [cwd, ...settings.recentDirs.filter((d) => d.toLowerCase() !== cwd.toLowerCase())].slice(0, 20);
    this.broadcast({ t: 'settings', settings });
    this.broadcast({ t: 'session', s: info });
    this.store.save();
    this.refreshGit(s);
    return info;
  }

  private autoName(kind: string, cwd: string) {
    const base = path.basename(cwd) || cwd;
    const taken = new Set(this.list().map((s) => s.name));
    let name = kind === 'shell' ? `${base} (shell)` : base;
    for (let i = 2; taken.has(name); i++) name = kind === 'shell' ? `${base} (shell ${i})` : `${base} ${i}`;
    return name;
  }

  resolveCwd(cwd?: string) {
    let d = (cwd || this.store.settings.defaultCwd || os.homedir()).trim();
    if (d === '~' || d.startsWith('~/') || d.startsWith('~\\')) d = path.join(os.homedir(), d.slice(1));
    d = path.resolve(d);
    if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new Error(`Folder not found: ${d}`);
    return d;
  }

  private buildEnv(s: Session) {
    const env = childEnv();
    if (this.store.settings.noColor) env.NO_COLOR = '1';
    env.TMT_SESSION = s.info.id;
    const userStatus = userStatusLineCommand();
    if (userStatus) env.TMT_USER_STATUSLINE = userStatus;
    env.TMT_PORT = String(this.port);
    env.TMT_TOKEN = this.token;
    env.COLORTERM = 'truecolor';
    // make sure `node` (used by the hook relay) resolves to the node running us
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const nodeDir = path.dirname(process.execPath);
    if (!(env[pathKey] || '').toLowerCase().includes(nodeDir.toLowerCase()))
      env[pathKey] = nodeDir + path.delimiter + (env[pathKey] || '');
    return { env, pathKey };
  }

  private claudeArgs(s: Session, mode: 'new' | 'resume'): string[] {
    const L = s.info.launch;
    const a: string[] = ['--settings', HOOK_SETTINGS];
    if (mode === 'resume' && s.info.claudeSessionId && s.info.hasConversation) {
      a.push('--resume', s.info.claudeSessionId);
    } else if (L.resumeId) {
      a.push('--resume', L.resumeId);
      // Until the fork reports its own id (SessionStart hook), relaunching must fork again
      // rather than reopen the original conversation.
      if (L.fork) a.push('--fork-session');
    } else if (L.continueLast) {
      a.push('--continue');
    } else {
      const sid = randomUUID();
      s.info.claudeSessionId = sid;
      a.push('--session-id', sid);
    }
    if (L.model) a.push('--model', L.model);
    // Resuming keeps the mode the session was last in (Shift+Tab changes it), not the one it started with.
    const resumeMode = mode === 'resume' ? cliPermissionMode(s.info.permissionMode) : undefined;
    if (resumeMode) a.push('--permission-mode', resumeMode);
    else if (L.permissionMode && L.permissionMode !== 'default') a.push('--permission-mode', L.permissionMode);
    if (L.effort) a.push('--effort', L.effort);
    if (mode === 'new' && L.worktree !== undefined && L.worktree !== null) {
      a.push('--worktree');
      if (L.worktree) a.push(L.worktree);
    }
    if (L.claudeName && mode === 'new') a.push('-n', L.claudeName);
    a.push(...splitArgs(this.store.settings.claudeArgs), ...splitArgs(L.extraArgs));
    if (mode === 'new' && L.initialPrompt?.trim()) a.push(L.initialPrompt.trim());
    return a;
  }

  private spawn(s: Session, mode: 'new' | 'resume') {
    const settings = this.store.settings;
    const { env, pathKey } = this.buildEnv(s);
    let file: string;
    let args: string[];
    if (s.info.kind === 'claude') {
      const exe = resolveExe(settings.claudeCommand || 'claude', env[pathKey] || '');
      if (!exe) throw new Error(`Could not find "${settings.claudeCommand}" on PATH. Set the Claude command in Settings.`);
      file = exe;
      args = this.claudeArgs(s, mode);
    } else {
      const shellCmd = s.info.launch.shell || settings.shell || (WIN ? 'powershell.exe' : process.env.SHELL || 'bash');
      const parts = splitArgs(shellCmd);
      const exe = resolveExe(parts[0], env[pathKey] || '');
      if (!exe) throw new Error(`Could not find shell "${parts[0]}"`);
      file = exe;
      args = parts.slice(1);
    }
    if (WIN && /\.(cmd|bat)$/i.test(file)) {
      args = ['/d', '/s', '/c', file, ...args];
      file = process.env.ComSpec || 'cmd.exe';
    }
    if (!fs.existsSync(s.info.cwd)) throw new Error(`Folder no longer exists: ${s.info.cwd}`);
    log('spawn', s.info.id, file, JSON.stringify(args), 'in', s.info.cwd);
    this.onOutput(s, RESET_INPUT_MODES);
    const proc = pty.spawn(file, args, {
      name: 'xterm-256color',
      cols: s.term.cols,
      rows: s.term.rows,
      cwd: s.info.cwd,
      env,
      ...(WIN ? { useConpty: true } : {}),
    } as any);
    s.proc = proc;
    s.killedByUs = false;
    s.toolPending = false;
    s.hintSeen = false;
    s.info.pid = proc.pid;
    s.info.exitCode = undefined;
    s.info.activity = undefined;
    this.setStatus(s, s.info.kind === 'shell' ? 'idle' : 'starting');
    proc.onData((d) => this.onOutput(s, d));
    proc.onExit(({ exitCode }) => {
      if (s.proc !== proc) return;
      s.proc = null;
      s.info.pid = undefined;
      s.info.activity = undefined;
      if (this.shuttingDown) return;
      s.info.exitCode = exitCode;
      this.flush(s);
      this.setStatus(s, 'exited');
      this.saveScreen(s);
      log('exit', s.info.id, exitCode);
    });
  }

  private onOutput(s: Session, d: string) {
    s.term.write(d);
    s.screenDirty = true;
    s.outBuf += d;
    if (!s.outTimer) s.outTimer = setTimeout(() => this.flush(s), 5);
  }

  private flush(s: Session) {
    if (s.outTimer) {
      clearTimeout(s.outTimer);
      s.outTimer = null;
    }
    if (!s.outBuf) return;
    const d = s.outBuf;
    s.outBuf = '';
    for (const [c, pending] of s.subs) {
      if (pending) pending.push(d);
      else c.send({ t: 'out', id: s.info.id, d });
    }
  }

  attach(c: Client, id: string, cols?: number, rows?: number) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.flush(s);
    if (cols && rows) this.resize(id, cols, rows);
    s.subs.set(c, []);
    s.term.write('', () => {
      if (!s.subs.has(c)) return;
      let snap = '';
      try {
        snap = snapshot(s, this.store.settings.snapshotLines);
      } catch (e) {
        log('serialize failed', e);
      }
      c.send({ t: 'snap', id, d: snap });
      const pending = s.subs.get(c);
      if (pending && pending.length) c.send({ t: 'out', id, d: pending.join('') });
      s.subs.set(c, null);
    });
  }

  detach(c: Client, id?: string) {
    if (id) this.sessions.get(id)?.subs.delete(c);
    else for (const s of this.sessions.values()) s.subs.delete(c);
  }

  input(id: string, d: string) {
    const s = this.sessions.get(id);
    if (!s?.proc) return;
    s.proc.write(d);
    s.info.lastActiveAt = Date.now();
    if (s.info.status === 'done') this.setStatus(s, 'idle');
  }

  resize(id: string, cols: number, rows: number) {
    const s = this.sessions.get(id);
    if (!s) return;
    cols = Math.max(10, Math.min(1000, Math.floor(cols)));
    rows = Math.max(3, Math.min(500, Math.floor(rows)));
    if (cols === s.term.cols && rows === s.term.rows) return;
    s.term.resize(cols, rows);
    try {
      s.proc?.resize(cols, rows);
    } catch {}
  }

  setStatus(s: Session, st: SessionStatus) {
    const prev = s.info.status;
    if (prev === st) return;
    const now = Date.now();
    if (prev === 'working') s.info.workingMs += now - s.info.statusSince;
    s.info.status = st;
    s.info.statusSince = now;
    if (st !== 'attention') s.info.attentionReason = undefined;
    if (st !== 'needs-input') {
      s.info.inputReason = undefined;
      s.permSeenWhileWaiting = false;
    }
    if (st === 'working') s.info.lastMessage = undefined;
    if (st === 'idle' || st === 'done' || st === 'attention' || st === 'exited' || st === 'dead') s.info.activity = undefined;
    this.changed(s);
  }

  /** Stopped early or interrupted: red until you look at it or send the next prompt. */
  private setAttention(s: Session, reason: AttentionReason, message: string) {
    this.setStatus(s, 'attention');
    s.info.attentionReason = reason;
    s.info.lastMessage = message;
  }

  update(id: string, patch: Partial<Pick<SessionInfo, 'name' | 'color' | 'pinned' | 'groupId'>>) {
    const s = this.sessions.get(id);
    if (!s) throw new Error('No such session');
    if (typeof patch.name === 'string' && patch.name.trim()) s.info.name = patch.name.trim().slice(0, 80);
    if ('color' in patch) s.info.color = typeof patch.color === 'string' && patch.color ? patch.color : undefined;
    if ('pinned' in patch) s.info.pinned = !!patch.pinned;
    if ('groupId' in patch) s.info.groupId = typeof patch.groupId === 'string' && patch.groupId ? patch.groupId : undefined;
    this.changed(s);
  }

  ack(id: string) {
    const s = this.sessions.get(id);
    if (s && (s.info.status === 'done' || s.info.status === 'attention')) this.setStatus(s, 'idle');
  }

  kill(id: string) {
    const s = this.sessions.get(id);
    if (!s?.proc) return;
    s.killedByUs = true;
    try {
      s.proc.kill();
    } catch (e) {
      log('kill failed', e);
    }
  }

  /** Start a stopped session again. For Claude sessions this resumes the conversation. */
  revive(id: string, fresh = false) {
    const s = this.sessions.get(id);
    if (!s) throw new Error('No such session');
    if (s.proc) return;
    if (fresh) {
      s.info.hasConversation = false;
      s.info.launch = { ...s.info.launch, resumeId: undefined, continueLast: undefined };
    }
    s.term.write('\x1b[0m\r\n\x1b[2m── restarted by TooManyTerminals ──\x1b[0m\r\n');
    this.spawn(s, 'resume');
    this.changed(s);
  }

  remove(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (s.proc) {
      s.killedByUs = true;
      const p = s.proc;
      s.proc = null;
      try {
        p.kill();
      } catch {}
    }
    this.sessions.delete(id);
    s.term.dispose();
    try {
      fs.unlinkSync(path.join(SCREENS_DIR, `${id}.ans`));
    } catch {}
    this.broadcast({ t: 'removed', id });
    this.store.save();
  }

  // ---------------- import / fork / send ----------------

  knownClaudeIds() {
    return new Set(this.list().map((s) => s.claudeSessionId).filter(Boolean) as string[]);
  }

  /** Add past conversations as stopped sessions; they resume when opened. */
  importPast(items: PastSession[]): number {
    const known = this.knownClaudeIds();
    const fresh = items.filter((p) => !known.has(p.id)).sort((a, b) => a.lastActiveAt - b.lastActiveAt);
    const base = Date.now();
    fresh.forEach((p, i) => {
      const info: SessionInfo = {
        id: randomUUID().slice(0, 8),
        name: p.title,
        kind: 'claude',
        cwd: p.cwd,
        launch: {},
        claudeSessionId: p.id,
        hasConversation: true,
        status: 'dead',
        statusSince: p.lastActiveAt,
        createdAt: base + i,
        lastActiveAt: p.lastActiveAt,
        turns: p.prompts,
        workingMs: 0,
        toolCount: 0,
        lastPrompt: p.lastPrompt,
        gitBranch: p.gitBranch,
        imported: true,
      };
      const s = this.makeSession(info);
      s.term.write(`\x1b[2mPast conversation · started ${new Date(p.startedAt).toLocaleString()} · ${p.cwd}\x1b[0m\r\n`);
      this.broadcast({ t: 'session', s: info });
    });
    if (fresh.length) this.store.save();
    return fresh.length;
  }

  /** Branch a Claude conversation into a new session (claude --resume <id> --fork-session). */
  fork(id: string): SessionInfo {
    const s = this.sessions.get(id);
    if (!s) throw new Error('No such session');
    if (s.info.kind !== 'claude' || !s.info.claudeSessionId || !s.info.hasConversation)
      throw new Error('Nothing to fork yet — send Claude a prompt first');
    const { model, permissionMode, effort, extraArgs } = s.info.launch;
    const info = this.create({
      kind: 'claude',
      cwd: s.info.cwd,
      name: `${s.info.name} (fork)`,
      launch: { model, permissionMode, effort, extraArgs, resumeId: s.info.claudeSessionId, fork: true },
    });
    info.forkedFrom = s.info.id;
    info.lastPrompt = s.info.lastPrompt;
    info.turns = s.info.turns;
    this.changed(this.sessions.get(info.id)!);
    return info;
  }

  /** Type text into a session's input and press Enter (used by the notepad's Send). */
  sendText(id: string, text: string) {
    const s = this.sessions.get(id);
    if (!s) throw new Error('No such session');
    if (!s.proc) throw new Error(`“${s.info.name}” is not running — resume it first`);
    const body = text.replace(/\r?\n/g, '\r').trim();
    if (!body) return;
    const bracketed = (s.term as any).modes?.bracketedPasteMode;
    s.proc.write(bracketed ? `\x1b[200~${body}\x1b[201~` : body);
    const proc = s.proc;
    setTimeout(() => {
      if (s.proc === proc) proc.write('\r');
    }, 150);
    s.info.lastActiveAt = Date.now();
    if (s.info.status === 'done') this.setStatus(s, 'idle');
  }

  // ---------------- status line feed ----------------

  /** Context use and plan quotas, from the JSON Claude Code gives its status line command. */
  handleStatusLine(id: string, p: any) {
    const s = this.sessions.get(id);
    if (!s || !p || typeof p !== 'object') return;
    const num = (v: any) => (typeof v === 'number' && isFinite(v) ? v : 0);
    const cw = p.context_window;
    if (cw && typeof cw === 'object' && num(cw.context_window_size) > 0) {
      const cu = cw.current_usage && typeof cw.current_usage === 'object' ? cw.current_usage : {};
      const next = {
        tokens: num(cw.total_input_tokens),
        size: num(cw.context_window_size),
        pct: typeof cw.used_percentage === 'number' ? cw.used_percentage : null,
        input: num(cu.input_tokens),
        cacheRead: num(cu.cache_read_input_tokens),
        cacheWrite: num(cu.cache_creation_input_tokens),
        output: num(cw.total_output_tokens) || num(cu.output_tokens),
        model: typeof p.model?.display_name === 'string' ? p.model.display_name : undefined,
        at: Date.now(),
      };
      const prev = s.info.context;
      if (!prev || prev.tokens !== next.tokens || prev.size !== next.size || prev.pct !== next.pct || prev.model !== next.model || prev.output !== next.output) {
        s.info.context = next;
        this.changed(s);
      }
    }
    const rl = p.rate_limits;
    if (rl && typeof rl === 'object') {
      const win = (w: any): LimitWindow | undefined =>
        w && typeof w.used_percentage === 'number' && typeof w.resets_at === 'number' ? { pct: w.used_percentage, resetsAt: w.resets_at * 1000 } : undefined;
      const limits: UsageLimits = { fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day), at: Date.now() };
      if (limits.fiveHour || limits.sevenDay) {
        this.store.limits = limits;
        this.store.save();
        this.broadcast({ t: 'limits', limits });
      }
    }
  }

  // ---------------- hooks ----------------

  handleHook(id: string, p: any) {
    const s = this.sessions.get(id);
    if (!s || !p || typeof p !== 'object') return;
    const ev: string = p.hook_event_name || '';
    s.lastHookAt = Date.now();
    s.info.lastActiveAt = Date.now();
    if (typeof p.permission_mode === 'string' && p.permission_mode && p.permission_mode !== s.info.permissionMode) {
      s.info.permissionMode = p.permission_mode;
      this.changed(s);
    }
    if (typeof p.session_id === 'string' && p.session_id) {
      // a fork must never adopt the id of the conversation it branched from
      const isParent = s.info.launch.fork && p.session_id === s.info.launch.resumeId;
      if (!isParent) s.info.claudeSessionId = p.session_id;
    }
    switch (ev) {
      case 'SessionStart':
        if (typeof p.cwd === 'string' && p.cwd && p.cwd !== s.info.cwd && fs.existsSync(p.cwd)) {
          s.info.cwd = p.cwd;
          this.refreshGit(s);
        }
        if (p.source === 'clear') {
          s.info.hasConversation = false;
          s.info.lastPrompt = undefined;
        }
        if (p.source !== 'compact' && (s.info.status === 'starting' || s.info.status === 'dead')) this.setStatus(s, 'idle');
        break;
      case 'UserPromptSubmit':
        s.info.hasConversation = true;
        s.info.turns++;
        if (typeof p.prompt === 'string') s.info.lastPrompt = truncate(p.prompt, 300);
        s.toolPending = false;
        s.info.activity = 'Thinking…';
        this.setStatus(s, 'working');
        break;
      case 'PreToolUse': {
        const name = String(p.tool_name || '');
        s.toolPending = true;
        s.info.toolCount++;
        s.info.activity = describeTool(name, p.tool_input);
        const att = ATTENTION_TOOLS[name];
        if (att) {
          this.setStatus(s, 'needs-input');
          s.info.inputReason = att.reason;
          s.info.lastMessage = att.msg;
        } else if (s.info.status !== 'needs-input') this.setStatus(s, 'working');
        break;
      }
      case 'PostToolUse':
      case 'PostToolUseFailure':
        s.toolPending = false;
        s.info.activity = 'Thinking…';
        this.setStatus(s, 'working');
        break;
      case 'PermissionRequest': {
        const name = String(p.tool_name || '');
        if (ATTENTION_TOOLS[name]) break;
        this.setStatus(s, 'needs-input');
        s.info.inputReason = 'permission';
        s.info.lastMessage = `Permission needed: ${describeTool(name, p.tool_input)}`;
        break;
      }
      case 'Notification': {
        const type = String(p.notification_type || '');
        const msg = String(p.message || '');
        if (type === 'permission_prompt' || (!type && /permission/i.test(msg))) {
          if (s.info.status !== 'needs-input') {
            this.setStatus(s, 'needs-input');
            s.info.inputReason = 'permission';
          }
          if (!s.info.lastMessage?.startsWith('Permission needed') || !s.info.lastMessage) s.info.lastMessage = msg || 'Permission needed';
        } else if (type === 'elicitation_dialog') {
          this.setStatus(s, 'needs-input');
          s.info.inputReason = 'question';
          s.info.lastMessage = msg || 'Claude needs your input';
        } else if (type === 'idle_prompt' || /waiting for your input/i.test(msg)) {
          if (s.info.status === 'working' || s.info.status === 'starting') this.setStatus(s, 'done');
        }
        break;
      }
      case 'PreCompact':
        s.info.activity = 'Compacting conversation…';
        break;
      case 'Stop':
        s.toolPending = false;
        if (s.info.status !== 'exited' && s.info.status !== 'attention') this.setStatus(s, 'done');
        // A usage limit ends the turn like a normal Stop; the limit message is only on screen.
        setTimeout(() => this.checkLimitOnScreen(s), 1200).unref();
        break;
      case 'StopFailure': {
        // The turn ended on an API error (the usage limit is one of them).
        s.toolPending = false;
        const raw = [p.error, p.error_type, p.error_message, p.message, p.reason].filter((v) => typeof v === 'string').join(' ');
        if (USAGE_LIMIT.test(raw) || USAGE_LIMIT.test(this.bottomText(s, 12))) {
          this.setAttention(s, 'usage-limit', 'Hit the usage limit and stopped');
        } else {
          this.setAttention(s, 'error', raw ? `Stopped on an error: ${truncate(raw, 120)}` : 'Stopped on an error');
        }
        break;
      }
      case 'SubagentStop':
        break;
      case 'SessionEnd':
        s.toolPending = false;
        break;
    }
    this.changed(s);
  }

  /** After a Stop, a usage limit shows on screen instead of an error: flag it if so. */
  private checkLimitOnScreen(s: Session) {
    if (this.sessions.get(s.info.id) !== s || s.info.status !== 'done') return;
    if (USAGE_LIMIT.test(this.bottomText(s, 12))) this.setAttention(s, 'usage-limit', 'Hit the usage limit and stopped');
  }

  // -------------- screen-scan fallback --------------
  // Hooks are authoritative; this catches what hooks can't report (Esc interrupts,
  // permission prompts answered, missing hooks).
  private scan() {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      if (!s.proc || s.info.kind !== 'claude') continue;
      const text = this.bottomText(s, 28);
      // Read Claude's own UI only, never the same words quoted inside an answer.
      const hint = /(esc|ctrl\+c) to interrupt/i.test(claudeChrome(text));
      const perm = /^[\s│]*Do you want to /im.test(text) && /^[\s│]*[❯>]?\s*1\.\s*Yes\b/m.test(text);
      if (hint) {
        s.hintSeen = true;
        s.hintLastSeenAt = now;
        s.hintStreak++;
      } else s.hintStreak = 0;
      if (perm && !hint) {
        s.permStreak++;
        s.permLastSeenAt = now;
      } else s.permStreak = 0;
      const sinceHook = now - s.lastHookAt;
      const st = s.info.status;
      if (st === 'needs-input' && perm) s.permSeenWhileWaiting = true;
      // First launch in a new folder: Claude asks whether to trust it before anything else.
      // Older builds number the choices ("1. Yes, proceed"); newer ones show "Yes, I trust this folder".
      const trust =
        /trust (the files in )?this folder/i.test(text) && (/\b1\.\s*Yes/i.test(text) || /Yes,\s*I\s*trust this folder/i.test(text));
      if (trust && (st === 'starting' || (st === 'idle' && s.info.turns === 0))) {
        this.setStatus(s, 'needs-input');
        s.info.inputReason = 'trust';
        s.info.lastMessage = 'Asks whether to trust this folder';
        continue;
      }
      if (st === 'needs-input' && s.info.inputReason === 'trust') {
        if (!trust) this.setStatus(s, 'idle');
        continue;
      }
      if (st === 'starting' && now - s.info.statusSince > 12000) {
        this.setStatus(s, 'idle');
        continue;
      }
      if (!this.store.settings.stallDetection) continue;
      if (st === 'working') {
        if (s.permStreak >= 2 && sinceHook > 1200) {
          this.setStatus(s, 'needs-input');
          s.info.inputReason = 'permission';
          s.info.lastMessage = 'Waiting for permission';
          s.permSeenWhileWaiting = true;
        } else if (s.hintSeen && !hint && !perm && !s.toolPending && now - s.hintLastSeenAt > 4000 && sinceHook > 4000) {
          // spinner disappeared without a Stop hook → interrupted
          this.setAttention(s, 'interrupted', 'Interrupted mid-task');
        }
      } else if (st === 'needs-input') {
        if (s.hintStreak >= 2 && sinceHook > 1500 && now - s.permLastSeenAt > 1200) this.setStatus(s, 'working');
        else if (
          s.info.inputReason === 'permission' &&
          s.permSeenWhileWaiting &&
          !perm &&
          !hint &&
          now - s.permLastSeenAt > 2500 &&
          sinceHook > 2500
        ) {
          this.setStatus(s, 'idle');
        }
      } else if (st === 'idle' || st === 'done' || st === 'starting') {
        if (s.hintStreak >= 3 && sinceHook > 1500) {
          this.setStatus(s, 'working');
          s.info.activity ??= 'Working…';
        }
      }
    }
  }

  private bottomText(s: Session, n: number) {
    const b = s.term.buffer.active;
    const end = b.baseY + s.term.rows;
    const lines: string[] = [];
    for (let y = Math.max(0, end - n); y < end; y++) {
      const l = b.getLine(y);
      if (l) lines.push(l.translateToString(true));
    }
    return lines.join('\n');
  }

  // -------------- persistence of screens --------------

  private saveScreen(s: Session) {
    try {
      const data = snapshot(s, this.store.settings.snapshotLines);
      fs.writeFileSync(path.join(SCREENS_DIR, `${s.info.id}.ans`), data);
      s.screenDirty = false;
    } catch (e) {
      log('saveScreen failed', s.info.id, e);
    }
  }

  saveScreens(all: boolean) {
    for (const s of this.sessions.values()) if (all || s.screenDirty) this.saveScreen(s);
  }

  // -------------- git --------------

  private refreshGit(s: Session) {
    execFile('git', ['-C', s.info.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 4000, windowsHide: true }, (err, out) => {
      const branch = err ? undefined : String(out).trim() || undefined;
      if (branch !== s.info.gitBranch && this.sessions.get(s.info.id) === s) {
        s.info.gitBranch = branch;
        this.changed(s);
      }
    });
  }

  private refreshGitAll() {
    for (const s of this.sessions.values()) if (s.proc) this.refreshGit(s);
  }

  shutdown() {
    this.shuttingDown = true;
    for (const s of this.sessions.values()) this.flush(s);
    this.saveScreens(true);
    for (const s of this.sessions.values()) {
      if (s.proc) {
        try {
          s.proc.kill();
        } catch {}
      }
    }
  }
}
