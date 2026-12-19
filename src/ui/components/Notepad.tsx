// Notepad: a backlog of ideas, each sendable to a Claude session with one click.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Note, SessionInfo } from '../../shared/types';
import { useStore, addNote, editNote, deleteNote, clearSentNotes, sendNote, refineNote, focusedSession, setPrefs } from '../store';
import { rel, useNow } from './Common';
import { IconClose, IconSend, IconTrash, IconPlus, IconSparkle } from './icons';

const isLive = (s: SessionInfo) => s.status !== 'dead' && s.status !== 'exited';

/** Where "Send" goes by default: the focused Claude session, else the most recent live one. */
function defaultTarget(sessions: Record<string, SessionInfo>): SessionInfo | undefined {
  const f = focusedSession();
  if (f && f.kind === 'claude' && isLive(f)) return f;
  return Object.values(sessions)
    .filter((s) => s.kind === 'claude' && isLive(s))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
}

function AutoText({ value, onChange, onKeyDown, placeholder, autoFocus, readOnly, className }: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  autoFocus?: boolean;
  readOnly?: boolean;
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
      readOnly={readOnly}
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
  const [fresh, setFresh] = useState<string | null>(null);
  const target = defaultTarget(sessions);
  const open = notes.filter((n) => !n.sentAt);
  const sent = notes.filter((n) => n.sentAt);

  const item = (n: Note) => (
    <NoteItem key={n.id} n={n} target={target} now={now} autoFocus={n.id === fresh} onLeave={() => n.id === fresh && setFresh(null)} />
  );

  return (
    <section className="notepad">
      <div className="np-head">
        <span className="section-label">Notepad</span>
        <span className="np-count">{open.length || ''}</span>
        <span className="spacer" />
        {sent.length > 0 && (
          <button className="btn ghost tiny" onClick={clearSentNotes} title="Delete the notes you've already sent">
            Clear sent
          </button>
        )}
        <button className="btn ghost icon-only tiny" title="Hide notepad (Ctrl+Shift+J)" onClick={() => setPrefs({ notesOpen: false })}>
          <IconClose size={12} />
        </button>
      </div>
      <div className="np-bar">
        <button className="btn small np-btn np-new" onClick={() => setFresh(addNote())}>
          <IconPlus size={12} /> New Note
        </button>
      </div>
      <div className="np-list">
        {notes.length === 0 && (
          <div className="np-empty muted small">Jot ideas down as notes. Refine tidies one up into a clear prompt; Send types it into a Claude session.</div>
        )}
        {open.map(item)}
        {sent.length > 0 && <div className="np-divider muted small">Sent</div>}
        {sent.map(item)}
      </div>
    </section>
  );
}

function NoteItem({ n, target, now, autoFocus, onLeave }: { n: Note; target?: SessionInfo; now: number; autoFocus: boolean; onLeave: () => void }) {
  const [refining, setRefining] = useState(false);
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // the undo offer lasts only while the refined text is untouched
  useEffect(() => {
    if (undo && n.text !== undo.after) setUndo(null);
  }, [n.text, undo]);

  const empty = !n.text.trim();
  const canSend = !!target && !empty && !refining;
  const send = () => canSend && sendNote(n.id, target!.id);
  const refine = async () => {
    if (empty || refining) return;
    setRefining(true);
    const before = await refineNote(n.id);
    setRefining(false);
    const after = useStore.getState().notes.find((x) => x.id === n.id)?.text;
    if (before !== undefined && after !== undefined) setUndo({ before, after });
  };

  return (
    <div
      ref={ref}
      className={`np-note ${n.sentAt ? 'sent' : ''} ${refining ? 'refining' : ''}`}
      onBlur={(e) => {
        if (ref.current?.contains(e.relatedTarget as Node)) return;
        onLeave();
        // an untouched new note disappears when you click away
        if (!n.text.trim() && !refining) deleteNote(n.id);
      }}
    >
      <AutoText
        className="np-text"
        value={n.text}
        autoFocus={autoFocus}
        readOnly={refining}
        placeholder="Type an idea…"
        onChange={(v) => editNote(n.id, v)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="np-foot">
        <span className="muted small np-when">
          {refining ? 'Refining…' : n.sentAt ? `sent to ${n.sentTo ?? 'session'} · ${rel(n.sentAt, now)}` : rel(n.createdAt, now)}
        </span>
        {undo && !refining && (
          <button className="btn ghost tiny np-undo" title="Put back the text from before Refine" onClick={() => editNote(n.id, undo.before)}>
            Undo
          </button>
        )}
        <span className="spacer" />
        <button className="btn ghost icon-only tiny np-del" title="Delete note" onClick={() => deleteNote(n.id)}>
          <IconTrash size={12} />
        </button>
        <button
          className="btn tiny np-btn"
          disabled={empty || refining}
          title="Rewrite this into a clear prompt with Claude Haiku"
          onClick={refine}
        >
          <IconSparkle size={11} /> {refining ? 'Refining' : 'Refine'}
        </button>
        <button
          className="btn tiny np-btn"
          disabled={!canSend}
          title={target ? `Type this into “${target.name}” and press Enter (Ctrl+Enter)` : 'No Claude session is running'}
          onClick={send}
        >
          <IconSend size={11} /> Send
        </button>
      </div>
    </div>
  );
}
