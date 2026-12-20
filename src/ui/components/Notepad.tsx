// Notepad: each Claude session's own backlog of ideas, each sendable to it with one click.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Note, SessionInfo } from '../../shared/types';
import type { RefineMode } from '../store';
import { useStore, addNote, editNote, deleteNote, clearSentNotes, sendNote, refineText, setNoteRefined, openMenu, notesFor, notepadSession, toggleNotepad } from '../store';
import { rel, useNow } from './Common';
import { IconClose, IconSend, IconTrash, IconPlus, IconSparkle, IconChevron } from './icons';

const isLive = (s: SessionInfo) => s.status !== 'dead' && s.status !== 'exited';

function AutoText({ value, onChange, onKeyDown, placeholder, autoFocus, readOnly, className, taRef }: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  autoFocus?: boolean;
  readOnly?: boolean;
  className?: string;
  taRef?: React.MutableRefObject<HTMLTextAreaElement | null>;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(220, el.scrollHeight + 2) + 'px';
  }, [value]);
  return (
    <textarea
      ref={(el) => {
        ref.current = el;
        if (taRef) taRef.current = el;
      }}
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
  const session = useStore((s) => notepadSession(s));
  const now = useNow(30000);
  const [fresh, setFresh] = useState<string | null>(null);
  const [sentOpen, setSentOpen] = useState(false);
  const sentRef = useRef<HTMLDivElement>(null);
  // a different session's notepad starts with Sent collapsed again
  useEffect(() => setSentOpen(false), [session?.id]);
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
          <span className="np-session" data-tip={`Notes for “${session.name}”`}>
            {session.name}
          </span>
        )}
        <span className="np-count">{session ? open.length + unassigned.filter((n) => !n.sentAt).length || '' : ''}</span>
        <span className="spacer" />
        <button className="btn ghost icon-only tiny" data-tip="Close this session's notepad (Ctrl+Shift+J)" onClick={() => toggleNotepad(false)}>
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
                Notes for this session. Refine turns one into a clear, fuller prompt (Deep Refine reads the project first); Send types it into “{session.name}”.
              </div>
            )}
            {open.map(item)}
            {unassigned.length > 0 && (
              <div className="np-divider muted small" data-tip="Notes from before each session had its own notepad. Sending one moves it to that session.">
                Unassigned
              </div>
            )}
            {unassigned.map(item)}
            {sent.length > 0 && (
              <div className="np-sent" ref={sentRef}>
                <div
                  className="np-sent-bar"
                  role="button"
                  data-tip={sentOpen ? 'Hide sent notes' : 'Show sent notes'}
                  onClick={() => {
                    setSentOpen(!sentOpen);
                    if (!sentOpen) setTimeout(() => sentRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }), 0);
                  }}
                >
                  <IconChevron size={11} className={`np-chev ${sentOpen ? '' : 'closed'}`} />
                  <span>Sent</span>
                  <span className="np-sent-n">{sent.length}</span>
                  <span className="spacer" />
                  {sentOpen && (
                    <button
                      className="btn ghost tiny np-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearSentNotes(session.id);
                      }}
                      data-tip="Delete this session's notes that you've already sent"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {sentOpen && <div className="np-sent-list">{sent.map(item)}</div>}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="np-empty muted small">Focus a Claude session to see its notes.</div>
      )}
    </section>
  );
}

function NoteItem({ n, target, now, autoFocus, onLeave }: { n: Note; target?: SessionInfo; now: number; autoFocus: boolean; onLeave: () => void }) {
  const [refining, setRefining] = useState<RefineMode | null>(null);
  const [undo, setUndo] = useState<{ before: string; after: string; wasRefined: Note['refined'] } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement | null>(null);
  // the undo offer lasts only while the refined text is untouched
  useEffect(() => {
    if (undo && n.text !== undo.after) setUndo(null);
  }, [n.text, undo]);

  const empty = !n.text.trim();
  const live = !!target && isLive(target);
  const canSend = live && !empty && !refining;
  const send = () => canSend && sendNote(n.id, target!.id);
  /**
   * Replaces the text the way typing would, so it lands on the textarea's own undo
   * stack: Ctrl+Z then steps back to what was there before.
   */
  const replaceText = (text: string) => {
    const el = ta.current;
    if (el) {
      el.readOnly = false;
      el.focus();
      el.select();
      document.execCommand('insertText', false, text);
    }
    if (!el || el.value !== text) editNote(n.id, text);
  };
  const refine = async (mode: RefineMode = 'quick') => {
    if (empty || refining) return;
    const before = n.text;
    setRefining(mode);
    const after = await refineText(before, mode, target?.id);
    setRefining(null);
    if (after === undefined || !useStore.getState().notes.some((x) => x.id === n.id)) return;
    const wasRefined = useStore.getState().notes.find((x) => x.id === n.id)?.refined;
    replaceText(after);
    setNoteRefined(n.id, mode);
    setUndo({ before, after, wasRefined });
  };
  const undoRefine = () => {
    const el = ta.current;
    if (el) {
      el.focus();
      document.execCommand('undo');
    }
    if (undo && (!el || el.value !== undo.before)) editNote(n.id, undo.before);
    if (undo) setNoteRefined(n.id, undo.wasRefined);
  };

  return (
    <div
      ref={ref}
      className={`np-note ${n.sentAt ? 'sent' : ''} ${refining ? 'refining' : ''} ${n.refined ? `refined-${n.refined}` : ''}`}
      onBlur={(e) => {
        if (ref.current?.contains(e.relatedTarget as Node)) return;
        onLeave();
        // an untouched new note disappears when you click away
        if (!n.text.trim() && !refining) deleteNote(n.id);
      }}
    >
      {n.refined && (
        <span className="np-tag" data-tip={n.refined === 'deep' ? 'Rewritten by Deep Refine' : 'Rewritten by Refine'}>
          {n.refined === 'deep' ? 'Deep refined' : 'Refined'}
        </span>
      )}
      <AutoText
        className="np-text"
        taRef={ta}
        value={n.text}
        autoFocus={autoFocus}
        readOnly={!!refining}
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
          {refining === 'deep' ? 'Deep refining · reading the project…' : refining ? 'Refining…' : n.sentAt ? `sent to ${n.sentTo ?? 'session'} · ${rel(n.sentAt, now)}` : rel(n.createdAt, now)}
        </span>
        {undo && !refining && (
          <button className="btn ghost tiny np-undo" data-tip="Put back the text from before Refine (Ctrl+Z)" onClick={undoRefine}>
            Undo
          </button>
        )}
        <span className="spacer" />
        <button className="btn ghost icon-only tiny np-del" data-tip="Delete note" onClick={() => deleteNote(n.id)}>
          <IconTrash size={12} />
        </button>
        <span className="np-split">
          <button
            className="btn tiny np-btn"
            disabled={empty || !!refining}
            data-tip="Rewrite this into a clear, fuller prompt with Claude Haiku"
            onClick={() => refine('quick')}
          >
            <IconSparkle size={11} /> {refining ? 'Refining' : 'Refine'}
          </button>
          <button
            className="btn tiny np-btn np-split-more"
            disabled={empty || !!refining}
            data-tip="More ways to refine"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(r.left, r.bottom + 2, [
                { label: 'Refine', note: 'Quick rewrite with Haiku', onClick: () => refine('quick') },
                {
                  label: 'Deep Refine',
                  note: target
                    ? `Haiku reads “${target.name}”'s project first to spell out what the note means.\nSlower, and the file reads can cost several times more than Refine.`
                    : 'Focus a Claude session first',
                  warn: true,
                  disabled: !target,
                  onClick: () => refine('deep'),
                },
              ]);
            }}
          >
            <IconChevron size={10} />
          </button>
        </span>
        <button
          className={`btn tiny np-btn ${live && (target!.status === 'working' || target!.status === 'needs-input') ? 'np-busy' : ''}`}
          disabled={!canSend}
          data-tip={
            !target
              ? 'Focus a Claude session first'
              : !live
                ? `“${target.name}” isn't running — open it first`
                : target.status === 'working'
                  ? `Claude is still working in “${target.name}” — you'll be asked before it sends`
                  : target.status === 'needs-input'
                    ? `“${target.name}” is waiting on you — you'll be asked before it sends`
                    : `Type this into “${target.name}” and press Enter (Ctrl+Enter)`
          }
          onClick={send}
        >
          <IconSend size={11} /> Send
        </button>
      </div>
    </div>
  );
}
