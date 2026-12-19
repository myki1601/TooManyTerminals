import { useEffect, useMemo, useRef, useState } from 'react';
import type { SessionGroup, SessionInfo } from '../../shared/types';
import {
  useStore,
  focusedSessionId,
  forkSession,
  orderedSessions,
  projectOf,
  showSession,
  placeSession,
  renameSession,
  updateSession,
  restartSession,
  killSession,
  removeSession,
  sessionOp,
  openMenu,
  setPrefs,
  toast,
  STATUS_RANK,
  DEFAULT_GROUP,
  createGroup,
  renameGroup,
  deleteGroup,
  moveGroup,
  setSessionGroup,
  toggleGroupCollapsed,
  groupIdOf,
  type MenuItem,
  type StatusFilter,
  type GroupMode,
  type SortMode,
} from '../store';
import { StatusIcon, STATUS_LABEL, rel, subtitle, useNow, duration } from './Common';
import { IconPlus, IconGear, IconBranch, IconPin, IconKeyboard, IconTerminal, IconImport, IconFolder, IconChevron } from './icons';
import { findLeafBySession } from '../../shared/layout';
import { ContextBar } from './Usage';

export function sessionMenuItems(s: SessionInfo): MenuItem[] {
  const running = s.status !== 'exited' && s.status !== 'dead';
  const items: MenuItem[] = [
    { label: 'Show', onClick: () => showSession(s.id) },
    { label: 'Open in split right', onClick: () => placeSession(s.id, 'right') },
    { label: 'Open in split down', onClick: () => placeSession(s.id, 'down') },
    { separator: true },
    { label: 'Rename', hint: 'Ctrl+Shift+R', onClick: () => useStore.setState({ renaming: s.id }) },
    { label: s.pinned ? 'Unpin' : 'Pin to top', onClick: () => updateSession(s.id, { pinned: !s.pinned }) },
    { colors: { current: s.color, onPick: (c) => updateSession(s.id, { color: c }) } },
    { separator: true },
  ];
  const groups = useStore.getState().groups;
  const cur = groupIdOf(s, groups);
  if (groups.length) {
    for (const g of [{ id: DEFAULT_GROUP, name: 'Default' }, ...groups])
      if (g.id !== cur) items.push({ label: `Move to “${g.name}”`, onClick: () => setSessionGroup(s.id, g.id) });
  }
  items.push({ label: 'Move to new group…', onClick: () => useStore.setState({ renamingGroup: createGroup('New group', s.id) }) }, { separator: true });
  if (running) {
    items.push({ label: s.kind === 'claude' ? 'Restart (resume conversation)' : 'Restart shell', onClick: () => restartSession(s.id) });
    items.push({ label: 'Stop process', onClick: () => killSession(s.id) });
  } else {
    items.push({ label: s.kind === 'claude' && s.hasConversation ? 'Resume conversation' : 'Start again', onClick: () => restartSession(s.id) });
  }
  if (s.kind === 'claude') {
    items.push({ label: 'Fork conversation', hint: 'Ctrl+Shift+K', disabled: !s.hasConversation, onClick: () => forkSession(s.id) });
    items.push({ label: 'Restart with fresh conversation', onClick: () => restartSession(s.id, true) });
  }
  items.push(
    { separator: true },
    { label: 'Open folder in Explorer', onClick: () => sessionOp('openPath', { path: s.cwd, app: 'explorer' }) },
    { label: 'Open folder in VS Code', onClick: () => sessionOp('openPath', { path: s.cwd, app: 'vscode' }) },
    { label: 'Copy folder path', onClick: () => copy(s.cwd, 'Path copied') }
  );
  if (s.claudeSessionId)
    items.push({ label: 'Copy resume command', onClick: () => copy(`claude --resume ${s.claudeSessionId}`, 'Resume command copied') });
  items.push({ separator: true }, { label: 'Remove from TooManyTerminals', danger: true, onClick: () => removeSession(s.id) });
  return items;
}

function copy(t: string, msg: string) {
  navigator.clipboard.writeText(t).then(() => toast(msg));
}

function Chip({ filter, label, count, cls }: { filter: StatusFilter; label: string; count: number; cls: string }) {
  const cur = useStore((s) => s.statusFilter);
  return (
    <button
      className={`chip ${cls} ${cur === filter ? 'on' : ''} ${count ? '' : 'zero'}`}
      onClick={() => useStore.setState({ statusFilter: cur === filter ? 'all' : filter })}
      data-tip={`Show only: ${label}`}
    >
      <span className="chip-n">{count}</span> {label}
    </button>
  );
}

export function Sidebar() {
  const sessions = useStore((s) => s.sessions);
  const filter = useStore((s) => s.filter);
  const statusFilter = useStore((s) => s.statusFilter);
  const prefs = useStore((s) => s.prefs);
  const layout = useStore((s) => s.layout);
  const connected = useStore((s) => s.connected);
  const daemon = useStore((s) => s.daemon);
  const now = useNow(15000);
  const searchRef = useRef<HTMLInputElement>(null);

  const list = useMemo(() => orderedSessions(useStore.getState()), [sessions, filter, statusFilter, prefs.sort, prefs.group]);
  const all = useMemo(() => orderedSessions({ ...useStore.getState(), filter: '', statusFilter: 'all' }), [sessions, prefs.sort, prefs.group]);
  const counts = useMemo(() => {
    const c = { attention: 0, 'needs-input': 0, working: 0, done: 0 } as Record<string, number>;
    for (const s of Object.values(sessions)) if (s.status in c) c[s.status]++;
    return c;
  }, [sessions]);

  const groups = useStore((s) => s.groups);
  const focusedSid = focusedSessionId();
  const filtering = !!filter.trim() || statusFilter !== 'all';

  let lastGroup = '';
  const groupOf = (s: SessionInfo) => (prefs.group === 'project' ? projectOf(s) : prefs.group === 'status' ? STATUS_LABEL[s.status] : '');
  const card = (s: SessionInfo) => (
    <SessionCard key={s.id} s={s} index={all.findIndex((x) => x.id === s.id)} now={now} focused={focusedSid === s.id} />
  );

  const viewMenu = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const sortItem = (m: SortMode, label: string): MenuItem => ({ label: `${prefs.sort === m ? '● ' : '   '}Sort: ${label}`, onClick: () => setPrefs({ sort: m }) });
    const groupItem = (g: GroupMode, label: string): MenuItem => ({ label: `${prefs.group === g ? '● ' : '   '}Group: ${label}`, onClick: () => setPrefs({ group: g }) });
    openMenu(r.left, r.bottom + 4, [
      sortItem('created', 'creation order'),
      sortItem('status', 'needs attention first'),
      sortItem('recent', 'recent activity'),
      sortItem('name', 'name'),
      { separator: true },
      groupItem('folders', 'my groups'),
      groupItem('project', 'by project folder'),
      groupItem('status', 'by status'),
    ]);
  };

  const openNew = () => useStore.setState({ dialog: { type: 'new' } });

  return (
    <aside className="sidebar">
      <div className="sb-header">
        <span className="section-label">Sessions</span>
        <span className="sb-count">{Object.keys(sessions).length}</span>
        <span className="spacer" />
        <button
          className="btn ghost small icon-only"
          onClick={() => useStore.setState({ dialog: { type: 'import' } })}
          data-tip="Import past Claude sessions (Ctrl+Shift+H)"
        >
          <IconImport size={14} />
        </button>
        <button
          className="btn ghost small icon-only"
          onClick={() => useStore.setState({ renamingGroup: createGroup() })}
          data-tip="New group: file sessions into your own folders"
        >
          <IconFolder size={14} />
        </button>
        <button className="btn ghost small icon-only" onClick={openNew} data-tip="New session (Ctrl+Shift+T)">
          <IconPlus size={15} />
        </button>
      </div>
      <div className="sb-summary">
        <Chip filter="attention" label="attention" count={counts.attention} cls="c-attention" />
        <Chip filter="needs-input" label="need you" count={counts['needs-input']} cls="c-input" />
        <Chip filter="working" label="working" count={counts.working} cls="c-working" />
        <Chip filter="done" label="done" count={counts.done} cls="c-done" />
      </div>
      <div className="sb-search">
        <input
          ref={searchRef}
          value={filter}
          placeholder="Filter sessions…"
          onChange={(e) => useStore.setState({ filter: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') useStore.setState({ filter: '' });
            if (e.key === 'Enter' && list[0]) showSession(list[0].id);
          }}
        />
        <button className="btn ghost small" onClick={viewMenu} data-tip="Sort & group">
          Sort
        </button>
      </div>
      <div className="sb-list">
        {list.length === 0 && !(prefs.group === 'folders' && groups.length && !filtering) && (
          <div className="sb-empty">
            {Object.keys(sessions).length === 0 ? (
              <>
                <p>No sessions yet.</p>
                <button className="btn primary" onClick={openNew}>
                  <IconPlus size={14} /> New session
                </button>
                <button className="btn" onClick={() => useStore.setState({ dialog: { type: 'import' } })}>
                  <IconImport size={14} /> Import past sessions
                </button>
              </>
            ) : (
              <p>No sessions match.</p>
            )}
          </div>
        )}
        {prefs.group === 'folders' && groups.length > 0
          ? [{ id: DEFAULT_GROUP, name: 'Default' } as SessionGroup, ...groups].map((g, i) => {
              const members = list.filter((s) => groupIdOf(s, groups) === g.id);
              if (filtering && !members.length) return null;
              return (
                <GroupSection key={g.id} g={g} index={i - 1} count={groups.length} members={members} open={filtering || !prefs.collapsed.includes(g.id)}>
                  {members.map(card)}
                </GroupSection>
              );
            })
          : list.map((s) => {
              const g = groupOf(s);
              const header = g && g !== lastGroup ? <div className="sb-group">{g}</div> : null;
              lastGroup = g;
              return (
                <div key={s.id}>
                  {header}
                  {card(s)}
                </div>
              );
            })}
      </div>
      <div className="sb-footer">
        <span className={`dot ${connected ? 'ok' : 'bad'}`} />
        <span className="muted">
          {connected ? `daemon up ${daemon ? rel(daemon.startedAt, now) : ''}` : 'disconnected'}
        </span>
        <span className="spacer" />
        <span className="muted small">{layout.workspaces.length > 1 ? `${layout.workspaces.length} workspaces` : ''}</span>
        <button className="btn ghost icon-only" data-tip="Keyboard shortcuts (F1)" onClick={() => useStore.setState({ dialog: { type: 'help' } })}>
          <IconKeyboard />
        </button>
        <button className="btn ghost icon-only" data-tip="Settings (Ctrl+,)" onClick={() => useStore.setState({ dialog: { type: 'settings' } })}>
          <IconGear />
        </button>
      </div>
    </aside>
  );
}

/** A collapsible group in the sidebar; sessions can be dragged onto it. index is -1 for Default. */
function GroupSection({ g, index, count, members, open, children }: {
  g: SessionGroup;
  index: number;
  count: number;
  members: SessionInfo[];
  open: boolean;
  children: React.ReactNode;
}) {
  const isDefault = g.id === DEFAULT_GROUP;
  const renaming = useStore((st) => st.renamingGroup === g.id);
  const [draft, setDraft] = useState(g.name);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) {
      setDraft(g.name);
      setTimeout(() => inputRef.current?.select(), 0);
    }
  }, [renaming]);
  const commit = () => {
    renameGroup(g.id, draft);
    useStore.setState({ renamingGroup: null });
  };
  const needs = members.filter((s) => s.status === 'needs-input').length;
  const working = members.filter((s) => s.status === 'working').length;
  const isSessionDrag = (e: React.DragEvent) => e.dataTransfer.types.includes('application/x-tmt-session');

  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    const items: MenuItem[] = [{ label: open ? 'Collapse' : 'Expand', onClick: () => toggleGroupCollapsed(g.id) }];
    if (!isDefault)
      items.push(
        { label: 'Rename', onClick: () => useStore.setState({ renamingGroup: g.id }) },
        { label: 'Move up', disabled: index <= 0, onClick: () => moveGroup(g.id, -1) },
        { label: 'Move down', disabled: index >= count - 1, onClick: () => moveGroup(g.id, 1) }
      );
    items.push({ label: 'New group', onClick: () => useStore.setState({ renamingGroup: createGroup() }) });
    if (!isDefault)
      items.push({ separator: true }, { label: 'Delete group', hint: 'sessions go to Default', danger: true, onClick: () => deleteGroup(g.id) });
    openMenu(e.clientX, e.clientY, items);
  };

  return (
    <div
      className={`sbg ${over ? 'drop-over' : ''}`}
      onDragOver={(e) => {
        if (!isSessionDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData('application/x-tmt-session');
        if (!id) return;
        e.preventDefault();
        setSessionGroup(id, g.id);
        useStore.setState({ dragging: null });
      }}
    >
      <div
        className="sbg-head"
        onClick={() => !renaming && toggleGroupCollapsed(g.id)}
        onDoubleClick={() => !isDefault && useStore.setState({ renamingGroup: g.id })}
        onContextMenu={menu}
        data-tip={isDefault ? 'New sessions land here. Drag sessions onto a group to file them.' : 'Click to collapse · double-click to rename · right-click for more'}
      >
        <IconChevron size={11} className={`sbg-chev ${open ? '' : 'closed'}`} />
        {renaming ? (
          <input
            ref={inputRef}
            className="rename-input sbg-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') useStore.setState({ renamingGroup: null });
              e.stopPropagation();
            }}
          />
        ) : (
          <span className="sbg-name">{g.name}</span>
        )}
        <span className="sbg-count">{members.length}</span>
        <span className="spacer" />
        {!open && needs > 0 && <span className="sbg-flag c-input" data-tip={`${needs} need you`}>{needs}</span>}
        {!open && working > 0 && <span className="sbg-flag c-working" data-tip={`${working} working`}>{working}</span>}
      </div>
      {open && (members.length ? children : <div className="sbg-empty">{isDefault ? 'New sessions land here.' : 'Drag sessions here.'}</div>)}
    </div>
  );
}

function SessionCard({ s, index, now, focused }: { s: SessionInfo; index: number; now: number; focused: boolean }) {
  const renaming = useStore((st) => st.renaming === s.id);
  const layout = useStore((st) => st.layout);
  const [draft, setDraft] = useState(s.name);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) {
      setDraft(s.name);
      setTimeout(() => inputRef.current?.select(), 0);
    }
  }, [renaming]);

  const where = layout.workspaces.filter((w) => findLeafBySession(w.root, s.id));
  const inActive = where.some((w) => w.id === layout.activeId);
  const otherWs = where.find((w) => w.id !== layout.activeId);

  const commit = () => {
    if (draft.trim() && draft !== s.name) renameSession(s.id, draft);
    useStore.setState({ renaming: null });
  };

  const tooltip = [
    s.name,
    s.cwd,
    s.gitBranch ? `branch: ${s.gitBranch}` : '',
    `${STATUS_LABEL[s.status]} for ${rel(s.statusSince, now)}`,
    s.kind === 'claude' ? `${s.turns} prompts · ${s.toolCount} tool calls · ${duration(s.workingMs + (s.status === 'working' ? now - s.statusSince : 0))} working` : '',
    s.lastPrompt ? `Last prompt: ${s.lastPrompt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div
      className={`card st-${s.status} ${focused ? 'focused' : ''} ${inActive ? 'visible' : ''}`}
      style={s.color ? ({ '--tag': s.color } as React.CSSProperties) : undefined}
      draggable={!renaming}
      data-tip={tooltip}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-tmt-session', s.id);
        e.dataTransfer.setData('text/plain', s.name);
        e.dataTransfer.effectAllowed = 'move';
        useStore.setState({ dragging: { sessionId: s.id } });
      }}
      onDragEnd={() => useStore.setState({ dragging: null })}
      onClick={(e) => {
        if (renaming) return;
        if (e.altKey) placeSession(s.id, 'right');
        else if (e.shiftKey) placeSession(s.id, 'down');
        else showSession(s.id);
      }}
      onDoubleClick={() => useStore.setState({ renaming: s.id })}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, sessionMenuItems(s));
      }}
    >
      {s.color && <span className="card-tag" />}
      <div className="card-icon">{s.kind === 'shell' && s.status === 'idle' ? <IconTerminal size={14} /> : <StatusIcon status={s.status} />}</div>
      <div className="card-main">
        <div className="card-top">
          {renaming ? (
            <input
              ref={inputRef}
              className="rename-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                if (e.key === 'Escape') useStore.setState({ renaming: null });
                e.stopPropagation();
              }}
            />
          ) : (
            <span className="card-name">{s.name}</span>
          )}
          {s.pinned && <IconPin size={11} className="pin" />}
          <span className="spacer" />
          <span className={`card-status st-${s.status}`}>{STATUS_LABEL[s.status]}</span>
          <span className="card-time">{rel(s.statusSince, now)}</span>
        </div>
        <div className="card-sub">{subtitle(s)}</div>
        <div className="card-meta">
          <span className="meta-proj">{projectOf(s)}</span>
          {s.gitBranch && (
            <span className="meta-branch">
              <IconBranch size={11} /> {s.gitBranch}
            </span>
          )}
          <span className="spacer" />
          {otherWs && !inActive && <span className="ws-badge">{otherWs.name}</span>}
          {index >= 0 && index < 9 && <kbd className="card-kbd">Alt+{index + 1}</kbd>}
        </div>
      </div>
      {s.kind === 'claude' && <ContextBar s={s} />}
    </div>
  );
}
