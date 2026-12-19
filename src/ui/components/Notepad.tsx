// Notepad: each Claude session's own backlog of ideas, each sendable to it with one click.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Note, SessionInfo } from '../../shared/types';
import { useStore, addNote, editNote, deleteNote, clearSentNotes, sendNote, refineNote, focusedSessionId, notesFor, setPrefs } from '../store';
import { rel, useNow } from './Common';
import { IconClose, IconSend, IconTrash, IconPlus, IconSparkle } from './icons';

const isLive = (s: SessionInfo) => s.status !== 'dead' && s.status !== 'exited';

/**
 * The Claude session whose notepad is shown: the focused one. Focusing a shell or an
 * empty pane keeps the last Claude session's notepad instead of blanking it.
 */
let lastClaudeId: string | null = null;
function useNotepadSession(): SessionInfo | null {
  const focusedId = useStore((s) => focusedSessionId(s));
  const sessions = useStore((s) => s.sessions);
  const f = focusedId ? sessions[focusedId] : undefined;
  if (f?.kind === 'claude') lastClaudeId = f.id;
  const s = lastClaudeId ? sessions[lastClaudeId] : undefined;
  return s?.kind === 'claude' ? s : null;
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
  const session = useNotepadSession();
  const now = useNow(30000);
  const [fresh, setFresh] = useState<string | null>(null);
  const { own, unassigned } = notesFor(notes, session?.id);
  const open = own.filter((n) => !n.sentAt);
  const sent = own.filter((n) => n.sentAt);

  const item = (n: Note) => (
    <NoteItem key={n.id} n={n} target={session ?? undefined} now={now} autoFocus={n.id === fresh} onLeave={() => n.id === fresh && setFresh(null)} />
  );

  return (
    <section className="notepad">
      <div className="np-head">
        <span className="section-label">Notepad</span>
        {session && (
          <span className="np-session" title={`Notes for “${session.name}”`}>
            {session.name}
          </span>
        )}
        <span className="np-count">{session ? open.length + unassigned.filter((n) => !n.sentAt).length || '' : ''}</span>
        <span className="spacer" />
        {session && sent.length > 0 && (
          <button className="btn ghost tiny" onClick={() => clearSentNotes(session.id)} title="Delete this session's notes that you've already sent">
            Clear sent
          </button>
        )}
        <button className="btn ghost icon-only tiny" title="Hide notepad (Ctrl+Shift+J)" onClick={() => setPrefs({ notesOpen: false })}>
          <IconClose size={12} />
        </button>
      </div>
      {session ? (
        <>
          <div className="np-bar">
            <button className="btn small np-btn np-new" onClick={() => setFresh(addNote(session.id))}>
              <IconPlus size={12} /> New Note
            </button>
          </div>
          <div className="np-list">
            {own.length === 0 && unassigned.length === 0 && (
              <div className="np-empty muted small">
                Notes for this session. Refine tidies one up into a clear prompt; Send types it into “{session.name}”.
              </div>
            )}
            {open.map(item)}
            {unassigned.length > 0 && (
              <div className="np-divider muted small" title="Notes from before each session had its own notepad. Sending one moves it to that session.">
                Unassigned
              </div>
            )}
            {unassigned.map(item)}
            {sent.length > 0 && <div className="np-divider muted small">Sent</div>}
            {sent.map(item)}
          </div>
        </>
      ) : (
        <div className="np-empty muted small">Focus a Claude session to see its notes.</div>
      )}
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
  const live = !!target && isLive(target);
  const canSend = live && !empty && !refining;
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
          title={
            !target ? 'Focus a Claude session first' : live ? `Type this into “${target.name}” and press Enter (Ctrl+Enter)` : `“${target.name}” isn't running — open it first`
          }
          onClick={send}
        >
          <IconSend size={11} /> Send
        </button>
      </div>
    </div>
  );
}
