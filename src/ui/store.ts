import { create } from 'zustand';
import * as L from '../shared/layout';
import { defaultSettings } from '../shared/defaults';
import type {
  CreateSessionOpts,
  DaemonInfo,
  DropZone,
  LayoutState,
  Note,
  Placement,
  SessionGroup,
  SessionInfo,
  SessionKind,
  SessionStatus,
  Settings,
  UsageLimits,
  Workspace,
} from '../shared/types';
import { api } from './api';

export type Dialog =
  | { type: 'new'; paneId?: string; placement?: Placement; kind?: SessionKind; cwd?: string; preset?: string }
  | { type: 'settings' }
  | { type: 'help' }
  | { type: 'import' }
  | { type: 'confirm'; title: string; body: string; confirmLabel: string; danger?: boolean; onConfirm: () => void }
  | null;

export interface DragItem {
  sessionId: string;
  fromPaneId?: string;
}

export interface MenuItem {
  label?: string;
  hint?: string;
  /** a second, smaller line under the label */
  note?: string;
  /** shows the note as a caution */
  warn?: boolean;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  colors?: { current?: string; onPick: (c: string | undefined) => void };
}

export interface Toast {
  id: number;
  msg: string;
  level: 'info' | 'error';
}

export type StatusFilter = 'all' | 'attention' | 'needs-input' | 'working' | 'done';
export type SortMode = 'created' | 'status' | 'name' | 'recent';
/** 'folders' = the user's own groups (with Default); the others are automatic. */
export type GroupMode = 'folders' | 'project' | 'status';

export interface Prefs {
  sidebarWidth: number;
  sidebarVisible: boolean;
  sort: SortMode;
  group: GroupMode;
  /** sessions whose notepad is open */
  notesOpenFor: string[];
  notesWidth: number;
  /** collapsed sidebar groups: group ids, or DEFAULT_GROUP */
  collapsed: string[];
}

export interface State {
  connected: boolean;
  everConnected: boolean;
  daemon: DaemonInfo | null;
  sessions: Record<string, SessionInfo>;
  layout: LayoutState;
  settings: Settings;
  prefs: Prefs;
  dialog: Dialog;
  palette: boolean;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dragging: DragItem | null;
  filter: string;
  statusFilter: StatusFilter;
  searchPane: string | null;
  renaming: string | null;
  /** sidebar group whose name is being edited */
  renamingGroup: string | null;
  toasts: Toast[];
  notes: Note[];
  groups: SessionGroup[];
  /** Claude plan quotas, from the latest status line update */
  limits: UsageLimits | null;
}

/** Id used for the Default group, which holds every session not filed elsewhere. */
export const DEFAULT_GROUP = 'default';

const PREFS_KEY = 'tmt.prefs';
const loadPrefs = (): Prefs => {
  const d: Prefs = { sidebarWidth: 340, sidebarVisible: true, sort: 'created', group: 'folders', notesOpenFor: [], notesWidth: 340, collapsed: [] };
  try {
    const p = { ...d, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
    if (!['folders', 'project', 'status'].includes(p.group)) p.group = 'folders'; // 'none' became 'folders'
    delete (p as any).notesOpen; // was one switch for every session
    if (!Array.isArray(p.notesOpenFor)) p.notesOpenFor = [];
    if (!Array.isArray(p.collapsed)) p.collapsed = [];
    return p;
  } catch {
    return d;
  }
};

export const useStore = create<State>(() => ({
  connected: false,
  everConnected: false,
  daemon: null,
  sessions: {},
  layout: L.defaultLayout(),
  settings: defaultSettings(),
  prefs: loadPrefs(),
  dialog: null,
  palette: false,
  menu: null,
  dragging: null,
  filter: '',
  statusFilter: 'all',
  searchPane: null,
  renaming: null,
  renamingGroup: null,
  toasts: [],
  notes: [],
  groups: [],
  limits: null,
}));

const get = useStore.getState;
const set = useStore.setState;

// ---------------- prefs / toasts ----------------

export function setPrefs(p: Partial<Prefs>) {
  const prefs = { ...get().prefs, ...p };
  set({ prefs });
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

let toastSeq = 0;
export function toast(msg: string, level: 'info' | 'error' = 'info') {
  const id = ++toastSeq;
  set({ toasts: [...get().toasts, { id, msg, level }].slice(-4) });
  setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), level === 'error' ? 7000 : 3500);
}

export function openMenu(x: number, y: number, items: MenuItem[]) {
  set({ menu: { x, y, items } });
}

export function confirmAction(title: string, body: string, confirmLabel: string, onConfirm: () => void, danger = true) {
  set({ dialog: { type: 'confirm', title, body, confirmLabel, danger, onConfirm } });
}

// ---------------- layout ----------------

export function activeWs(s: State = get()): Workspace {
  return s.layout.workspaces.find((w) => w.id === s.layout.activeId) ?? s.layout.workspaces[0];
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
function pushLayout() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    api.send({ t: 'layout', layout: get().layout });
  }, 120);
}

export function setLayout(layout: LayoutState, push = true) {
  set({ layout });
  if (push) pushLayout();
}

export function updateWs(fn: (ws: Workspace) => Workspace, wsId?: string) {
  const s = get();
  const id = wsId ?? s.layout.activeId;
  setLayout({ ...s.layout, workspaces: s.layout.workspaces.map((w) => (w.id === id ? fixWs(fn(w)) : w)) });
}

function fixWs(ws: Workspace): Workspace {
  const ls = L.leaves(ws.root);
  return {
    ...ws,
    focusedPaneId: ls.some((l) => l.id === ws.focusedPaneId) ? ws.focusedPaneId : ls[0]?.id ?? null,
    zoomedPaneId: ls.some((l) => l.id === ws.zoomedPaneId) ? ws.zoomedPaneId : null,
  };
}

export function focusPane(paneId: string) {
  if (activeWs().focusedPaneId === paneId) return;
  updateWs((w) => ({ ...w, focusedPaneId: paneId }));
}

export function focusedSessionId(s: State = get()): string | null {
  const ws = activeWs(s);
  const id = L.findLeaf(ws.root, ws.focusedPaneId)?.sessionId ?? null;
  return id && s.sessions[id] ? id : null;
}

export function focusedSession(s: State = get()): SessionInfo | null {
  const id = focusedSessionId(s);
  return id ? s.sessions[id] : null;
}

/** Workspace name where a session is visible (first match). */
export function sessionLocation(sid: string, s: State = get()): { ws: Workspace; paneId: string } | null {
  for (const ws of s.layout.workspaces) {
    const l = L.findLeafBySession(ws.root, sid);
    if (l) return { ws, paneId: l.id };
  }
  return null;
}

export function placeSession(sid: string, placement: Placement, paneId?: string) {
  if (placement === 'background') return;
  const ws = activeWs();
  const targetId = paneId ?? ws.focusedPaneId ?? L.leaves(ws.root)[0].id;
  const target = L.findLeaf(ws.root, targetId);
  const zone: DropZone = placement === 'right' && target?.sessionId ? 'right' : placement === 'down' && target?.sessionId ? 'bottom' : 'center';
  updateWs((w) => L.dropSession(w, targetId, zone, sid));
}

/** Bring a session into view: focus it if visible, else switch workspace, else put it in the focused pane. */
export function showSession(sid: string) {
  const s = get();
  const info = s.sessions[sid];
  if (!info) return;
  // 'dead' = stopped by a daemon restart or imported from history: resume on open.
  // ('exited' means it was quit on purpose; that waits for the Resume button.)
  if (info.status === 'dead') sessionOp('revive', { id: sid });
  const ws = activeWs(s);
  const here = L.findLeafBySession(ws.root, sid);
  if (here) {
    updateWs((w) => ({ ...w, focusedPaneId: here.id, zoomedPaneId: w.zoomedPaneId ? here.id : null }));
    return;
  }
  const other = s.layout.workspaces.find((w) => L.findLeafBySession(w.root, sid));
  if (other) {
    const l = L.findLeafBySession(other.root, sid)!;
    setLayout({
      ...s.layout,
      activeId: other.id,
      workspaces: s.layout.workspaces.map((w) => (w.id === other.id ? { ...w, focusedPaneId: l.id } : w)),
    });
    return;
  }
  const focused = L.findLeaf(ws.root, ws.focusedPaneId);
  const empty = focused && !focused.sessionId ? focused : L.leaves(ws.root).find((l) => !l.sessionId);
  const target = empty ?? focused ?? L.leaves(ws.root)[0];
  updateWs((w) => ({ ...L.dropSession(w, target.id, 'center', sid), zoomedPaneId: w.zoomedPaneId ? target.id : null }));
}

export function closePane(paneId?: string) {
  const ws = activeWs();
  const id = paneId ?? ws.focusedPaneId;
  if (!id) return;
  updateWs((w) => {
    const ls = L.leaves(w.root);
    const idx = ls.findIndex((l) => l.id === id);
    const root = L.removeLeaf(w.root, id);
    const nls = L.leaves(root);
    const focus = nls.find((l) => l.id === w.focusedPaneId && l.id !== id) ?? nls[Math.max(0, Math.min(idx, nls.length - 1))];
    return { ...w, root, focusedPaneId: focus?.id ?? null, zoomedPaneId: null };
  });
}

export function splitPane(zone: Exclude<DropZone, 'center'>, paneId?: string) {
  const ws = activeWs();
  const id = paneId ?? ws.focusedPaneId;
  if (!id) return;
  const nl = L.leaf();
  updateWs((w) => ({ ...w, root: L.splitLeaf(w.root, id, zone, nl), focusedPaneId: nl.id, zoomedPaneId: null }));
}

export function toggleZoom(paneId?: string) {
  updateWs((w) => {
    const id = paneId ?? w.focusedPaneId;
    return { ...w, zoomedPaneId: w.zoomedPaneId ? null : id, focusedPaneId: id };
  });
}

export function equalizePanes() {
  updateWs((w) => ({ ...w, root: L.equalize(w.root) }));
}

export function setSplitSizes(splitId: string, sizes: number[], push: boolean) {
  const s = get();
  const layout = {
    ...s.layout,
    workspaces: s.layout.workspaces.map((w) => (w.id === s.layout.activeId ? { ...w, root: L.setSizes(w.root, splitId, sizes) } : w)),
  };
  setLayout(layout, push);
}

export function dropOnPane(paneId: string, zone: DropZone, item: DragItem) {
  updateWs((w) => L.dropSession(w, paneId, zone, item.sessionId));
}

export function swapPaneSessions(a: string, b: string) {
  updateWs((w) => {
    const la = L.findLeaf(w.root, a);
    const lb = L.findLeaf(w.root, b);
    if (!la || !lb) return w;
    let root = L.setLeafSession(w.root, a, lb.sessionId);
    root = L.setLeafSession(root, b, la.sessionId);
    return { ...w, root, focusedPaneId: b };
  });
}

/** Focus the neighbouring pane in a direction, using on-screen geometry. */
export function focusDirection(dir: 'Left' | 'Right' | 'Up' | 'Down') {
  const ws = activeWs();
  const cur = document.querySelector<HTMLElement>(`[data-pane-id="${ws.focusedPaneId}"]`);
  if (!cur) return;
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  let best: { id: string; score: number } | null = null;
  document.querySelectorAll<HTMLElement>('[data-pane-id]').forEach((el) => {
    const id = el.dataset.paneId!;
    if (id === ws.focusedPaneId) return;
    const o = el.getBoundingClientRect();
    const ox = o.left + o.width / 2;
    const oy = o.top + o.height / 2;
    const dx = ox - cx;
    const dy = oy - cy;
    const ok =
      (dir === 'Left' && o.right <= r.left + 2) ||
      (dir === 'Right' && o.left >= r.right - 2) ||
      (dir === 'Up' && o.bottom <= r.top + 2) ||
      (dir === 'Down' && o.top >= r.bottom - 2);
    if (!ok) return;
    const primary = dir === 'Left' || dir === 'Right' ? Math.abs(dx) : Math.abs(dy);
    const secondary = dir === 'Left' || dir === 'Right' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2;
    if (!best || score < best.score) best = { id, score };
  });
  if (best) focusPane((best as { id: string }).id);
}

// ---------------- workspaces ----------------

export function addWorkspace(name?: string) {
  const s = get();
  const w = L.newWorkspace(name || `Workspace ${s.layout.workspaces.length + 1}`);
  setLayout({ workspaces: [...s.layout.workspaces, w], activeId: w.id });
}

export function renameWorkspace(id: string, name: string) {
  if (!name.trim()) return;
  updateWs((w) => ({ ...w, name: name.trim() }), id);
}

export function closeWorkspace(id: string) {
  const s = get();
  if (s.layout.workspaces.length <= 1) return;
  const idx = s.layout.workspaces.findIndex((w) => w.id === id);
  const workspaces = s.layout.workspaces.filter((w) => w.id !== id);
  const activeId = s.layout.activeId === id ? workspaces[Math.max(0, idx - 1)].id : s.layout.activeId;
  setLayout({ workspaces, activeId });
}

export function switchWorkspace(target: string | number) {
  const s = get();
  const ws = s.layout.workspaces;
  let id: string;
  if (typeof target === 'number') {
    const idx = ws.findIndex((w) => w.id === s.layout.activeId);
    id = ws[(idx + target + ws.length) % ws.length].id;
  } else id = target;
  if (id !== s.layout.activeId) setLayout({ ...s.layout, activeId: id });
}

export function moveWorkspace(id: string, delta: number) {
  const s = get();
  const ws = [...s.layout.workspaces];
  const i = ws.findIndex((w) => w.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ws.length) return;
  [ws[i], ws[j]] = [ws[j], ws[i]];
  setLayout({ ...s.layout, workspaces: ws });
}

/** Move/copy a session into another workspace (drop on a workspace tab). */
export function sendToWorkspace(sid: string, wsId: string, fromPaneId?: string) {
  const s = get();
  let workspaces = s.layout.workspaces;
  if (fromPaneId) {
    workspaces = workspaces.map((w) => (w.id === s.layout.activeId ? fixWs({ ...w, root: L.removeLeaf(w.root, fromPaneId) }) : w));
  }
  workspaces = workspaces.map((w) => {
    if (w.id !== wsId) return w;
    if (L.findLeafBySession(w.root, sid)) return w;
    const focused = L.findLeaf(w.root, w.focusedPaneId) ?? L.leaves(w.root)[0];
    return fixWs(L.dropSession(w, focused.id, focused.sessionId ? 'right' : 'center', sid));
  });
  setLayout({ workspaces, activeId: wsId });
}

// ---------------- sessions ----------------

export async function createSession(opts: CreateSessionOpts, placement: Placement, paneId?: string) {
  const info = await api.req<SessionInfo>('create', opts);
  set({ sessions: { ...get().sessions, [info.id]: info } });
  placeSession(info.id, placement, paneId);
  return info;
}

export function defaultCwd(): string {
  const s = get();
  return s.settings.defaultCwd || s.daemon?.home || '';
}

/** Open a new terminal right away: default folder, shown in an empty pane or the focused one. */
export async function newTerminal(kind: SessionKind = 'claude', cwd?: string) {
  try {
    const info = await api.req<SessionInfo>('create', { kind, cwd: cwd || defaultCwd() });
    set({ sessions: { ...get().sessions, [info.id]: info } });
    showSession(info.id);
    return info;
  } catch (e: any) {
    toast(e.message || String(e), 'error');
  }
}

/** New session placed explicitly (split right/down) — used by pane buttons and shortcuts. */
export async function quickSession(placement: Placement = 'right', kind: SessionKind = 'claude') {
  try {
    await createSession({ kind, cwd: defaultCwd() }, placement);
  } catch (e: any) {
    toast(e.message || String(e), 'error');
  }
}

/** Branch a Claude conversation into a new session; the original keeps running untouched. */
export async function forkSession(id?: string) {
  const sid = id ?? focusedSessionId();
  const src = sid ? get().sessions[sid] : null;
  if (!src || src.kind !== 'claude') return toast('Select a Claude session to fork', 'error');
  try {
    const info = await api.req<SessionInfo>('fork', { id: src.id });
    set({ sessions: { ...get().sessions, [info.id]: info } });
    showSession(info.id);
    toast(`Forked “${src.name}” — the original is still in the sidebar`);
  } catch (e: any) {
    toast(e.message || String(e), 'error');
  }
}

// ---------------- notepad ----------------

/** The session whose notepad applies right now: the focused one, if it's a Claude session. */
export function notepadSession(s: State = get()): SessionInfo | null {
  const id = focusedSessionId(s);
  const f = id ? s.sessions[id] : undefined;
  return f?.kind === 'claude' ? f : null;
}
export function isNotepadOpen(s: State = get()): boolean {
  const n = notepadSession(s);
  return !!n && s.prefs.notesOpenFor.includes(n.id);
}
/** Opens or closes the focused session's notepad; other sessions keep their own state. */
export function toggleNotepad(open = !isNotepadOpen()) {
  const n = notepadSession();
  if (!n) {
    if (open) toast('Focus a Claude session to open its notepad');
    return;
  }
  const rest = get().prefs.notesOpenFor.filter((x) => x !== n.id && get().sessions[x]);
  setPrefs({ notesOpenFor: open ? [...rest, n.id] : rest });
}

let notesTimer: any = null;
function saveNotes(notes: Note[]) {
  set({ notes });
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => api.req('setNotes', { notes: get().notes }).catch(() => {}), 300);
}
/** Adds a note (empty by default) to a session's notepad, at the top, and returns its id. */
export function addNote(sessionId: string, text = ''): string {
  const id = L.uid();
  saveNotes([{ id, sessionId, text, createdAt: Date.now() }, ...get().notes]);
  return id;
}
/** The notes shown in a session's notepad: its own, plus unassigned ones from before notepads were per session. */
export function notesFor(notes: Note[], sessionId: string | null | undefined): { own: Note[]; unassigned: Note[] } {
  return { own: sessionId ? notes.filter((n) => n.sessionId === sessionId) : [], unassigned: notes.filter((n) => !n.sessionId) };
}
export function editNote(id: string, text: string) {
  saveNotes(get().notes.map((n) => (n.id === id ? { ...n, text } : n)));
}
/** Marks a note as refined (shown as a tag on it), or clears the mark. */
export function setNoteRefined(id: string, refined: Note['refined']) {
  saveNotes(get().notes.map((n) => (n.id === id ? { ...n, refined } : n)));
}
export function deleteNote(id: string) {
  saveNotes(get().notes.filter((n) => n.id !== id));
}
export function clearSentNotes(sessionId: string) {
  saveNotes(get().notes.filter((n) => !(n.sentAt && n.sessionId === sessionId)));
}
export type RefineMode = 'quick' | 'deep';
/**
 * Rewrites a note into a clear prompt and returns it; the caller puts it in place.
 * quick: Haiku, no tools. deep: Haiku reading the session's project first (slower, costs more).
 */
export async function refineText(text: string, mode: RefineMode = 'quick', sessionId?: string): Promise<string | undefined> {
  if (!text.trim()) return;
  try {
    const r = await api.req('refine', { text, mode, sessionId }, mode === 'deep' ? 250_000 : 65_000);
    return r?.text || undefined;
  } catch (e: any) {
    toast(e.message || String(e), 'error');
  }
}
/** Types a note into its session and presses Enter. Asks first if Claude is busy or waiting on you, unless force. */
export async function sendNote(noteId: string, sessionId: string, force = false) {
  const n = get().notes.find((x) => x.id === noteId);
  const s = get().sessions[sessionId];
  if (!n || !s || !n.text.trim()) return;
  if (!force && s.status === 'working') {
    confirmAction(
      `“${s.name}” is still working`,
      'Claude hasn’t finished its current task. Sending now hands it this note mid-task, which can change what it’s doing. You can wait until it’s done instead.',
      'Send anyway',
      () => sendNote(noteId, sessionId, true),
      false
    );
    return;
  }
  if (!force && s.status === 'needs-input') {
    confirmAction(
      `“${s.name}” is waiting on you`,
      'Claude is asking a question or waiting for permission. Sending now types this note into that prompt, where it could answer it by accident. Deal with the prompt first, then send.',
      'Send anyway',
      () => sendNote(noteId, sessionId, true)
    );
    return;
  }
  try {
    if (s.status === 'dead' || s.status === 'exited') throw new Error(`“${s.name}” isn't running — open it first`);
    await api.req('send', { id: sessionId, text: n.text });
    saveNotes(get().notes.map((x) => (x.id === noteId ? { ...x, sessionId: x.sessionId ?? sessionId, sentAt: Date.now(), sentTo: s.name } : x)));
    showSession(sessionId);
    toast(`Sent to “${s.name}”`);
  } catch (e: any) {
    toast(e.message || String(e), 'error');
  }
}

export async function sessionOp(op: string, args: any) {
  try {
    return await api.req(op, args);
  } catch (e: any) {
    toast(e.message || String(e), 'error');
  }
}

export function renameSession(id: string, name: string) {
  if (!name.trim()) return;
  const s = get().sessions[id];
  if (s) set({ sessions: { ...get().sessions, [id]: { ...s, name: name.trim() } } });
  sessionOp('update', { id, patch: { name } });
}

const isRunning = (st: SessionStatus) => st !== 'exited' && st !== 'dead';

export function killSession(id: string) {
  const s = get().sessions[id];
  if (!s) return;
  const go = () => sessionOp('kill', { id });
  if (s.status === 'working' || s.status === 'needs-input') confirmAction(`Stop “${s.name}”?`, 'Claude is in the middle of a task. The conversation is kept and can be resumed.', 'Stop process', go);
  else go();
}

export async function restartSession(id: string, fresh = false) {
  const s = get().sessions[id];
  if (!s) return;
  if (isRunning(s.status)) {
    await sessionOp('kill', { id });
    const t0 = Date.now();
    while (Date.now() - t0 < 6000) {
      await new Promise((r) => setTimeout(r, 150));
      const cur = get().sessions[id];
      if (!cur || !isRunning(cur.status)) break;
    }
  }
  await sessionOp('revive', { id, fresh });
}

export function removeSession(id: string) {
  const s = get().sessions[id];
  if (!s) return;
  const go = () => {
    sessionOp('remove', { id });
    if (get().prefs.notesOpenFor.includes(id)) setPrefs({ notesOpenFor: get().prefs.notesOpenFor.filter((x) => x !== id) });
  };
  if (isRunning(s.status))
    confirmAction(
      `Kill “${s.name}”?`,
      s.kind === 'claude'
        ? 'The process will be stopped and the session removed from TooManyTerminals. The conversation stays in Claude Code history (claude --resume).'
        : 'The shell will be terminated and the session removed from TooManyTerminals.',
      'Kill session',
      go
    );
  else go();
}

export function updateSession(id: string, patch: Partial<SessionInfo>) {
  const s = get().sessions[id];
  if (s) set({ sessions: { ...get().sessions, [id]: { ...s, ...patch } } });
  // JSON drops undefined, so "no colour" must go over the wire as null to reach the daemon.
  const wire: Record<string, unknown> = { ...patch };
  if ('color' in patch && !patch.color) wire.color = null;
  sessionOp('update', { id, patch: wire });
}

export function updateSettings(patch: Partial<Settings>) {
  set({ settings: { ...get().settings, ...patch } });
  api.req('setSettings', { patch }).catch((e) => toast(String(e.message || e), 'error'));
}

// ---------------- ordering / attention ----------------

export const STATUS_RANK: Record<SessionStatus, number> = {
  attention: 0,
  'needs-input': 1,
  done: 2,
  working: 3,
  starting: 4,
  idle: 5,
  dead: 6,
  exited: 7,
};

export const projectOf = (s: SessionInfo) => s.cwd.split(/[\\/]/).filter(Boolean).pop() || s.cwd;

// ---------------- groups ----------------

let groupsTimer: any = null;
function saveGroups(groups: SessionGroup[]) {
  set({ groups });
  clearTimeout(groupsTimer);
  groupsTimer = setTimeout(() => api.req('setGroups', { groups: get().groups }).catch((e) => toast(e.message || String(e), 'error')), 200);
}
/** Creates a group (optionally moving a session into it) and returns its id. */
export function createGroup(name = 'New group', sessionId?: string): string {
  const id = L.uid();
  saveGroups([...get().groups, { id, name }]);
  setPrefs({ group: 'folders', collapsed: get().prefs.collapsed.filter((x) => x !== id) });
  if (sessionId) {
    // the daemon must know the group before a session can be filed under it
    clearTimeout(groupsTimer);
    api
      .req('setGroups', { groups: get().groups })
      .then(() => setSessionGroup(sessionId, id))
      .catch((e) => toast(e.message || String(e), 'error'));
  }
  return id;
}
export function renameGroup(id: string, name: string) {
  if (!name.trim()) return;
  saveGroups(get().groups.map((g) => (g.id === id ? { ...g, name: name.trim() } : g)));
}
/** Deletes a group; its sessions go back to Default. */
export function deleteGroup(id: string) {
  saveGroups(get().groups.filter((g) => g.id !== id));
  set({ sessions: Object.fromEntries(Object.entries(get().sessions).map(([k, s]) => [k, s.groupId === id ? { ...s, groupId: undefined } : s])) });
}
export function moveGroup(id: string, delta: number) {
  const g = [...get().groups];
  const i = g.findIndex((x) => x.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= g.length) return;
  [g[i], g[j]] = [g[j], g[i]];
  saveGroups(g);
}
/** Files a session under a group, or back under Default. */
export function setSessionGroup(sessionId: string, groupId: string | undefined) {
  const s = get().sessions[sessionId];
  const gid = groupId === DEFAULT_GROUP ? undefined : groupId;
  if (!s || (s.groupId || undefined) === gid) return;
  set({ sessions: { ...get().sessions, [sessionId]: { ...s, groupId: gid } } });
  sessionOp('update', { id: sessionId, patch: { groupId: gid ?? null } }); // null, as JSON drops undefined
}
export function toggleGroupCollapsed(id: string) {
  const c = get().prefs.collapsed;
  setPrefs({ collapsed: c.includes(id) ? c.filter((x) => x !== id) : [...c, id] });
}
/** The group a session shows under, taking unknown group ids as Default. */
export function groupIdOf(s: SessionInfo, groups: SessionGroup[] = get().groups): string {
  return s.groupId && groups.some((g) => g.id === s.groupId) ? s.groupId : DEFAULT_GROUP;
}

export function orderedSessions(s: State): SessionInfo[] {
  let list = Object.values(s.sessions);
  const q = s.filter.trim().toLowerCase();
  if (q)
    list = list.filter((x) =>
      [x.name, x.cwd, x.gitBranch, x.lastPrompt, x.title, x.activity].some((v) => v && v.toLowerCase().includes(q))
    );
  if (s.statusFilter !== 'all') list = list.filter((x) => x.status === s.statusFilter);
  const { sort, group } = s.prefs;
  const cmp = (a: SessionInfo, b: SessionInfo) => {
    if (sort === 'status') return STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.createdAt - b.createdAt;
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'recent') return b.lastActiveAt - a.lastActiveAt;
    return a.createdAt - b.createdAt;
  };
  const rank = (x: SessionInfo) => {
    const gid = groupIdOf(x, s.groups);
    return gid === DEFAULT_GROUP ? -1 : s.groups.findIndex((g) => g.id === gid);
  };
  list.sort((a, b) => {
    if (group === 'folders') {
      const g = rank(a) - rank(b);
      if (g) return g;
    } else if (group === 'project') {
      const g = projectOf(a).localeCompare(projectOf(b));
      if (g) return g;
    } else if (group === 'status') {
      const g = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (g) return g;
    }
    return Number(!!b.pinned) - Number(!!a.pinned) || cmp(a, b);
  });
  return list;
}

export function attentionList(s: State = get()) {
  return Object.values(s.sessions)
    .filter((x) => x.status === 'needs-input' || x.status === 'done')
    .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.statusSince - b.statusSince);
}

export function nextAttention() {
  const list = attentionList();
  if (!list.length) {
    toast('Nothing needs your attention 🎉');
    return;
  }
  const cur = focusedSessionId();
  const idx = list.findIndex((x) => x.id === cur);
  const next = list[(idx + 1) % list.length];
  showSession(next.id);
}

export function jumpToIndex(n: number) {
  const list = orderedSessions({ ...get(), filter: '', statusFilter: 'all' });
  const s = list[n];
  if (s) showSession(s.id);
}

export function cycleSession(delta: number) {
  const list = orderedSessions({ ...get(), filter: '', statusFilter: 'all' });
  if (!list.length) return;
  const cur = focusedSessionId();
  const idx = list.findIndex((x) => x.id === cur);
  showSession(list[(idx + delta + list.length) % list.length].id);
}
