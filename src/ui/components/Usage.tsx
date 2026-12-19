// Context window and plan quota displays: the slim bar on each session card and the bottom status bar.
import { useState } from 'react';
import type { ContextUsage, LimitWindow, SessionInfo } from '../../shared/types';
import { useStore, focusedSessionId } from '../store';
import { rel, useNow } from './Common';

/** How full the context is, 0–100: Claude Code's own figure (relative to auto-compact), else tokens / window. */
export function ctxPct(c: ContextUsage): number {
  const p = c.pct ?? (c.size ? (c.tokens / c.size) * 100 : 0);
  return Math.max(0, Math.min(100, p));
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`;
  if (n >= 1000) return `${+(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}

const level = (p: number) => (p >= 90 ? 'hot' : p >= 75 ? 'warm' : '');
const pctText = (p: number) => `${p < 10 && p > 0 ? p.toFixed(1) : Math.round(p)}%`;

function resetText(ms: number, now: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === new Date(now).toDateString();
  return sameDay ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

function untilText(ms: number, now: number): string {
  const m = Math.max(0, Math.round((ms - now) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** The stats shown when hovering a session's context bar. */
function ContextDetails({ c, now }: { c: ContextUsage; now: number }) {
  const p = ctxPct(c);
  return (
    <>
      <div className="ctx-pop-head">
        <span>Context</span>
        <span className={`ctx-pop-pct ${level(p)}`}>{pctText(p)}</span>
      </div>
      <div className="ctx-pop-row">
        <span>Tokens</span>
        <b>
          {fmtTokens(c.tokens)} / {fmtTokens(c.size)}
        </b>
      </div>
      {c.pct !== null && (
        <div className="ctx-pop-row">
          <span>Of full window</span>
          <b>{pctText((c.tokens / c.size) * 100)}</b>
        </div>
      )}
      {c.model && (
        <div className="ctx-pop-row">
          <span>Model</span>
          <b>{c.model}</b>
        </div>
      )}
      <div className="ctx-pop-sep" />
      <div className="ctx-pop-row">
        <span>Cache read</span>
        <b>{fmtTokens(c.cacheRead)}</b>
      </div>
      <div className="ctx-pop-row">
        <span>Cache write</span>
        <b>{fmtTokens(c.cacheWrite)}</b>
      </div>
      <div className="ctx-pop-row">
        <span>New input</span>
        <b>{fmtTokens(c.input)}</b>
      </div>
      <div className="ctx-pop-row">
        <span>Last reply</span>
        <b>{fmtTokens(c.output)} out</b>
      </div>
      <div className="ctx-pop-foot">
        {c.pct !== null ? 'Claude Code auto-compacts at 100%' : ''} · updated {rel(c.at, now)}
      </div>
    </>
  );
}

/** Slim vertical bar on the right of a session card, filling bottom-up as the context fills. */
export function ContextBar({ s }: { s: SessionInfo }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const now = useNow(30000);
  const c = s.context;
  const p = c ? ctxPct(c) : 0;
  return (
    <div
      className="ctx-bar"
      data-notip
      onMouseEnter={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setPos({ x: r.left - 8, y: r.top + r.height / 2 });
      }}
      onMouseLeave={() => setPos(null)}
    >
      <div className="ctx-track">
        <div className={`ctx-fill ${level(p)}`} style={{ height: `${p}%` }} />
      </div>
      {pos && (
        <div className="ctx-pop" style={{ left: pos.x, top: Math.max(8, Math.min(window.innerHeight - 8, pos.y)) }}>
          {c ? <ContextDetails c={c} now={now} /> : <div className="ctx-pop-foot">Context use appears after Claude's first reply in this session.</div>}
        </div>
      )}
    </div>
  );
}

function Meter({ p }: { p: number }) {
  return (
    <span className="sbar-meter">
      <span className={`sbar-meter-fill ${level(p)}`} style={{ width: `${Math.max(0, Math.min(100, p))}%` }} />
    </span>
  );
}

function Quota({ label, w, now }: { label: string; w?: LimitWindow; now: number }) {
  if (!w) return null;
  if (w.resetsAt <= now)
    return (
      <span className="sbar-item" data-tip={`The ${label.toLowerCase()} window reset at ${resetText(w.resetsAt, now)}; it updates after the next reply.`}>
        <span className="sbar-label">{label}</span>
        <span className="muted">reset</span>
      </span>
    );
  return (
    <span className="sbar-item" data-tip={`${label}: ${w.pct.toFixed(1)}% used · resets ${resetText(w.resetsAt, now)} (in ${untilText(w.resetsAt, now)})`}>
      <span className="sbar-label">{label}</span>
      <Meter p={w.pct} />
      <b className={level(w.pct)}>{Math.round(w.pct)}%</b>
      <span className="muted">resets {resetText(w.resetsAt, now)}</span>
    </span>
  );
}

/** Bottom bar: the focused session's context in full, and the Claude plan quotas. */
export function StatusBar() {
  const now = useNow(30000);
  const s = useStore((st) => {
    const id = focusedSessionId(st);
    return id ? st.sessions[id] : null;
  });
  const limits = useStore((st) => st.limits);
  const c = s?.kind === 'claude' ? s.context : undefined;
  const p = c ? ctxPct(c) : 0;
  return (
    <div className="sbar">
      <span className="sbar-item sbar-ctx">
        <span className="sbar-label">Context</span>
        {c ? (
          <>
            <Meter p={p} />
            <b className={level(p)}>{pctText(p)}</b>
            <span>
              {fmtTokens(c.tokens)} / {fmtTokens(c.size)} tokens
            </span>
            {c.model && <span className="muted">{c.model}</span>}
            <span className="muted sbar-detail">
              cache read {fmtTokens(c.cacheRead)} · write {fmtTokens(c.cacheWrite)} · new {fmtTokens(c.input)} · last reply {fmtTokens(c.output)}
            </span>
          </>
        ) : (
          <span className="muted">{s?.kind === 'claude' ? 'appears after Claude’s first reply' : 'focus a Claude session'}</span>
        )}
      </span>
      <span className="spacer" />
      {limits && (limits.fiveHour || limits.sevenDay) ? (
        <>
          <Quota label="5-hour" w={limits.fiveHour} now={now} />
          <Quota label="Weekly" w={limits.sevenDay} now={now} />
        </>
      ) : (
        <span className="sbar-item muted" data-tip="Claude Code reports plan quotas to Pro, Max and Ultra subscribers after a reply.">
          plan quotas appear after a reply
        </span>
      )}
    </div>
  );
}
