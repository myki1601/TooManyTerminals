import { useEffect } from 'react';
import { useStore, focusedSessionId, setPrefs, showSession, attentionList } from './store';
import { handleGlobalKey, runCommand } from './commands';
import { api } from './api';
import { bridge } from './bridge';
import { Sidebar } from './components/Sidebar';
import { TopBar, WorkspaceView } from './components/Workspace';
import { Dialogs } from './components/Dialogs';
import { Palette } from './components/Palette';
import { ContextMenu, Toasts, ConnectionBanner } from './components/Common';

function SidebarResizer() {
  return (
    <div
      className="sb-resizer"
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        document.body.classList.add('resizing-x');
        const move = (ev: PointerEvent) => setPrefs({ sidebarWidth: Math.max(240, Math.min(640, window.innerWidth - ev.clientX)) });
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

/** Mark "done" sessions as seen once you are actually looking at them. */
function useAttentionAck() {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const st = useStore.getState();
        const id = focusedSessionId(st);
        if (!id || !document.hasFocus() || document.visibilityState !== 'visible') return;
        if (st.sessions[id]?.status === 'done') api.req('ack', { id }).catch(() => {});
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
    const needsInput = list.filter((s) => s.status === 'needs-input').length;
    const done = list.filter((s) => s.status === 'done').length;
    const working = list.filter((s) => s.status === 'working').length;
    const n = needsInput + done;
    document.title = n ? `(${n}) TooManyTerminals` : 'TooManyTerminals';
    bridge?.setAttention({ needsInput, done, working });
    const icon = document.querySelector<HTMLLinkElement>('link[rel=icon]');
    if (icon) icon.href = faviconFor(needsInput ? '#f5b83d' : done ? '#4cc38a' : working ? '#6cb6ff' : '#e0875f');
  }, [sessions]);
}

function faviconFor(color: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="1" y="1" width="22" height="22" rx="6" fill="#1d2129"/><rect x="5" y="5" width="6" height="6" rx="1.6" fill="${color}"/><rect x="13" y="5" width="6" height="6" rx="1.6" fill="#6cb6ff"/><rect x="5" y="13" width="6" height="6" rx="1.6" fill="#4cc38a"/><rect x="13" y="13" width="6" height="6" rx="1.6" fill="#f5b83d"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

export function App() {
  const prefs = useStore((s) => s.prefs);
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
    <div className="app" style={{ gridTemplateColumns: prefs.sidebarVisible ? `minmax(0,1fr) 5px ${prefs.sidebarWidth}px` : 'minmax(0,1fr)' }}>
      <main className="main">
        <TopBar />
        <WorkspaceView />
      </main>
      {prefs.sidebarVisible && (
        <>
          <SidebarResizer />
          <Sidebar />
        </>
      )}
      <Dialogs />
      <Palette />
      <ContextMenu />
      <Toasts />
      <ConnectionBanner />
    </div>
  );
}
