// Commands: used by keyboard shortcuts, the command palette and menus.
import {
  useStore,
  activeWs,
  addWorkspace,
  closePane,
  closeWorkspace,
  cycleSession,
  equalizePanes,
  focusDirection,
  focusedSession,
  forkSession,
  newTerminal,
  jumpToIndex,
  killSession,
  nextAttention,
  quickSession,
  removeSession,
  restartSession,
  setPrefs,
  splitPane,
  switchWorkspace,
  toggleZoom,
  updateSettings,
  toast,
} from './store';
import * as terms from './terminals';
import { bridge } from './bridge';

export interface Command {
  id: string;
  title: string;
  category: string;
  run: () => void;
  enabled?: () => boolean;
}

const hasFocused = () => !!focusedSession();

// Shortcuts avoid keys Claude Code uses (Ctrl+C/D/L/R/O/T/K, Esc, Shift+Tab, Alt+V...).
export const KEYMAP: Record<string, string> = {
  'Ctrl+Shift+T': 'session.new',
  'Ctrl+Shift+K': 'session.fork',
  'Ctrl+Shift+H': 'session.import',
  'Ctrl+Shift+J': 'notes.toggle',
  'Ctrl+Shift+Enter': 'session.quickRight',
  'Ctrl+Shift+D': 'pane.splitRight',
  'Ctrl+Shift+E': 'pane.splitDown',
  'Ctrl+Shift+W': 'pane.close',
  'Ctrl+Shift+Z': 'pane.zoom',
  'Ctrl+Shift+Left': 'pane.focusLeft',
  'Ctrl+Shift+Right': 'pane.focusRight',
  'Ctrl+Shift+Up': 'pane.focusUp',
  'Ctrl+Shift+Down': 'pane.focusDown',
  'Ctrl+Shift+A': 'session.nextAttention',
  'Ctrl+Shift+P': 'palette',
  'Ctrl+Shift+F': 'pane.search',
  'Ctrl+Shift+B': 'sidebar.toggle',
  'Ctrl+Shift+R': 'session.rename',
  'Ctrl+Shift+N': 'workspace.new',
  'Ctrl+PageDown': 'workspace.next',
  'Ctrl+PageUp': 'workspace.prev',
  'Alt+Down': 'session.next',
  'Alt+Up': 'session.prev',
  'Ctrl+=': 'font.up',
  'Ctrl+Shift+=': 'font.up',
  'Ctrl+-': 'font.down',
  'Ctrl+0': 'font.reset',
  'Ctrl+,': 'settings',
  F1: 'help',
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`Alt+${i + 1}`, `session.jump${i + 1}`])),
};

export function keyString(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  let k = e.code;
  if (k.startsWith('Key')) k = k.slice(3);
  else if (k.startsWith('Digit')) k = k.slice(5);
  else if (k.startsWith('Arrow')) k = k.slice(5);
  else if (k.startsWith('Numpad') && /\d$/.test(k)) k = k.slice(6);
  else
    k =
      ({ Equal: '=', NumpadAdd: '=', Minus: '-', NumpadSubtract: '-', Comma: ',', Slash: '/', Backquote: '`', NumpadEnter: 'Enter' } as Record<
        string,
        string
      >)[k] ?? k;
  parts.push(k);
  return parts.join('+');
}

export function isAppShortcut(e: KeyboardEvent) {
  return !!KEYMAP[keyString(e)];
}

export function shortcutFor(id: string): string | undefined {
  return Object.entries(KEYMAP).find(([, v]) => v === id)?.[0];
}

function fontBy(delta: number) {
  const s = useStore.getState().settings;
  updateSettings({ fontSize: delta === 0 ? 13 : Math.max(8, Math.min(28, s.fontSize + delta)) });
}

export function getCommands(): Command[] {
  const set = useStore.setState;
  const cmds: Command[] = [
    { id: 'session.new', title: 'New Claude terminal', category: 'Session', run: () => newTerminal('claude') },
    { id: 'session.newIn', title: 'New terminal in another folder…', category: 'Session', run: () => set({ dialog: { type: 'new' } }) },
    { id: 'session.newShell', title: 'New shell terminal', category: 'Session', run: () => newTerminal('shell') },
    {
      id: 'session.fork',
      title: 'Fork focused conversation into a new session',
      category: 'Session',
      enabled: () => focusedSession()?.kind === 'claude',
      run: () => forkSession(),
    },
    { id: 'session.import', title: 'Import past Claude sessions…', category: 'Session', run: () => set({ dialog: { type: 'import' } }) },
    { id: 'notes.toggle', title: 'Toggle notepad (idea backlog)', category: 'View', run: () => setPrefs({ notesOpen: !useStore.getState().prefs.notesOpen }) },
    { id: 'session.quickRight', title: 'Quick Claude session (same folder, split right)', category: 'Session', run: () => quickSession('right') },
    { id: 'session.quickDown', title: 'Quick Claude session (same folder, split down)', category: 'Session', run: () => quickSession('down') },
    { id: 'session.quickHere', title: 'Quick Claude session in focused pane', category: 'Session', run: () => quickSession('focused') },
    { id: 'session.shell', title: 'New shell (same folder, split down)', category: 'Session', run: () => quickSession('down', 'shell') },
    { id: 'session.nextAttention', title: 'Jump to next session that needs you', category: 'Session', run: nextAttention },
    { id: 'session.next', title: 'Next session', category: 'Session', run: () => cycleSession(1) },
    { id: 'session.prev', title: 'Previous session', category: 'Session', run: () => cycleSession(-1) },
    {
      id: 'session.rename',
      title: 'Rename focused session',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (f) set({ renaming: f.id });
      },
    },
    {
      id: 'session.restart',
      title: 'Restart focused session (resume conversation)',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (f) restartSession(f.id);
      },
    },
    {
      id: 'session.fresh',
      title: 'Restart focused session with a fresh conversation',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (f) restartSession(f.id, true);
      },
    },
    {
      id: 'session.kill',
      title: 'Stop focused session process',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (f) killSession(f.id);
      },
    },
    {
      id: 'session.remove',
      title: 'Remove focused session',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (f) removeSession(f.id);
      },
    },
    {
      id: 'session.copyScreen',
      title: 'Copy terminal text (selection or whole buffer)',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (!f) return;
        navigator.clipboard.writeText(terms.getSelectionOrScreen(f.id)).then(() => toast('Copied terminal text'));
      },
    },
    {
      id: 'session.scrollBottom',
      title: 'Scroll to bottom',
      category: 'Session',
      enabled: hasFocused,
      run: () => {
        const f = focusedSession();
        if (f) terms.scrollToBottom(f.id);
      },
    },
    { id: 'pane.splitRight', title: 'Split pane right', category: 'Pane', run: () => splitPane('right') },
    { id: 'pane.splitDown', title: 'Split pane down', category: 'Pane', run: () => splitPane('bottom') },
    { id: 'pane.close', title: 'Close pane (session keeps running)', category: 'Pane', run: () => closePane() },
    { id: 'pane.zoom', title: 'Toggle zoom (maximize pane)', category: 'Pane', run: () => toggleZoom() },
    { id: 'pane.equalize', title: 'Equalize pane sizes', category: 'Pane', run: equalizePanes },
    { id: 'pane.focusLeft', title: 'Focus pane left', category: 'Pane', run: () => focusDirection('Left') },
    { id: 'pane.focusRight', title: 'Focus pane right', category: 'Pane', run: () => focusDirection('Right') },
    { id: 'pane.focusUp', title: 'Focus pane above', category: 'Pane', run: () => focusDirection('Up') },
    { id: 'pane.focusDown', title: 'Focus pane below', category: 'Pane', run: () => focusDirection('Down') },
    {
      id: 'pane.search',
      title: 'Find in terminal',
      category: 'Pane',
      enabled: hasFocused,
      run: () => set({ searchPane: activeWs().focusedPaneId }),
    },
    { id: 'workspace.new', title: 'New workspace', category: 'Workspace', run: () => addWorkspace() },
    { id: 'workspace.next', title: 'Next workspace', category: 'Workspace', run: () => switchWorkspace(1) },
    { id: 'workspace.prev', title: 'Previous workspace', category: 'Workspace', run: () => switchWorkspace(-1) },
    {
      id: 'workspace.close',
      title: 'Close current workspace (sessions keep running)',
      category: 'Workspace',
      enabled: () => useStore.getState().layout.workspaces.length > 1,
      run: () => closeWorkspace(activeWs().id),
    },
    { id: 'sidebar.toggle', title: 'Toggle sidebar', category: 'View', run: () => setPrefs({ sidebarVisible: !useStore.getState().prefs.sidebarVisible }) },
    { id: 'font.up', title: 'Increase font size', category: 'View', run: () => fontBy(1) },
    { id: 'font.down', title: 'Decrease font size', category: 'View', run: () => fontBy(-1) },
    { id: 'font.reset', title: 'Reset font size', category: 'View', run: () => fontBy(0) },
    { id: 'palette', title: 'Command palette', category: 'View', run: () => set({ palette: true, menu: null }) },
    { id: 'settings', title: 'Settings', category: 'App', run: () => set({ dialog: { type: 'settings' } }) },
    { id: 'help', title: 'Keyboard shortcuts & help', category: 'App', run: () => set({ dialog: { type: 'help' } }) },
    { id: 'app.reload', title: 'Reload window', category: 'App', run: () => location.reload() },
  ];
  if (bridge) {
    cmds.push({
      id: 'app.quitAll',
      title: 'Quit and stop all sessions',
      category: 'App',
      run: () => bridge!.quitAll(),
    });
    cmds.push({ id: 'app.restartDaemon', title: 'Restart TooManyTerminals daemon', category: 'App', run: () => bridge!.restartDaemon() });
  }
  for (let i = 1; i <= 9; i++)
    cmds.push({ id: `session.jump${i}`, title: `Jump to session ${i}`, category: 'Session', run: () => jumpToIndex(i - 1) });
  return cmds;
}

export function runCommand(id: string) {
  const c = getCommands().find((x) => x.id === id);
  if (c && (!c.enabled || c.enabled())) c.run();
}

export function handleGlobalKey(e: KeyboardEvent): boolean {
  const id = KEYMAP[keyString(e)];
  if (!id) return false;
  const st = useStore.getState();
  // Inside text inputs, leave editing keys alone.
  const tgt = e.target as HTMLElement | null;
  const inField = tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA') && !tgt.classList.contains('xterm-helper-textarea');
  if (inField && (id.startsWith('font.') || id === 'session.next' || id === 'session.prev')) return false;
  if ((st.dialog || st.palette) && id !== 'palette') return false;
  e.preventDefault();
  e.stopPropagation();
  runCommand(id);
  return true;
}
