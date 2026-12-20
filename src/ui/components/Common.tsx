import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionInfo, SessionStatus } from '../../shared/types';
import { useStore, confirmAction, type MenuItem } from '../store';
import { api } from '../api';
import { bridge } from '../bridge';

export const STATUS_LABEL: Record<SessionStatus, string> = {
  starting: 'Starting',
  idle: 'Idle',
  working: 'Working',
  'needs-input': 'Needs you',
  attention: 'Needs attention',
  done: 'Done',
  exited: 'Exited',
  dead: 'Stopped',
};

export const COLORS = ['#e5484d', '#f08c3a', '#f5d90a', '#46a758', '#3e9bff', '#8e4ec6', '#e93d82'];

export function StatusIcon({ status, size = 14 }: { status: SessionStatus; size?: number }) {
  return <span className={`status-icon st-${status}`} style={{ width: size, height: size }} data-tip={STATUS_LABEL[status]} />;
}

export function useNow(ms = 15000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function rel(ts: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function duration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function subtitle(s: SessionInfo): string {
  switch (s.status) {
    case 'needs-input':
      return s.lastMessage || 'Waiting for your input';
    case 'attention':
      return s.lastMessage || 'Needs attention';
    case 'working':
      return s.activity || 'Working…';
    case 'done':
      return s.lastPrompt ? `Finished: ${s.lastPrompt}` : 'Finished';
    case 'starting':
      return 'Starting Claude…';
    case 'dead':
      return s.imported ? 'Past conversation — open to resume' : 'Stopped — open to resume';
    case 'exited':
      return `Process exited${s.exitCode != null ? ` (code ${s.exitCode})` : ''}`;
    default:
      if (s.kind === 'shell') return s.title || 'Shell';
      return s.lastPrompt ? `Last: ${s.lastPrompt}` : s.title || 'Ready for a prompt';
  }
}

export function ContextMenu() {
  const menu = useStore((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(menu.x, window.innerWidth - r.width - 6), y: Math.min(menu.y, window.innerHeight - r.height - 6) });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'mousedown' && ref.current?.contains(e.target as Node)) return;
      useStore.setState({ menu: null });
    };
    window.addEventListener('mousedown', close, true);
    window.addEventListener('keydown', close, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close, true);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  if (!menu) return null;
  const run = (it: MenuItem) => {
    if (it.disabled) return;
    useStore.setState({ menu: null });
    it.onClick?.();
  };
  return (
    <div className="ctx-menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
      {menu.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="ctx-sep" />
        ) : it.colors ? (
          <div key={i} className="ctx-colors">
            <button className={`swatch none ${!it.colors.current ? 'on' : ''}`} data-tip="No color" onClick={() => (useStore.setState({ menu: null }), it.colors!.onPick(undefined))} />
            {COLORS.map((c) => (
              <button
                key={c}
                className={`swatch ${it.colors!.current === c ? 'on' : ''}`}
                style={{ background: c }}
                onClick={() => (useStore.setState({ menu: null }), it.colors!.onPick(c))}
              />
            ))}
          </div>
        ) : (
          <button key={i} className={`ctx-item ${it.danger ? 'danger' : ''}`} disabled={it.disabled} onClick={() => run(it)}>
            {it.note ? (
              <span className="ctx-label">
                <span>{it.label}</span>
                <span className={`ctx-note ${it.warn ? 'warn' : ''}`}>{it.note}</span>
              </span>
            ) : (
              <span>{it.label}</span>
            )}
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        )
      )}
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.level}`}>
          {t.msg}
        </div>
      ))}
    </div>
  );
}

/** Restarts the daemon, asking first if that would interrupt Claude mid-task. */
export function restartDaemonSafely() {
  if (!bridge) return;
  const busy = Object.values(useStore.getState().sessions).filter((s) => s.status === 'working' || s.status === 'needs-input');
  if (!busy.length) return bridge.restartDaemon();
  confirmAction(
    'Restart the background process?',
    `${busy.map((s) => `“${s.name}”`).join(', ')} ${busy.length === 1 ? 'is' : 'are'} in the middle of something. Restarting stops ${busy.length === 1 ? 'it' : 'them'}; every Claude session then resumes its conversation, but the step in progress is cut short.`,
    'Restart now',
    () => bridge!.restartDaemon(),
    false
  );
}

/** Shown when the daemon is running older code than the app was built with. */
export function RestartBanner() {
  const build = useStore((s) => (s.connected ? s.daemon?.build ?? '' : null));
  const [later, setLater] = useState(false);
  if (build === null || build === __DAEMON_BUILD__ || later) return null;
  return (
    <div className="restart-banner">
      <span>
        <b>TooManyTerminals was updated.</b> Restart its background process to finish; your sessions resume where they left off.
      </span>
      {bridge && (
        <button className="btn small primary" onClick={restartDaemonSafely}>
          Restart now
        </button>
      )}
      <button className="btn small ghost" onClick={() => setLater(true)}>
        Later
      </button>
    </div>
  );
}

export function ConnectionBanner() {
  const connected = useStore((s) => s.connected);
  const ever = useStore((s) => s.everConnected);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (connected) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, [connected]);
  if (connected) return null;
  return (
    <div className="conn-banner">
      <span className="spinner" />
      {ever ? 'Lost connection to the TooManyTerminals daemon — reconnecting…' : 'Connecting to the TooManyTerminals daemon…'}
      {slow && bridge && (
        <button className="btn small" onClick={() => bridge!.restartDaemon()}>
          Restart daemon
        </button>
      )}
      {slow && !bridge && !api.token && <span className="muted">Open TooManyTerminals with the link printed by “npm run browser”.</span>}
    </div>
  );
}
