import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, showSession, switchWorkspace, orderedSessions } from '../store';
import { getCommands, shortcutFor } from '../commands';
import { StatusIcon, subtitle } from './Common';

interface Item {
  key: string;
  label: string;
  detail?: string;
  hint?: string;
  section: string;
  status?: any;
  run: () => void;
}

function score(q: string, text: string): number {
  if (!q) return 1;
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i >= 0) return 100 - i + (i === 0 ? 50 : 0);
  let ti = 0;
  let s = 0;
  for (const ch of q) {
    const f = t.indexOf(ch, ti);
    if (f < 0) return 0;
    s += f === ti ? 3 : 1;
    ti = f + 1;
  }
  return s;
}

export function Palette() {
  const open = useStore((s) => s.palette);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    if (!open) return [];
    const st = useStore.getState();
    const sessions: Item[] = orderedSessions({ ...st, filter: '', statusFilter: 'all' }).map((s) => ({
      key: 's:' + s.id,
      label: s.name,
      detail: subtitle(s),
      section: 'Sessions',
      status: s.status,
      run: () => showSession(s.id),
    }));
    const wss: Item[] = st.layout.workspaces.map((w) => ({
      key: 'w:' + w.id,
      label: `Workspace: ${w.name}`,
      section: 'Workspaces',
      run: () => switchWorkspace(w.id),
    }));
    const cmds: Item[] = getCommands()
      .filter((c) => (!c.enabled || c.enabled()) && !/^session\.jump/.test(c.id) && c.id !== 'palette')
      .map((c) => ({ key: 'c:' + c.id, label: c.title, detail: c.category, hint: shortcutFor(c.id), section: 'Commands', run: c.run }));
    const ql = q.trim().toLowerCase();
    const all = ql.startsWith('>') ? cmds : [...sessions, ...cmds, ...wss];
    const qq = ql.replace(/^>/, '').trim();
    return all
      .map((it) => ({ it, s: Math.max(score(qq, it.label), score(qq, it.detail || '') * 0.5) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => (qq ? b.s - a.s : 0))
      .map((x) => x.it)
      .slice(0, 60);
  }, [open, q]);

  useEffect(() => {
    listRef.current?.querySelector('.pal-item.sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  if (!open) return null;
  const close = () => useStore.setState({ palette: false });
  const run = (it: Item) => {
    close();
    setTimeout(it.run, 0);
  };
  let lastSection = '';
  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette">
        <input
          autoFocus
          value={q}
          placeholder="Jump to a session or run a command…  (type > for commands only)"
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(items.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter' && items[sel]) run(items[sel]);
            e.stopPropagation();
          }}
        />
        <div className="pal-list" ref={listRef}>
          {items.map((it, i) => {
            const head = !q.trim() && it.section !== lastSection ? <div className="pal-section">{it.section}</div> : null;
            lastSection = it.section;
            return (
              <div key={it.key}>
                {head}
                <div className={`pal-item ${i === sel ? 'sel' : ''}`} onMouseMove={() => setSel(i)} onClick={() => run(it)}>
                  {it.status && <StatusIcon status={it.status} size={11} />}
                  <span className="pal-label">{it.label}</span>
                  {it.detail && <span className="pal-detail">{it.detail}</span>}
                  <span className="spacer" />
                  {it.hint && <kbd>{it.hint}</kbd>}
                </div>
              </div>
            );
          })}
          {items.length === 0 && <div className="pal-empty">No matches</div>}
        </div>
      </div>
    </div>
  );
}
