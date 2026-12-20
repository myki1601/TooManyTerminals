import { useEffect } from 'react';
import { useStore, focusedSessionId, setPrefs, showSession, attentionList, isNotepadOpen, type Prefs } from './store';
import { handleGlobalKey, runCommand } from './commands';
import { StatusBar } from './components/Usage';
import { Tooltips } from './components/Tooltip';
import { api } from './api';
import { bridge } from './bridge';
import { Sidebar } from './components/Sidebar';
import { TopBar, WorkspaceView } from './components/Workspace';
import { Dialogs } from './components/Dialogs';
import { Palette } from './components/Palette';
import { ContextMenu, Toasts, ConnectionBanner, RestartBanner } from './components/Common';
import { Notepad } from './components/Notepad';

/** Vertical drag handle; `width` maps the pointer x to the new panel width. */
function ColResizer({ className, width }: { className: string; width: (x: number) => Partial<Prefs> }) {
  return (
    <div
      className={className}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        document.body.classList.add('resizing-x');
        const move = (ev: PointerEvent) => setPrefs(width(ev.clientX));
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          document.body.classList.remove('resizing-x');
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}

/**
 * A "done" or "attention" session stays coloured while you're on it. It's marked seen only when you
 * move onto it from another session, so something that finishes while you watch it keeps its colour.
 */
function useAttentionAck() {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    let lastFocused: string | null = null;
    const check = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const st = useStore.getState();
        const id = focusedSessionId(st);
        if (!id || !document.hasFocus() || document.visibilityState !== 'visible') return;
        const arrived = id !== lastFocused;
        lastFocused = id;
        const status = st.sessions[id]?.status;
        if (arrived && (status === 'done' || status === 'attention')) api.req('ack', { id }).catch(() => {});
      }, 700);
    };
    const unsub = useStore.subscribe(check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('mousedown', check);
    window.addEventListener('keydown', check);
    return () => {
      unsub();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('mousedown', check);
      window.removeEventListener('keydown', check);
    };
  }, []);
}

/** Window title + tray/taskbar badges. */
function useAttentionBadge() {
  const sessions = useStore((s) => s.sessions);
  useEffect(() => {
    const list = Object.values(sessions);
    const attention = list.filter((s) => s.status === 'attention').length;
    const needsInput = list.filter((s) => s.status === 'needs-input').length;
    const done = list.filter((s) => s.status === 'done').length;
    const working = list.filter((s) => s.status === 'working').length;
    const n = attention + needsInput + done;
    document.title = n ? `(${n}) TooManyTerminals` : 'TooManyTerminals';
    bridge?.setAttention({ attention, needsInput, done, working });
    const icon = document.querySelector<HTMLLinkElement>('link[rel=icon]');
    if (icon) icon.href = faviconFor(attention ? '#ff4d6d' : needsInput ? '#f0b429' : done ? '#3fb950' : working ? '#4c9dff' : '#d6d6d6');
  }, [sessions]);
}

function faviconFor(color: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#141414"/><rect x="4" y="4" width="7" height="7" fill="${color}"/><rect x="13" y="4" width="7" height="7" fill="#5a5a5a"/><rect x="4" y="13" width="7" height="7" fill="#5a5a5a"/><rect x="13" y="13" width="7" height="7" fill="#5a5a5a"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

export function App() {
  const prefs = useStore((s) => s.prefs);
  const notesOpen = useStore((s) => isNotepadOpen(s));
  const settings = useStore((s) => s.settings);
  useAttentionAck();
  useAttentionBadge();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleGlobalKey(e);
    window.addEventListener('keydown', onKey, true);
    // Make sure a drag that ended outside any drop target clears state.
    const clearDrag = () => setTimeout(() => useStore.getState().dragging && useStore.setState({ dragging: null }), 0);
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    // Don't let the browser navigate to files dropped outside a terminal.
    const noNav = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', noNav);
    window.addEventListener('drop', noNav);
    bridge?.onFocusSession((id) => showSession(id));
    bridge?.onCommand((cmd) => {
      if (cmd === 'next-attention') {
        const l = attentionList();
        if (l[0]) showSession(l[0].id);
      } else runCommand(cmd);
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
      window.removeEventListener('dragover', noNav);
      window.removeEventListener('drop', noNav);
    };
  }, []);

  useEffect(() => {
    bridge?.setCloseToTray(settings.closeToTray);
  }, [settings.closeToTray]);

  return (
    <div className="app" style={{ gridTemplateColumns: prefs.sidebarVisible ? `minmax(0,1fr) 1px ${prefs.sidebarWidth}px` : 'minmax(0,1fr)' }}>
      <main className="main">
        <TopBar />
        <div className="main-row">
          <WorkspaceView />
          {notesOpen && (
            <>
              <ColResizer
                className="np-resizer"
                width={(x) => {
                  const right = window.innerWidth - (prefs.sidebarVisible ? useStore.getState().prefs.sidebarWidth + 1 : 0);
                  return { notesWidth: Math.max(220, Math.min(720, right - x)) };
                }}
              />
              <div className="notepad-col" style={{ width: prefs.notesWidth, display: 'flex' }}>
                <Notepad />
              </div>
            </>
          )}
        </div>
        <StatusBar />
      </main>
      {prefs.sidebarVisible && (
        <>
          <ColResizer className="sb-resizer" width={(x) => ({ sidebarWidth: Math.max(240, Math.min(640, window.innerWidth - x)) })} />
          <Sidebar />
        </>
      )}
      <Dialogs />
      <Palette />
      <ContextMenu />
      <Toasts />
      <ConnectionBanner />
      <RestartBanner />
      <Tooltips />
    </div>
  );
}
