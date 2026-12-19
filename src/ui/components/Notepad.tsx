// Notepad: a backlog of ideas, each sendable to a Claude session with one click.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Note, SessionInfo } from '../../shared/types';
import { useStore, addNote, editNote, deleteNote, clearSentNotes, sendNote, focusedSession, openMenu, setPrefs } from '../store';
import { rel, useNow, StatusIcon } from './Common';
import { IconClose, IconNote, IconSend, IconTrash, IconChevron } from './icons';

const isLive = (s: SessionInfo) => s.status !== 'dead' && s.status !== 'exited';

/** Where "Send" goes by default: the focused Claude session, else the most recent live one. */
function defaultTarget(sessions: Record<string, SessionInfo>): SessionInfo | undefined {
  const f = focusedSession();
  if (f && f.kind === 'claude' && isLive(f)) return f;
  return Object.values(sessions)
    .filter((s) => s.kind === 'claude' && isLive(s))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
}

function AutoText({ value, onChange, onKeyDown, placeholder, autoFocus, className }: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(220, el.scrollHeight + 2) + 'px';
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={className}
      value={value}
      autoFocus={autoFocus}
      spellCheck
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

export function Notepad() {
  const notes = useStore((s) => s.notes);
  const sessions = useStore((s) => s.sessions);
  useStore((s) => s.layout); // re-render when focus moves (default target)
  const now = useNow(30000);
  const [draft, setDraft] = useState('');
  const target = defaultTarget(sessions);
  const sentCount = notes.filter((n) => n.sentAt).length;
  const open = notes.filter((n) => !n.sentAt);
  const sent = notes.filter((n) => n.sentAt);

  const add = () => {
    addNote(draft);
    setDraft('');
  };

  return (
    <section className="notepad">
      <div className="np-head">
        <IconNote size={14} />
        <span className="np-title">Notepad</span>
        <span className="muted small">{open.length ? `${open.length} idea${open.length === 1 ? '' : 's'}` : ''}</span>
        <span className="spacer" />
        {sentCount > 0 && (
          <button className="btn ghost tiny" onClick={clearSentNotes} title="Delete the ideas you've already sent">
            Clear sent
          </button>
        )}
        <button className="btn ghost icon-only tiny" title="Hide notepad (Ctrl+Shift+J)" onClick={() => setPrefs({ notesOpen: false })}>
          <IconClose size={12} />
        </button>
      </div>
      <div className="np-compose">
        <AutoText
          className="np-input"
          value={draft}
          onChange={setDraft}
          placeholder="Jot down an idea…  (Enter to add · Shift+Enter for a new line)"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              add();
            }
          }}
        />
      </div>
      <div className="np-list">
        {notes.length === 0 && <div className="np-empty muted small">Your idea backlog lives here. Each idea gets a Send button that types it into a Claude session.</div>}
        {open.map((n) => (
          <NoteItem key={n.id} n={n} target={target} sessions={sessions} now={now} />
        ))}
        {sent.length > 0 && <div className="np-divider muted small">Sent</div>}
        {sent.map((n) => (
          <NoteItem key={n.id} n={n} target={target} sessions={sessions} now={now} />
        ))}
      </div>
    </section>
  );
}

function NoteItem({ n, target, sessions, now }: { n: Note; target?: SessionInfo; sessions: Record<string, SessionInfo>; now: number }) {
  const pickTarget = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const claude = Object.values(sessions)
      .filter((s) => s.kind === 'claude')
      .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.lastActiveAt - a.lastActiveAt);
    openMenu(
      r.left,
      r.bottom + 4,
      claude.length
        ? claude.map((s) => ({
            label: `${s.name}${isLive(s) ? '' : '  (not running)'}`,
            hint: s.status === 'working' ? 'working' : s.status === 'needs-input' ? 'needs you' : undefined,
            disabled: !isLive(s),
            onClick: () => sendNote(n.id, s.id),
          }))
        : [{ label: 'No Claude sessions are running', disabled: true }]
    );
  };
  return (
    <div className={`np-note ${n.sentAt ? 'sent' : ''}`}>
      <AutoText
        className="np-text"
        value={n.text}
        onChange={(v) => editNote(n.id, v)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && target) {
            e.preventDefault();
            sendNote(n.id, target.id);
          }
        }}
      />
      <div className="np-foot">
        <span className="muted small np-when">{n.sentAt ? `sent to ${n.sentTo ?? 'session'} · ${rel(n.sentAt, now)}` : rel(n.createdAt, now)}</span>
        <span className="spacer" />
        <button className="btn ghost icon-only tiny" title="Delete idea" onClick={() => deleteNote(n.id)}>
          <IconTrash size={12} />
        </button>
        <div className="btn-group">
          <button
            className="btn primary tiny np-send"
            disabled={!target || !n.text.trim()}
            title={target ? `Type this into “${target.name}” and press Enter (Ctrl+Enter)` : 'No Claude session is running'}
            onClick={() => target && sendNote(n.id, target.id)}
          >
            <IconSend size={11} />
            {target ? (
              <>
                <StatusIcon status={target.status} size={9} /> <span className="np-target">{target.name}</span>
              </>
            ) : (
              'Send'
            )}
          </button>
          <button className="btn primary tiny icon-only" title="Send to another session…" onClick={pickTarget}>
            <IconChevron size={10} />
          </button>
        </div>
      </div>
    </div>
  );
}
