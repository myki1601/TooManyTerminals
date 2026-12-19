import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DropZone, LayoutNode, LeafNode, SessionInfo, SplitNode, Workspace } from '../../shared/types';
import { findLeaf, findLeafBySession, leaves } from '../../shared/layout';
import {
  useStore,
  activeWs,
  addWorkspace,
  closePane,
  closeWorkspace,
  createSession,
  defaultCwd,
  dropOnPane,
  equalizePanes,
  focusPane,
  forkSession,
  moveWorkspace,
  openMenu,
  projectOf,
  removeSession,
  renameWorkspace,
  restartSession,
  sendToWorkspace,
  setPrefs,
  setSplitSizes,
  splitPane,
  switchWorkspace,
  toggleZoom,
  toast,
  STATUS_RANK,
  focusedSessionId,
  notesFor,
  isNotepadOpen,
  notepadSession,
  toggleNotepad,
} from '../store';
import * as terms from '../terminals';
import { StatusIcon, subtitle } from './Common';
import { sessionMenuItems } from './Sidebar';
import {
  IconClose,
  IconCommand,
  IconEqual,
  IconPlus,
  IconSidebar,
  IconSplitDown,
  IconSplitRight,
  IconUnzoom,
  IconZoom,
  IconBranch,
  IconSparkle,
  IconTerminal,
  IconSearch,
  IconFork,
  IconNote,
  IconFolder,
  Logo,
} from './icons';

// ------------------------------------------------------------ top bar

export function TopBar() {
  const layout = useStore((s) => s.layout);
  const sessions = useStore((s) => s.sessions);
  const sidebarVisible = useStore((s) => s.prefs.sidebarVisible);
  const ws = activeWs();
  const zoomed = !!ws.zoomedPaneId;
  const notesOpen = useStore((s) => isNotepadOpen(s));
  const canNotes = useStore((s) => !!notepadSession(s));
  const noteCount = useStore((s) => {
    const id = focusedSessionId(s);
    if (!id || s.sessions[id].kind !== 'claude') return 0;
    const { own, unassigned } = notesFor(s.notes, id);
    return [...own, ...unassigned].filter((n) => !n.sentAt).length;
  });
  const focusedPane = findLeaf(ws.root, ws.focusedPaneId);
  const fs = focusedPane?.sessionId ? sessions[focusedPane.sessionId] : undefined;
  const canFork = !!fs && fs.kind === 'claude' && fs.hasConversation;
  return (
    <div className="topbar">
      <div className="tb-brand" data-tip="TooManyTerminals">
        <Logo /> TMT
      </div>
      <div className="ws-tabs">
        {layout.workspaces.map((w, i) => (
          <WsTab key={w.id} ws={w} index={i} active={w.id === layout.activeId} sessions={sessions} canClose={layout.workspaces.length > 1} />
        ))}
        <button className="btn ghost icon-only ws-add" data-tip="New workspace (Ctrl+Shift+N)" onClick={() => addWorkspace()}>
          <IconPlus size={14} />
        </button>
      </div>
      <div className="topbar-actions">
        <button className="btn ghost icon-only" data-tip="Split right (Ctrl+Shift+D)" onClick={() => splitPane('right')}>
          <IconSplitRight />
        </button>
        <button className="btn ghost icon-only" data-tip="Split down (Ctrl+Shift+E)" onClick={() => splitPane('bottom')}>
          <IconSplitDown />
        </button>
        <button className="btn ghost icon-only" data-tip="Equalize panes" onClick={equalizePanes}>
          <IconEqual />
        </button>
        <button className={`btn ghost icon-only ${zoomed ? 'on' : ''}`} data-tip="Zoom pane (Ctrl+Shift+Z)" onClick={() => toggleZoom()}>
          {zoomed ? <IconUnzoom /> : <IconZoom />}
        </button>
        <span className="tb-sep" />
        <button
          className="btn ghost icon-only"
          data-tip="Fork conversation (Ctrl+Shift+K): branch the focused Claude session into a new one — the original is untouched"
          disabled={!canFork}
          onClick={() => forkSession()}
        >
          <IconFork />
        </button>
        <button
          className={`btn ghost icon-only ${notesOpen ? 'on' : ''}`}
          data-tip={canNotes ? "Notepad (Ctrl+Shift+J): this session's own ideas, ready to send to it" : 'Notepad: focus a Claude session to open its notes'}
          disabled={!canNotes}
          onClick={() => toggleNotepad()}
        >
          <IconNote />
          {noteCount > 0 && <span className="tb-badge">{noteCount}</span>}
        </button>
        <span className="tb-sep" />
        <button className="btn ghost icon-only" data-tip="Command palette (Ctrl+Shift+P)" onClick={() => useStore.setState({ palette: true })}>
          <IconCommand />
        </button>
        <button
          className={`btn ghost icon-only ${sidebarVisible ? 'on' : ''}`}
          data-tip="Toggle sidebar (Ctrl+Shift+B)"
          onClick={() => setPrefs({ sidebarVisible: !sidebarVisible })}
        >
          <IconSidebar />
        </button>
      </div>
    </div>
  );
}

function WsTab({
  ws,
  index,
  active,
  sessions,
  canClose,
}: {
  ws: Workspace;
  index: number;
  active: boolean;
  sessions: Record<string, SessionInfo>;
  canClose: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(ws.name);
  const [over, setOver] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = leaves(ws.root)
    .map((l) => (l.sessionId ? sessions[l.sessionId] : undefined))
    .filter(Boolean) as SessionInfo[];
  const needs = shown.filter((s) => s.status === 'needs-input').length;
  const done = shown.filter((s) => s.status === 'done').length;
  const working = shown.filter((s) => s.status === 'working').length;

  const commit = () => {
    renameWorkspace(ws.id, draft);
    setEditing(false);
  };
  return (
    <div
      className={`ws-tab ${active ? 'active' : ''} ${over ? 'drop-over' : ''}`}
      onClick={() => switchWorkspace(ws.id)}
      onDoubleClick={() => {
        setDraft(ws.name);
        setEditing(true);
      }}
      onAuxClick={(e) => e.button === 1 && canClose && closeWorkspace(ws.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [
          { label: 'Rename', onClick: () => (setDraft(ws.name), setEditing(true)) },
          { label: 'Move left', disabled: index === 0, onClick: () => moveWorkspace(ws.id, -1) },
          { label: 'Move right', onClick: () => moveWorkspace(ws.id, 1) },
          { separator: true },
          { label: 'Close workspace (sessions keep running)', disabled: !canClose, danger: true, onClick: () => closeWorkspace(ws.id) },
        ]);
      }}
      onDragOver={(e) => {
        if (!useStore.getState().dragging) return;
        e.preventDefault();
        setOver(true);
        if (!active && !hoverTimer.current) hoverTimer.current = setTimeout(() => switchWorkspace(ws.id), 700);
      }}
      onDragLeave={() => {
        setOver(false);
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
        const d = useStore.getState().dragging;
        if (d) sendToWorkspace(d.sessionId, ws.id, active ? undefined : d.fromPaneId);
        useStore.setState({ dragging: null });
      }}
      data-tip={`${ws.name}${index < 9 ? '' : ''} — drag a session here to move it`}
    >
      {editing ? (
        <input
          autoFocus
          className="rename-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
        />
      ) : (
        <span className="ws-name">{ws.name}</span>
      )}
      {needs > 0 && <span className="ws-dot input" data-tip={`${needs} need you`} />}
      {!needs && done > 0 && <span className="ws-dot done" data-tip={`${done} done`} />}
      {!needs && !done && working > 0 && <span className="ws-dot working" data-tip={`${working} working`} />}
      {canClose && active && (
        <button
          className="ws-close"
          onClick={(e) => {
            e.stopPropagation();
            closeWorkspace(ws.id);
          }}
          data-tip="Close workspace (sessions keep running)"
        >
          <IconClose size={11} />
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ layout tree

export function WorkspaceView() {
  const ws = useStore((s) => activeWs(s));
  const zoomLeaf = ws.zoomedPaneId ? findLeaf(ws.root, ws.zoomedPaneId) : null;
  return <div className="workspace">{zoomLeaf ? <PaneView leaf={zoomLeaf} /> : <NodeView node={ws.root} />}</div>;
}

function NodeView({ node }: { node: LayoutNode }) {
  return node.type === 'leaf' ? <PaneView leaf={node} /> : <SplitView node={node} />;
}

function SplitView({ node }: { node: SplitNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className={`split split-${node.dir}`}>
      {node.children.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && <Splitter node={node} index={i - 1} containerRef={ref} />}
          <div className="split-child" style={{ flexGrow: node.sizes[i], flexBasis: 0 }}>
            <NodeView node={c} />
          </div>
        </Fragment>
      ))}
    </div>
  );
}

function Splitter({ node, index, containerRef }: { node: SplitNode; index: number; containerRef: React.RefObject<HTMLDivElement | null> }) {
  const horizontal = node.dir === 'row';
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const box = containerRef.current!.getBoundingClientRect();
    const total = (horizontal ? box.width : box.height) - (node.children.length - 1) * 5;
    const start = horizontal ? e.clientX : e.clientY;
    const startSizes = [...node.sizes];
    let latest = startSizes;
    document.body.classList.add(horizontal ? 'resizing-x' : 'resizing-y');
    const move = (ev: PointerEvent) => {
      const delta = ((horizontal ? ev.clientX : ev.clientY) - start) / total;
      const pair = startSizes[index] + startSizes[index + 1];
      const min = Math.min(0.06, pair / 2);
      const a = Math.max(min, Math.min(pair - min, startSizes[index] + delta));
      latest = [...startSizes];
      latest[index] = a;
      latest[index + 1] = pair - a;
      setSplitSizes(node.id, latest, false);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing-x', 'resizing-y');
      setSplitSizes(node.id, latest, true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <div
      className={`splitter ${horizontal ? 'splitter-x' : 'splitter-y'}`}
      onPointerDown={onPointerDown}
      onDoubleClick={() => setSplitSizes(node.id, node.sizes.map(() => 1 / node.sizes.length), true)}
      data-tip="Drag to resize · double-click to equalize"
    />
  );
}

// ------------------------------------------------------------ panes

function PaneView({ leaf }: { leaf: LeafNode }) {
  const session = useStore((s) => (leaf.sessionId ? s.sessions[leaf.sessionId] : undefined));
  const focused = useStore((s) => activeWs(s).focusedPaneId === leaf.id);
  const zoomed = useStore((s) => activeWs(s).zoomedPaneId === leaf.id);
  const multi = useStore((s) => leaves(activeWs(s).root).length > 1);
  const dragging = useStore((s) => s.dragging);
  const searchOpen = useStore((s) => s.searchPane === leaf.id);
  const blocked = useStore((s) => !!s.dialog || s.palette);

  useEffect(() => {
    if (focused && session && !blocked && !searchOpen) terms.focus(session.id);
  }, [focused, session?.id, blocked, searchOpen]);

  const cls = ['pane', focused && multi ? 'focused' : '', session ? `st-${session.status}` : 'empty', zoomed ? 'zoomed' : ''].join(' ');
  return (
    <div className={cls} data-pane-id={leaf.id} onMouseDownCapture={() => focusPane(leaf.id)}>
      <PaneHeader leaf={leaf} session={session} zoomed={zoomed} multi={multi} />
      <div className="pane-body">
        {session ? <TerminalHost key={session.id} sessionId={session.id} /> : <EmptyPane leaf={leaf} multi={multi} />}
        {session && (session.status === 'dead' || session.status === 'exited') && <PaneBanner s={session} paneId={leaf.id} />}
        {session && searchOpen && <SearchBar sid={session.id} />}
      </div>
      {dragging && dragging.fromPaneId !== leaf.id && <DropOverlay paneId={leaf.id} occupied={!!session} />}
    </div>
  );
}

function PaneHeader({ leaf, session, zoomed, multi }: { leaf: LeafNode; session?: SessionInfo; zoomed: boolean; multi: boolean }) {
  return (
    <div
      className="pane-header"
      draggable={!!session}
      onDragStart={(e) => {
        if (!session) return;
        e.dataTransfer.setData('application/x-tmt-session', session.id);
        e.dataTransfer.setData('text/plain', session.name);
        e.dataTransfer.effectAllowed = 'move';
        useStore.setState({ dragging: { sessionId: session.id, fromPaneId: leaf.id } });
      }}
      onDragEnd={() => useStore.setState({ dragging: null })}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        toggleZoom(leaf.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const paneItems = [
          { label: 'Split right', hint: 'Ctrl+Shift+D', onClick: () => splitPane('right', leaf.id) },
          { label: 'Split down', hint: 'Ctrl+Shift+E', onClick: () => splitPane('bottom', leaf.id) },
          { label: zoomed ? 'Unzoom' : 'Zoom', hint: 'Ctrl+Shift+Z', onClick: () => toggleZoom(leaf.id) },
          { label: 'Find…', hint: 'Ctrl+Shift+F', disabled: !session, onClick: () => useStore.setState({ searchPane: leaf.id }) },
          { label: 'Close pane', hint: 'Ctrl+Shift+W', onClick: () => closePane(leaf.id) },
        ];
        openMenu(e.clientX, e.clientY, session ? [...paneItems, { separator: true }, ...sessionMenuItems(session)] : paneItems);
      }}
      data-tip={session ? 'Drag to move this session · double-click to zoom' : undefined}
    >
      {session ? (
        <>
          {session.color && <span className="ph-tag" style={{ background: session.color }} />}
          {session.kind === 'shell' && session.status === 'idle' ? <IconTerminal size={13} /> : <StatusIcon status={session.status} size={12} />}
          <span className="ph-name">{session.name}</span>
          <span className="ph-sub">{subtitle(session)}</span>
          <span className="spacer" />
          <span className="ph-meta">
            {projectOf(session)}
            {session.gitBranch && (
              <>
                {' '}
                <IconBranch size={11} /> {session.gitBranch}
              </>
            )}
          </span>
        </>
      ) : (
        <>
          <span className="ph-name muted">Empty pane</span>
          <span className="spacer" />
        </>
      )}
      <div className="ph-actions">
        {session?.kind === 'claude' && session.hasConversation && (
          <button className="btn ghost icon-only tiny" data-tip="Fork this conversation into a new session" onClick={() => forkSession(session.id)}>
            <IconFork size={13} />
          </button>
        )}
        <button className="btn ghost icon-only tiny" data-tip="Split right" onClick={() => splitPane('right', leaf.id)}>
          <IconSplitRight size={13} />
        </button>
        <button className="btn ghost icon-only tiny" data-tip="Split down" onClick={() => splitPane('bottom', leaf.id)}>
          <IconSplitDown size={13} />
        </button>
        {(multi || zoomed) && (
          <button className="btn ghost icon-only tiny" data-tip={zoomed ? 'Unzoom' : 'Zoom'} onClick={() => toggleZoom(leaf.id)}>
            {zoomed ? <IconUnzoom size={13} /> : <IconZoom size={13} />}
          </button>
        )}
        {(multi || session) && (
          <button className="btn ghost icon-only tiny" data-tip="Close pane (session keeps running in the sidebar)" onClick={() => closePane(leaf.id)}>
            <IconClose size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

function TerminalHost({ sessionId }: { sessionId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current!;
    terms.mount(sessionId, host);
    const ro = new ResizeObserver(() => terms.fitSoon(sessionId));
    ro.observe(host);
    return () => {
      ro.disconnect();
      terms.unmount(sessionId, host);
    };
  }, [sessionId]);
  return <div className="term-host" ref={ref} />;
}

function PaneBanner({ s, paneId }: { s: SessionInfo; paneId: string }) {
  const canResume = s.kind === 'claude' && s.hasConversation;
  return (
    <div className="pane-banner">
      <span>
        {s.status === 'dead'
          ? s.imported
            ? 'Past conversation — resuming…'
            : 'This session stopped when TooManyTerminals was closed or restarted.'
          : `Process exited${s.exitCode != null ? ` with code ${s.exitCode}` : ''}.`}
      </span>
      <span className="spacer" />
      <button className="btn primary small" onClick={() => restartSession(s.id)}>
        {canResume ? 'Resume conversation' : 'Start again'}
      </button>
      {canResume && (
        <button className="btn small" onClick={() => restartSession(s.id, true)}>
          New conversation
        </button>
      )}
      <button className="btn ghost small" onClick={() => closePane(paneId)}>
        Close pane
      </button>
      <button className="btn ghost small danger" onClick={() => removeSession(s.id)}>
        Remove
      </button>
    </div>
  );
}

function SearchBar({ sid }: { sid: string }) {
  const [q, setQ] = useState('');
  const [miss, setMiss] = useState(false);
  const close = () => {
    terms.clearSearch(sid);
    useStore.setState({ searchPane: null });
    setTimeout(() => terms.focus(sid), 0);
  };
  const go = (dir: 'next' | 'prev') => setMiss(!terms.find(sid, q, dir));
  return (
    <div className="search-bar" onMouseDown={(e) => e.stopPropagation()}>
      <IconSearch size={13} />
      <input
        autoFocus
        value={q}
        placeholder="Find in terminal"
        className={miss && q ? 'miss' : ''}
        onChange={(e) => {
          setQ(e.target.value);
          setMiss(!terms.find(sid, e.target.value, 'next'));
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') go(e.shiftKey ? 'prev' : 'next');
          if (e.key === 'Escape') close();
        }}
      />
      <button className="btn ghost tiny" onClick={() => go('prev')} data-tip="Previous (Shift+Enter)">
        ↑
      </button>
      <button className="btn ghost tiny" onClick={() => go('next')} data-tip="Next (Enter)">
        ↓
      </button>
      <button className="btn ghost icon-only tiny" onClick={close} data-tip="Close (Esc)">
        <IconClose size={12} />
      </button>
    </div>
  );
}

function EmptyPane({ leaf, multi }: { leaf: LeafNode; multi: boolean }) {
  const sessions = useStore((s) => s.sessions);
  const ws = useStore((s) => activeWs(s));
  const settings = useStore((s) => s.settings);
  const background = Object.values(sessions)
    .filter((s) => !findLeafBySession(ws.root, s.id))
    .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.lastActiveAt - a.lastActiveAt);
  const cwd = defaultCwd();
  const recent = settings.recentDirs.slice(0, 4);
  const quick = (kind: 'claude' | 'shell', dir = cwd) => useStore.setState({ dialog: { type: 'new', kind, cwd: dir, paneId: leaf.id, placement: 'focused' } });
  const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
  return (
    <div className="empty-pane">
      <div className="empty-inner">
        <div className="empty-title">
          Empty pane
        </div>
        <div className="empty-actions">
          <button className="btn primary" onClick={() => quick('claude')} data-tip={cwd}>
            <IconPlus size={14} /> New session
          </button>
        </div>
        {recent.length > 1 && (
          <div className="empty-recent">
            <span className="empty-label" style={{ margin: 0 }}>Recent</span>
            {recent.map((d) => (
              <button key={d} className="btn ghost small" data-tip={d} onClick={() => quick('claude', d)}>
                {base(d)}
              </button>
            ))}
          </div>
        )}
        {background.length > 0 && (
          <>
            <div className="empty-label">Show a session here</div>
            <div className="empty-list">
              {background.slice(0, 8).map((s) => (
                <button key={s.id} className={`mini-card st-${s.status}`} onClick={() => dropOnPane(leaf.id, 'center', { sessionId: s.id })}>
                  <StatusIcon status={s.status} size={11} />
                  <span className="mini-name">{s.name}</span>
                  <span className="mini-sub">{subtitle(s)}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {multi && (
          <button className="btn ghost small" onClick={() => closePane(leaf.id)}>
            Close this pane
          </button>
        )}
      </div>
    </div>
  );
}

function DropOverlay({ paneId, occupied }: { paneId: string; occupied: boolean }) {
  const [zone, setZone] = useState<DropZone | null>(null);
  const label: Record<DropZone, string> = {
    left: 'Split left',
    right: 'Split right',
    top: 'Split up',
    bottom: 'Split down',
    center: occupied ? 'Replace (swap)' : 'Show here',
  };
  return (
    <div
      className="drop-overlay"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const r = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        const d: Record<Exclude<DropZone, 'center'>, number> = { left: x, right: 1 - x, top: y, bottom: 1 - y };
        let z: DropZone = 'center';
        let min = occupied ? 0.3 : 0.18;
        for (const k of Object.keys(d) as (keyof typeof d)[])
          if (d[k] < min) {
            min = d[k];
            z = k;
          }
        if (z !== zone) setZone(z);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setZone(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const item = useStore.getState().dragging;
        useStore.setState({ dragging: null });
        if (item && zone) dropOnPane(paneId, zone, item);
        setZone(null);
      }}
    >
      {zone && (
        <div className={`drop-preview z-${zone}`}>
          <span>{label[zone]}</span>
        </div>
      )}
    </div>
  );
}
