import { useEffect, useMemo, useRef, useState } from 'react';
import type { LaunchOptions, PermissionMode, Placement, Preset, SessionKind, Settings } from '../../shared/types';
import { useStore, createSession, defaultCwd, updateSettings, toast, type Dialog } from '../store';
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

const MODELS = [
  { v: '', l: 'Default' },
  { v: 'opus', l: 'Opus' },
  { v: 'sonnet', l: 'Sonnet' },
  { v: 'haiku', l: 'Haiku' },
  { v: 'fable', l: 'Fable' },
];
const MODES: { v: PermissionMode; l: string }[] = [
  { v: '', l: 'Default (your settings)' },
  { v: 'manual', l: 'Manual — ask for everything' },
  { v: 'acceptEdits', l: 'Accept edits' },
  { v: 'plan', l: 'Plan mode' },
  { v: 'auto', l: 'Auto' },
  { v: 'bypassPermissions', l: 'Bypass permissions ⚠' },
];
const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];

function NewSessionDialog({ d, onClose }: { d: Extract<Dialog, { type: 'new' }>; onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const preset = settings.presets.find((p) => p.id === d.preset);
  const [kind, setKind] = useState<SessionKind>(d.kind ?? preset?.kind ?? 'claude');
  const [cwd, setCwd] = useState(d.cwd ?? defaultCwd());
  const [name, setName] = useState('');
  const [launch, setLaunch] = useState<LaunchOptions>({ ...(preset?.launch ?? {}) });
  const [useWorktree, setUseWorktree] = useState(preset?.launch.worktree !== undefined);
  const [placement, setPlacement] = useState<Placement>(d.paneId ? 'focused' : d.placement ?? settings.newSessionPlacement);
  const [showAdvanced, setShowAdvanced] = useState(!!(preset?.launch.extraArgs || preset?.launch.effort));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirInfo, setDirInfo] = useState<{ exists: boolean; entries: string[] }>({ exists: true, entries: [] });
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const L = (patch: Partial<LaunchOptions>) => setLaunch((l) => ({ ...l, ...patch }));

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

  const applyPreset = (p: Preset) => {
    setKind(p.kind);
    setLaunch({ ...p.launch });
    setUseWorktree(p.launch.worktree !== undefined);
  };

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      const l: LaunchOptions = { ...launch };
      if (!useWorktree) delete l.worktree;
      else l.worktree = (l.worktree ?? '').trim();
      if (kind === 'shell') {
        for (const k of Object.keys(l) as (keyof LaunchOptions)[]) if (k !== 'shell') delete l[k];
      }
      await createSession({ kind, cwd, name: name.trim() || undefined, launch: l }, placement, d.paneId);
      if (!d.paneId && placement !== settings.newSessionPlacement) updateSettings({ newSessionPlacement: placement });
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
    <Modal title="New session" onClose={onClose} wide>
      <form
        className="modal-body form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
      >
        <div className="kind-toggle">
          <button type="button" className={kind === 'claude' ? 'on' : ''} onClick={() => setKind('claude')}>
            <IconSparkle size={14} /> Claude Code
          </button>
          <button type="button" className={kind === 'shell' ? 'on' : ''} onClick={() => setKind('shell')}>
            <IconTerminal size={14} /> Shell
          </button>
          <span className="spacer" />
          <div className="presets">
            {settings.presets
              .filter((p) => p.kind === kind)
              .map((p) => (
                <button type="button" key={p.id} className="btn ghost small" onClick={() => applyPreset(p)} title="Apply preset">
                  {p.name}
                </button>
              ))}
          </div>
        </div>

        <label className="field">
          <span>Folder</span>
          <div className="dir-input">
            <input
              autoFocus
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
              <button type="button" className="btn" onClick={pick} title="Browse…">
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

        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional — defaults to the folder name" />
        </label>

        {kind === 'claude' ? (
          <>
            <div className="field-row">
              <label className="field">
                <span>Model</span>
                <select value={launch.model ?? ''} onChange={(e) => L({ model: e.target.value || undefined })}>
                  {MODELS.map((m) => (
                    <option key={m.v} value={m.v}>
                      {m.l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Permission mode</span>
                <select value={launch.permissionMode ?? ''} onChange={(e) => L({ permissionMode: (e.target.value || undefined) as PermissionMode })}>
                  {MODES.map((m) => (
                    <option key={m.v} value={m.v}>
                      {m.l}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="field-row">
              <label className="check">
                <input type="checkbox" checked={!!launch.continueLast} onChange={(e) => L({ continueLast: e.target.checked || undefined, resumeId: undefined })} />
                Continue the most recent conversation in this folder
              </label>
            </div>
            <div className="field-row">
              <label className="check">
                <input type="checkbox" checked={useWorktree} onChange={(e) => setUseWorktree(e.target.checked)} />
                Isolate in a new git worktree
              </label>
              {useWorktree && (
                <input className="inline" value={launch.worktree ?? ''} onChange={(e) => L({ worktree: e.target.value })} placeholder="worktree name (optional)" />
              )}
            </div>
            <label className="field">
              <span>First prompt</span>
              <textarea
                ref={promptRef}
                rows={3}
                value={launch.initialPrompt ?? ''}
                onChange={(e) => L({ initialPrompt: e.target.value || undefined })}
                placeholder="Optional — Claude starts working on this immediately"
              />
            </label>
            <button type="button" className="link" onClick={() => setShowAdvanced(!showAdvanced)}>
              {showAdvanced ? '▾' : '▸'} Advanced
            </button>
            {showAdvanced && (
              <div className="field-row">
                <label className="field">
                  <span>Effort</span>
                  <select value={launch.effort ?? ''} onChange={(e) => L({ effort: e.target.value || undefined })}>
                    {EFFORTS.map((x) => (
                      <option key={x} value={x}>
                        {x || 'Default'}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field grow">
                  <span>Resume session id</span>
                  <input value={launch.resumeId ?? ''} onChange={(e) => L({ resumeId: e.target.value.trim() || undefined, continueLast: undefined })} placeholder="uuid" />
                </label>
                <label className="field grow">
                  <span>Extra CLI arguments</span>
                  <input value={launch.extraArgs ?? ''} onChange={(e) => L({ extraArgs: e.target.value || undefined })} placeholder="--add-dir ../lib --chrome" />
                </label>
              </div>
            )}
          </>
        ) : (
          <label className="field">
            <span>Shell command</span>
            <input value={launch.shell ?? ''} onChange={(e) => L({ shell: e.target.value || undefined })} placeholder={settings.shell} />
          </label>
        )}

        {!d.paneId && (
          <div className="field">
            <span>Open in</span>
            <div className="seg">
              {(
                [
                  ['focused', 'Focused pane'],
                  ['right', 'Split right'],
                  ['down', 'Split down'],
                  ['background', 'Background'],
                ] as [Placement, string][]
              ).map(([v, l]) => (
                <button type="button" key={v} className={placement === v ? 'on' : ''} onClick={() => setPlacement(v)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        )}
        {error && <div className="err-box">{error}</div>}
        <div className="modal-foot">
          <span className="muted small">Ctrl+Enter to start</span>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !cwd}>
            {busy ? 'Starting…' : kind === 'claude' ? 'Start Claude' : 'Start shell'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------ settings

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const daemon = useStore((s) => s.daemon);
  const [draft, setDraft] = useState<Settings>(settings);
  const [presetsText, setPresetsText] = useState(JSON.stringify(settings.presets, null, 2));
  const [presetErr, setPresetErr] = useState('');
  const [loginItem, setLoginItem] = useState<boolean | null>(null);
  useEffect(() => {
    bridge?.getLoginItem().then(setLoginItem);
  }, []);
  const S = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

  const save = () => {
    let presets = draft.presets;
    try {
      presets = JSON.parse(presetsText);
      if (!Array.isArray(presets)) throw new Error('Presets must be an array');
    } catch (e: any) {
      setPresetErr(e.message);
      return;
    }
    const patch: Partial<Settings> = {};
    for (const k of Object.keys(draft) as (keyof Settings)[]) if (JSON.stringify(draft[k]) !== JSON.stringify(settings[k])) (patch as any)[k] = draft[k];
    if (JSON.stringify(presets) !== JSON.stringify(settings.presets)) patch.presets = presets;
    if (Object.keys(patch).length) updateSettings(patch);
    if (bridge && patch.closeToTray !== undefined) bridge.setCloseToTray(!!patch.closeToTray);
    toast('Settings saved');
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
        <h3>Claude Code</h3>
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
          <label className="field grow">
            <span>Default folder</span>
            <input value={draft.defaultCwd} onChange={(e) => S({ defaultCwd: e.target.value })} placeholder={daemon?.home} />
          </label>
        </div>
        <Check k="autoRevive" label="Automatically resume sessions when TooManyTerminals starts" hint="brings everything back after a reboot" />
        <Check k="stallDetection" label="Screen-based status detection" hint="catches Esc-interrupts and answered prompts that hooks don't report" />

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
          <label className="field small">
            <span>Line height</span>
            <input type="number" step={0.05} min={1} max={2} value={draft.lineHeight} onChange={(e) => S({ lineHeight: Number(e.target.value) || 1.15 })} />
          </label>
        </div>
        <Check k="gpu" label="GPU-accelerated rendering (WebGL)" />
        <Check k="copyOnSelect" label="Copy on select" />
        <Check k="shiftEnterNewline" label="Shift+Enter inserts a newline in Claude" />
        <label className="field small">
          <span>Lines of scrollback restored on reattach</span>
          <input type="number" min={200} max={20000} step={100} value={draft.snapshotLines} onChange={(e) => S({ snapshotLines: Number(e.target.value) || 3000 })} />
        </label>

        <h3>Presets</h3>
        <p className="muted small">
          JSON list of presets for the New menu. Each: {'{ "id", "name", "kind": "claude" | "shell", "launch": { model, permissionMode, effort, extraArgs, worktree, initialPrompt, continueLast, shell } }'}
        </p>
        <textarea className="mono" rows={8} value={presetsText} onChange={(e) => (setPresetsText(e.target.value), setPresetErr(''))} spellCheck={false} />
        {presetErr && <small className="err">{presetErr}</small>}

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
