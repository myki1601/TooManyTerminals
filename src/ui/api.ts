import type { ClientMsg, ServerMsg } from '../shared/types';
import { defaultSettings } from '../shared/defaults';
import { useStore, toast } from './store';
import * as terms from './terminals';
import { onStatusChange } from './notify';

function getToken(): string {
  const hash = new URLSearchParams(location.hash.slice(1));
  const t = hash.get('token');
  if (t) {
    sessionStorage.setItem('tmt.token', t);
    history.replaceState(null, '', location.pathname + location.search);
    return t;
  }
  return sessionStorage.getItem('tmt.token') || '';
}

class Api {
  private ws: WebSocket | null = null;
  private rid = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: any }>();
  private retries = 0;
  token = getToken();

  connect() {
    const url = `ws://${location.host}/ws?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
    };
    ws.onmessage = (ev) => {
      try {
        this.dispatch(JSON.parse(ev.data));
      } catch (e) {
        console.error('bad message', e);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      useStore.setState({ connected: false });
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('Disconnected from daemon'));
      }
      this.pending.clear();
      const delay = Math.min(5000, 300 * 2 ** this.retries++);
      setTimeout(() => this.connect(), delay);
    };
  }

  get retryCount() {
    return this.retries;
  }

  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  req<T = any>(op: string, args?: any, timeoutMs = 20000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return reject(new Error('Not connected to the TooManyTerminals daemon'));
      const rid = ++this.rid;
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error(`Request "${op}" timed out`));
      }, timeoutMs);
      this.pending.set(rid, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ t: 'req', rid, op, args }));
    });
  }

  private dispatch(m: ServerMsg) {
    const st = useStore.getState();
    switch (m.t) {
      case 'init': {
        const sessions = Object.fromEntries(m.sessions.map((s) => [s.id, s]));
        useStore.setState({
          connected: true,
          everConnected: true,
          daemon: m.daemon,
          sessions,
          layout: m.layout,
          settings: { ...defaultSettings(), ...m.settings },
          notes: m.notes ?? [],
          groups: m.groups ?? [],
          limits: m.limits ?? null,
        });
        terms.pruneMissing(new Set(Object.keys(sessions)));
        terms.applySettings();
        terms.reattachAll();
        break;
      }
      case 'session': {
        const prev = st.sessions[m.s.id];
        useStore.setState({ sessions: { ...st.sessions, [m.s.id]: m.s } });
        onStatusChange(prev, m.s);
        break;
      }
      case 'removed': {
        const { [m.id]: _gone, ...rest } = st.sessions;
        useStore.setState({ sessions: rest });
        terms.dispose(m.id);
        break;
      }
      case 'layout':
        useStore.setState({ layout: m.layout });
        break;
      case 'settings':
        useStore.setState({ settings: { ...defaultSettings(), ...m.settings } });
        terms.applySettings();
        break;
      case 'out':
        terms.write(m.id, m.d);
        break;
      case 'snap':
        terms.snapshot(m.id, m.d);
        break;
      case 'res': {
        const p = this.pending.get(m.rid);
        if (!p) return;
        this.pending.delete(m.rid);
        clearTimeout(p.timer);
        if (m.ok) p.resolve(m.data);
        else p.reject(new Error(m.error || 'Request failed'));
        break;
      }
      case 'notes':
        useStore.setState({ notes: m.notes });
        break;
      case 'groups':
        useStore.setState({ groups: m.groups });
        break;
      case 'limits':
        useStore.setState({ limits: m.limits });
        break;
      case 'toast':
        toast(m.msg, m.level);
        break;
    }
  }
}

export const api = new Api();
