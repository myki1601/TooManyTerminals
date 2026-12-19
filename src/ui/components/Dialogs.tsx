import { useEffect, useMemo, useState } from 'react';
import type { PastSession, SessionInfo, SessionKind, Settings } from '../../shared/types';
import { useStore, defaultCwd, placeSession, showSession, updateSettings, toast, type Dialog } from '../store';
import { rel, useNow } from './Common';
import { api } from '../api';
import { bridge } from '../bridge';
import { KEYMAP } from '../commands';
import { IconClose, IconFolder, IconTerminal, IconSparkle } from './icons';

function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon-only" onClick={onClose}>
            <IconClose />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  const close = () => useStore.setState({ dialog: null });
  if (!dialog) return null;
  switch (dialog.type) {
    case 'new':
      return <NewSessionDialog d={dialog} onClose={close} />;
    case 'settings':
      return <SettingsDialog onClose={close} />;
    case 'help':
      return <HelpDialog onClose={close} />;
    case 'import':
      return <ImportDialog onClose={close} />;
    case 'confirm':
      return (
        <Modal title={dialog.title} onClose={close}>
          <div className="modal-body">
            <p>{dialog.body}</p>
          </div>
          <div className="modal-foot">
            <button className="btn ghost" onClick={close}>
              Cancel
            </button>
            <button
              autoFocus
              className={`btn ${dialog.danger ? 'danger-solid' : 'primary'}`}
              onClick={() => {
                close();
                dialog.onConfirm();
              }}
            >
              {dialog.confirmLabel}
            </button>
          </div>
        </Modal>
      );
  }
}

// ------------------------------------------------------------ new session

const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || '';

function NewSessionDialog({ d, onClose }: { d: Extract<Dialog, { type: 'new' }>; onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const [kind, setKind] = useState<SessionKind>(d.kind ?? 'claude');
  const [cwd, setCwd] = useState(d.cwd ?? defaultCwd());
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirInfo, setDirInfo] = useState<{ exists: boolean; entries: string[] }>({ exists: true, entries: [] });
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [hi, setHi] = useState(-1);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .req('listDir', { path: cwd })
        .then((r) => setDirInfo({ exists: r.exists, entries: r.entries }))
        .catch(() => {});
    }, 120);
    return () => clearTimeout(t);
  }, [cwd]);

  const suggestions = useMemo(() => {
    const q = cwd.toLowerCase();
    const recents = settings.recentDirs.filter((r) => r.toLowerCase().includes(q) && r.toLowerCase() !== q);
    const subs = dirInfo.entries.filter((e) => e.toLowerCase() !== q);
    return [...new Set([...subs, ...recents])].slice(0, 12);
  }, [cwd, dirInfo, settings.recentDirs]);

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      const info = await api.req<SessionInfo>('create', { kind, cwd, name: name.trim() || undefined });
      useStore.setState({ sessions: { ...useStore.getState().sessions, [info.id]: info } });
      if (d.paneId) placeSession(info.id, 'focused', d.paneId);
      else showSession(info.id);
      onClose();
    } catch (e: any) {
      setError(e.message || String(e));
      setBusy(false);
    }
  };

  const pick = async () => {
    const p = await bridge?.pickDirectory(cwd);
    if (p) setCwd(p);
  };

  return (
    <Modal title="New session" onClose={onClose}>
      <form
        className="modal-body form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={`${folderName(cwd) || 'session'} (default)`} />
        </label>

        <label className="field">
          <span>Folder</span>
          <div className="dir-input">
            <input
              value={cwd}
              spellCheck={false}
              className={dirInfo.exists ? '' : 'invalid'}
              onChange={(e) => {
                setCwd(e.target.value);
                setSuggestOpen(true);
                setHi(-1);
              }}
              onFocus={() => setSuggestOpen(true)}
              onBlur={() => setTimeout(() => setSuggestOpen(false), 150)}
              onKeyDown={(e) => {
                if (!suggestOpen || !suggestions.length) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHi((h) => Math.min(suggestions.length - 1, h + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHi((h) => Math.max(-1, h - 1));
                } else if (e.key === 'Tab' || (e.key === 'Enter' && hi >= 0)) {
                  e.preventDefault();
                  const s = suggestions[Math.max(0, hi)];
                  if (s) setCwd(s + (e.key === 'Tab' ? '\\' : ''));
                  setHi(-1);
                } else if (e.key === 'Escape' && suggestOpen) {
                  e.stopPropagation();
                  setSuggestOpen(false);
                }
              }}
              placeholder="C:\\path\\to\\project"
            />
            {bridge && (
              <button type="button" className="btn" onClick={pick} data-tip="Browse…">
                <IconFolder size={14} />
              </button>
            )}
            {suggestOpen && suggestions.length > 0 && (
              <div className="suggest">
                {suggestions.map((s, i) => (
                  <div
                    key={s}
                    className={`suggest-item ${i === hi ? 'hi' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setCwd(s);
                    }}
                  >
                    <IconFolder size={12} /> {s}
                    {settings.recentDirs.includes(s) && <span className="muted small"> recent</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
          {!dirInfo.exists && cwd && <small className="err">Folder not found</small>}
        </label>

        <div className="field">
          <span>Type</span>
          <div className="kind-toggle">
            <button type="button" className={kind === 'claude' ? 'on' : ''} onClick={() => setKind('claude')}>
              <IconSparkle size={13} /> Claude Code
            </button>
            <button type="button" className={kind === 'shell' ? 'on' : ''} onClick={() => setKind('shell')}>
              <IconTerminal size={13} /> Shell
            </button>
          </div>
        </div>

        {error && <div className="err-box">{error}</div>}
        <div className="modal-foot">
          <span className="muted small">Enter to create</span>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !cwd || !dirInfo.exists}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------ import past sessions

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<PastSession[] | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const now = useNow(60000);

  useEffect(() => {
    api
      .req<PastSession[]>('listPast')
      .then((r) => {
        setItems(r);
        setSel(new Set(r.filter((p) => p.cwdExists).map((p) => p.id)));
      })
      .catch((e) => setError(e.message || String(e)));
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter((p) => !needle || `${p.title} ${p.cwd} ${p.firstPrompt} ${p.lastPrompt}`.toLowerCase().includes(needle));
  }, [items, q]);

  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allShownSelected = shown.length > 0 && shown.every((p) => sel.has(p.id));

  const go = async (ids?: string[]) => {
    setBusy(true);
    try {
      const r = await api.req<{ imported: number }>('importPast', ids ? { ids } : {});
      toast(r.imported ? `Imported ${r.imported} past session${r.imported === 1 ? '' : 's'} — click one to resume it` : 'Nothing new to import');
      onClose();
    } catch (e: any) {
      setError(e.message || String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title="Import past Claude sessions" onClose={onClose} wide>
      <div className="modal-body form">
        <p className="muted small" style={{ margin: 0 }}>
          Conversations from Claude Code's history (~/.claude/projects). Imported sessions appear in the sidebar as stopped and resume
          where they left off when you open them.
        </p>
        {error && <div className="err-box">{error}</div>}
        {!items && !error && <div className="muted">Scanning your Claude history…</div>}
        {items && items.length === 0 && <div className="muted">No past sessions to import — everything is already in TooManyTerminals.</div>}
        {items && items.length > 0 && (
          <>
            <div className="imp-bar">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${items.length} conversations…`} autoFocus />
              <button
                type="button"
                className="btn ghost small"
                onClick={() =>
                  setSel((s) => {
                    const n = new Set(s);
                    for (const p of shown) allShownSelected ? n.delete(p.id) : n.add(p.id);
                    return n;
                  })
                }
              >
                {allShownSelected ? 'Select none' : 'Select all'}
              </button>
            </div>
            <div className="imp-list">
              {shown.map((p) => (
                <label key={p.id} className={`imp-row ${sel.has(p.id) ? 'on' : ''}`} data-tip={`${p.firstPrompt}\n\nLast: ${p.lastPrompt}`}>
                  <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />
                  <div className="imp-main">
                    <div className="imp-top">
                      <span className="imp-title">{p.title}</span>
                      <span className="spacer" />
                      <span className="muted small">
                        {p.prompts} prompt{p.prompts === 1 ? '' : 's'} · {rel(p.lastActiveAt, now)}
                      </span>
                    </div>
                    <div className="imp-sub muted small">
                      <IconFolder size={11} /> {p.cwd}
                      {!p.cwdExists && <span className="err"> (folder missing)</span>}
                      {p.gitBranch && <> · {p.gitBranch}</>}
                    </div>
                    {p.lastPrompt && p.lastPrompt !== p.title && <div className="imp-prompt small">“{p.lastPrompt}”</div>}
                  </div>
                </label>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="modal-foot">
        <span className="muted small">{items && items.length > 0 ? `${sel.size} selected` : ''}</span>
        <span className="spacer" />
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        {items && items.length > 0 && (
          <>
            <button className="btn" disabled={busy} onClick={() => go()}>
              Import all ({items.length})
            </button>
            <button className="btn primary" disabled={busy || sel.size === 0} onClick={() => go([...sel])}>
              {busy ? 'Importing…' : `Import ${sel.size} selected`}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ settings

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const daemon = useStore((s) => s.daemon);
  const [draft, setDraft] = useState<Settings>(settings);
  const [loginItem, setLoginItem] = useState<boolean | null>(null);
  useEffect(() => {
    bridge?.getLoginItem().then(setLoginItem);
  }, []);
  const S = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

  const save = () => {
    const patch: Partial<Settings> = {};
    for (const k of Object.keys(draft) as (keyof Settings)[]) if (JSON.stringify(draft[k]) !== JSON.stringify(settings[k])) (patch as any)[k] = draft[k];
    if (Object.keys(patch).length) updateSettings(patch);
    if (bridge && patch.closeToTray !== undefined) bridge.setCloseToTray(!!patch.closeToTray);
    toast(patch.noColor !== undefined ? 'Settings saved — restart a session to switch its colour' : 'Settings saved');
    onClose();
  };

  const Check = ({ k, label, hint }: { k: keyof Settings; label: string; hint?: string }) => (
    <label className="check">
      <input type="checkbox" checked={!!draft[k]} onChange={(e) => S({ [k]: e.target.checked } as any)} />
      <span>
        {label}
        {hint && <small className="muted"> — {hint}</small>}
      </span>
    </label>
  );

  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="modal-body form settings">
        <h3>General</h3>
        <label className="field">
          <span>Default folder for new terminals</span>
          <input value={draft.defaultCwd} onChange={(e) => S({ defaultCwd: e.target.value })} placeholder={daemon?.home} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Claude command</span>
            <input value={draft.claudeCommand} onChange={(e) => S({ claudeCommand: e.target.value })} />
          </label>
          <label className="field grow">
            <span>Arguments added to every Claude session</span>
            <input value={draft.claudeArgs} onChange={(e) => S({ claudeArgs: e.target.value })} placeholder="e.g. --model opus" />
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            <span>Shell</span>
            <input value={draft.shell} onChange={(e) => S({ shell: e.target.value })} placeholder="powershell.exe / pwsh.exe / cmd.exe" />
          </label>
        </div>
        <Check k="autoRevive" label="Resume running sessions when TooManyTerminals starts" hint="brings everything back after a reboot" />

        <h3>Notifications</h3>
        <Check k="notifyOnInput" label="Notify when a session needs my input" />
        <Check k="notifyOnDone" label="Notify when a session finishes" />
        <Check k="sound" label="Play a sound with notifications" />
        {bridge && <Check k="closeToTray" label="Keep running in the tray when the window is closed" />}
        {bridge && loginItem !== null && (
          <label className="check">
            <input
              type="checkbox"
              checked={loginItem}
              onChange={(e) => {
                setLoginItem(e.target.checked);
                bridge!.setLoginItem(e.target.checked);
              }}
            />
            <span>Start TooManyTerminals when I sign in to Windows</span>
          </label>
        )}

        <h3>Terminal</h3>
        <div className="field-row">
          <label className="field grow">
            <span>Font family</span>
            <input value={draft.fontFamily} onChange={(e) => S({ fontFamily: e.target.value })} />
          </label>
          <label className="field small">
            <span>Size</span>
            <input type="number" min={8} max={28} value={draft.fontSize} onChange={(e) => S({ fontSize: Number(e.target.value) || 13 })} />
          </label>
        </div>
        <Check k="copyOnSelect" label="Copy on select" />
        <Check k="noColor" label="No colour" hint="sessions print plain text (sets NO_COLOR); applies when a session starts or restarts" />

        {daemon && (
          <p className="muted small about">
            TooManyTerminals {daemon.version} · daemon pid {daemon.pid} · data in {daemon.dataDir}
          </p>
        )}
      </div>
      <div className="modal-foot">
        <span className="spacer" />
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={save}>
          Save
        </button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ help

const LABELS: Record<string, string> = {
  'session.new': 'New session…',
  'session.quickRight': 'Quick Claude session, split right (same folder)',
  'pane.splitRight': 'Split pane right',
  'pane.splitDown': 'Split pane down',
  'pane.close': 'Close pane (session keeps running)',
  'pane.zoom': 'Zoom / unzoom pane',
  'pane.focusLeft': 'Focus pane left',
  'pane.focusRight': 'Focus pane right',
  'pane.focusUp': 'Focus pane up',
  'pane.focusDown': 'Focus pane down',
  'session.nextAttention': 'Jump to next session that needs you',
  palette: 'Command palette',
  'pane.search': 'Find in terminal',
  'sidebar.toggle': 'Toggle sidebar',
  'session.rename': 'Rename session',
  'workspace.new': 'New workspace',
  'workspace.next': 'Next workspace',
  'workspace.prev': 'Previous workspace',
  'session.next': 'Next session',
  'session.prev': 'Previous session',
  'font.up': 'Bigger font',
  'font.down': 'Smaller font',
  'font.reset': 'Reset font size',
  settings: 'Settings',
  help: 'This help',
};

function HelpDialog({ onClose }: { onClose: () => void }) {
  const rows = Object.entries(KEYMAP).filter(([k, v]) => LABELS[v] && k !== 'Ctrl+Shift+=');
  return (
    <Modal title="Keyboard shortcuts & tips" onClose={onClose} wide>
      <div className="modal-body help">
        <div className="help-grid">
          {rows.map(([k, v]) => (
            <div key={k} className="help-row">
              <span>{LABELS[v]}</span>
              <kbd>{k}</kbd>
            </div>
          ))}
          <div className="help-row">
            <span>Jump to session 1–9 (sidebar order)</span>
            <kbd>Alt+1 … Alt+9</kbd>
          </div>
        </div>
        <h3>Mouse</h3>
        <ul className="tips">
          <li>
            <b>Drag a session</b> from the sidebar (or a pane's title bar) onto a pane. Drop on an <b>edge</b> to split, or in the <b>middle</b> to replace/swap.
          </li>
          <li>Drop a session on a <b>workspace tab</b> to move it there. Hover over a tab while dragging to switch to it.</li>
          <li>Click a session to show it in the focused pane · <b>Alt+click</b> opens it split right · <b>Shift+click</b> split down.</li>
          <li>Double-click a pane title to zoom · double-click a divider to equalize · double-click a session to rename.</li>
          <li>Right-click anything for more actions. In a terminal, right-click copies the selection or pastes.</li>
          <li>Drop files from Explorer onto a terminal to paste their paths (Claude can read images that way too).</li>
        </ul>
        <h3>Statuses</h3>
        <ul className="tips statuses">
          <li>
            <span className="status-icon st-working" /> <b>Working</b> — Claude is thinking or running tools.
          </li>
          <li>
            <span className="status-icon st-attention" /> <b>Needs attention</b> — stopped early (usage limit or error) or interrupted mid-task. Clears once you look at it or send the next prompt.
          </li>
          <li>
            <span className="status-icon st-needs-input" /> <b>Needs you</b> — permission prompt, question or plan approval.
          </li>
          <li>
            <span className="status-icon st-done" /> <b>Done</b> — finished and you haven't looked yet. Becomes <i>Idle</i> once you view it.
          </li>
          <li>
            <span className="status-icon st-idle" /> <b>Idle</b> — waiting for your next prompt.
          </li>
          <li>
            <span className="status-icon st-dead" /> <b>Stopped</b> — the daemon restarted; resume to pick the conversation back up.
          </li>
        </ul>
        <p className="muted small">
          Sessions live in a background daemon: closing this window never stops them. Use “Quit and stop all sessions” from the tray or command palette to shut everything down.
        </p>
      </div>
    </Modal>
  );
}
