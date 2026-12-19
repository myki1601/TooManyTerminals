// One xterm.js instance per session, kept alive while panes are rearranged.
// The terminal's DOM element is moved between pane hosts and a hidden "parking" div.
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { api } from './api';
import { useStore } from './store';
import { bridge } from './bridge';
import { isAppShortcut } from './commands';

export const THEME: ITheme = {
  background: '#0d0f13',
  foreground: '#d9dce3',
  cursor: '#e8e9ed',
  cursorAccent: '#0d0f13',
  selectionBackground: 'rgba(110, 145, 255, 0.32)',
  black: '#1c1f26',
  red: '#f2777a',
  green: '#8ccf7e',
  yellow: '#e5c76b',
  blue: '#6cb6ff',
  magenta: '#c397d8',
  cyan: '#70c0ba',
  white: '#c8ccd4',
  brightBlack: '#5c6370',
  brightRed: '#ff8f8f',
  brightGreen: '#a6e3a1',
  brightYellow: '#f9e2af',
  brightBlue: '#89b4fa',
  brightMagenta: '#d0a8ff',
  brightCyan: '#94e2d5',
  brightWhite: '#ffffff',
};

interface Entry {
  id: string;
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  el: HTMLDivElement;
  host: HTMLElement | null;
  attached: boolean;
  webgl: WebglAddon | null;
  resizeTimer: ReturnType<typeof setTimeout> | null;
  fitRaf: number;
  sent: { cols: number; rows: number };
}

const entries = new Map<string, Entry>();

function parking(): HTMLElement {
  let p = document.getElementById('term-parking');
  if (!p) {
    p = document.createElement('div');
    p.id = 'term-parking';
    document.body.appendChild(p);
  }
  return p;
}

function copyText(t: string) {
  if (t) navigator.clipboard.writeText(t).catch(() => {});
}

function quotePath(p: string) {
  return /[\s&()[\]{}^=;!'+,`~]/.test(p) ? `"${p}"` : p;
}

export function ensure(id: string): Entry {
  const existing = entries.get(id);
  if (existing) return existing;
  const { settings, daemon } = useStore.getState();
  const el = document.createElement('div');
  el.className = 'term-el';
  parking().appendChild(el);
  const term = new Terminal({
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight,
    cursorBlink: true,
    scrollback: 10000,
    allowProposedApi: true,
    theme: THEME,
    drawBoldTextInBrightColors: false,
    macOptionIsMeta: true,
    rightClickSelectsWord: false,
    ...(daemon?.platform === 'win32' ? { windowsPty: { backend: 'conpty' as const, buildNumber: daemon.windowsBuild } } : {}),
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(
    new WebLinksAddon((ev, uri) => {
      ev.preventDefault();
      if (bridge) bridge.openExternal(uri);
      else window.open(uri, '_blank', 'noopener');
    })
  );
  try {
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
  } catch {}
  term.open(el);

  const e: Entry = { id, term, fit, search, el, host: null, attached: false, webgl: null, resizeTimer: null, fitRaf: 0, sent: { cols: 0, rows: 0 } };

  term.onData((d) => api.send({ t: 'in', id, d }));
  term.onBinary((d) => api.send({ t: 'in', id, d }));
  term.onResize(() => scheduleResize(e));
  term.onSelectionChange(() => {
    if (useStore.getState().settings.copyOnSelect && term.hasSelection()) copyText(term.getSelection());
  });

  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== 'keydown') return true;
    if (isAppShortcut(ev)) return false;
    const ctrlOnly = ev.ctrlKey && !ev.altKey && !ev.metaKey;
    if (ctrlOnly && !ev.shiftKey && ev.code === 'KeyC' && term.hasSelection()) {
      copyText(term.getSelection());
      term.clearSelection();
      ev.preventDefault();
      return false;
    }
    if (ctrlOnly && ev.shiftKey && ev.code === 'KeyC') {
      copyText(term.getSelection());
      ev.preventDefault();
      return false;
    }
    // Let the browser fire a native paste event; xterm handles it (with bracketed paste).
    if (ctrlOnly && ev.code === 'KeyV') return false;
    if (ev.key === 'Enter' && ev.shiftKey && !ev.ctrlKey && !ev.altKey) {
      const st = useStore.getState();
      if (st.settings.shiftEnterNewline && st.sessions[id]?.kind === 'claude') {
        ev.preventDefault();
        api.send({ t: 'in', id, d: '\x1b\r' });
        return false;
      }
    }
    return true;
  });

  // Right click: copy selection if any, else paste (Windows Terminal style).
  el.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (term.hasSelection()) {
      copyText(term.getSelection());
      term.clearSelection();
    } else {
      navigator.clipboard
        .readText()
        .then((t) => t && term.paste(t))
        .catch(() => {});
    }
  });

  // Drop files from Explorer → paste their paths (Claude can read files & images by path).
  el.addEventListener('dragover', (ev) => {
    if (ev.dataTransfer?.types.includes('Files')) {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
    }
  });
  el.addEventListener('drop', (ev) => {
    const files = ev.dataTransfer?.files;
    if (!files || !files.length) return;
    ev.preventDefault();
    const paths: string[] = [];
    for (const f of Array.from(files)) {
      const p = bridge?.getPathForFile(f) || (f as any).path || f.name;
      if (p) paths.push(quotePath(p));
    }
    if (paths.length) {
      term.paste(paths.join(' ') + ' ');
      term.focus();
    }
  });

  entries.set(id, e);
  return e;
}

function scheduleResize(e: Entry) {
  if (!e.host || !e.attached) return;
  if (e.resizeTimer) clearTimeout(e.resizeTimer);
  e.resizeTimer = setTimeout(() => {
    e.resizeTimer = null;
    const { cols, rows } = e.term;
    if (cols === e.sent.cols && rows === e.sent.rows) return;
    e.sent = { cols, rows };
    api.send({ t: 'resize', id: e.id, cols, rows });
  }, 60);
}

function doFit(e: Entry) {
  if (!e.host || e.host.clientWidth < 20 || e.host.clientHeight < 20) return;
  try {
    e.fit.fit();
  } catch {}
}

export function fitSoon(id: string) {
  const e = entries.get(id);
  if (!e) return;
  cancelAnimationFrame(e.fitRaf);
  e.fitRaf = requestAnimationFrame(() => doFit(e));
}

// Chromium caps live WebGL contexts (~16). Keep the renderer attached while a terminal
// moves between panes (recreating it after a reparent renders blank), and evict the
// renderer of parked terminals only when we approach the cap.
const MAX_WEBGL = 10;
function enableWebgl(e: Entry) {
  if (e.webgl || !useStore.getState().settings.gpu) return;
  const live = [...entries.values()].filter((x) => x.webgl);
  if (live.length >= MAX_WEBGL) {
    const victim = live.find((x) => !x.host);
    if (!victim) return; // too many visible terminals: this one uses the DOM renderer
    disableWebgl(victim);
  }
  try {
    const w = new WebglAddon();
    w.onContextLoss(() => {
      w.dispose();
      if (e.webgl === w) e.webgl = null;
    });
    e.term.loadAddon(w);
    e.webgl = w;
  } catch {
    e.webgl = null;
  }
}

function disableWebgl(e: Entry) {
  if (!e.webgl) return;
  try {
    e.webgl.dispose();
  } catch {}
  e.webgl = null;
}

export function mount(id: string, host: HTMLElement) {
  const e = ensure(id);
  if (e.el.parentElement !== host) host.appendChild(e.el);
  e.host = host;
  enableWebgl(e);
  requestAnimationFrame(() => {
    if (e.host !== host) return;
    doFit(e);
    e.term.refresh(0, e.term.rows - 1);
    if (!e.attached) {
      e.attached = true;
      e.sent = { cols: e.term.cols, rows: e.term.rows };
      api.send({ t: 'attach', id, cols: e.term.cols, rows: e.term.rows });
    } else scheduleResize(e);
  });
}

export function unmount(id: string, host: HTMLElement) {
  const e = entries.get(id);
  if (!e || e.host !== host) return;
  e.host = null;
  if (e.el.parentElement === host) parking().appendChild(e.el);
}

export function reattachAll() {
  for (const e of entries.values()) {
    if (!e.attached) continue;
    e.sent = { cols: e.term.cols, rows: e.term.rows };
    api.send({ t: 'attach', id: e.id, cols: e.term.cols, rows: e.term.rows });
  }
}

export function write(id: string, d: string) {
  entries.get(id)?.term.write(d);
}

export function snapshot(id: string, d: string) {
  const e = entries.get(id);
  if (!e) return;
  e.term.reset();
  e.term.write(d);
}

export function focus(id: string) {
  entries.get(id)?.term.focus();
}

export function dispose(id: string) {
  const e = entries.get(id);
  if (!e) return;
  entries.delete(id);
  api.send({ t: 'detach', id });
  disableWebgl(e);
  e.term.dispose();
  e.el.remove();
}

export function pruneMissing(ids: Set<string>) {
  for (const id of [...entries.keys()]) if (!ids.has(id)) dispose(id);
}

export function applySettings() {
  const s = useStore.getState().settings;
  for (const e of entries.values()) {
    const o = e.term.options;
    if (o.fontSize !== s.fontSize) o.fontSize = s.fontSize;
    if (o.fontFamily !== s.fontFamily) o.fontFamily = s.fontFamily;
    if (o.lineHeight !== s.lineHeight) o.lineHeight = s.lineHeight;
    if (!s.gpu) disableWebgl(e);
    else if (e.host) enableWebgl(e);
    fitSoon(e.id);
  }
}

export function find(id: string, q: string, dir: 'next' | 'prev') {
  const e = entries.get(id);
  if (!e || !q) return false;
  const opts = {
    caseSensitive: false,
    decorations: { matchOverviewRuler: '#e5c76b', activeMatchColorOverviewRuler: '#ff9e64', matchBackground: '#5a4a1a', activeMatchBackground: '#a8681f' },
  };
  return dir === 'next' ? e.search.findNext(q, opts) : e.search.findPrevious(q, opts);
}

export function clearSearch(id: string) {
  entries.get(id)?.search.clearDecorations();
}

export function scrollToBottom(id: string) {
  entries.get(id)?.term.scrollToBottom();
}

export function clearScrollback(id: string) {
  entries.get(id)?.term.clear();
}

export function getSelectionOrScreen(id: string): string {
  const e = entries.get(id);
  if (!e) return '';
  if (e.term.hasSelection()) return e.term.getSelection();
  const b = e.term.buffer.active;
  const lines: string[] = [];
  for (let y = 0; y < b.length; y++) lines.push(b.getLine(y)?.translateToString(true) ?? '');
  return lines.join('\n').replace(/\n+$/, '');
}
