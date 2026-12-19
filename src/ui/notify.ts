import type { SessionInfo } from '../shared/types';
import { useStore, focusedSessionId, showSession } from './store';
import { bridge } from './bridge';

const lastNotified = new Map<string, number>();
let audio: AudioContext | null = null;

function chime(kind: 'input' | 'done') {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    const notes = kind === 'input' ? [880, 1175, 880] : [659, 988];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.12;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.25);
    });
  } catch {}
}

function notify(title: string, body: string, sessionId: string) {
  if (bridge) {
    bridge.notify({ title, body, sessionId });
    return;
  }
  if (!('Notification' in window)) return;
  const show = () => {
    const n = new Notification(title, { body, tag: sessionId, silent: true });
    n.onclick = () => {
      window.focus();
      showSession(sessionId);
      n.close();
    };
  };
  if (Notification.permission === 'granted') show();
  else if (Notification.permission === 'default') Notification.requestPermission().then((p) => p === 'granted' && show());
}

export function isWatching(id: string) {
  return document.hasFocus() && document.visibilityState === 'visible' && focusedSessionId() === id;
}

export function onStatusChange(prev: SessionInfo | undefined, next: SessionInfo) {
  if (!prev || prev.status === next.status) return;
  const { settings } = useStore.getState();
  const now = Date.now();
  if (now - (lastNotified.get(next.id) ?? 0) < 4000) return;
  const watching = isWatching(next.id);
  if (next.status === 'attention' && settings.notifyOnInput && !watching) {
    lastNotified.set(next.id, now);
    notify(`${next.name} needs attention`, next.lastMessage || 'Claude stopped early', next.id);
    if (settings.sound) chime('input');
  } else if (next.status === 'needs-input' && settings.notifyOnInput && !watching) {
    lastNotified.set(next.id, now);
    notify(`${next.name} needs you`, next.lastMessage || 'Claude is waiting for your input', next.id);
    if (settings.sound) chime('input');
  } else if (next.status === 'done' && (prev.status === 'working' || prev.status === 'needs-input') && settings.notifyOnDone && !watching) {
    lastNotified.set(next.id, now);
    notify(`${next.name} finished`, next.lastPrompt ? `“${next.lastPrompt.slice(0, 120)}”` : 'Claude is done', next.id);
    if (settings.sound) chime('done');
  }
}
