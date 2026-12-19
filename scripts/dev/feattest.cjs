// Dev helper: exercise import / fork / send / notes against a running daemon.
// usage: node scripts/dev/feattest.cjs <home> phase1|phase2 [openId] [otherId]
const fs = require('fs'), path = require('path'), WebSocket = require('ws');
const [home, phase, openId, otherId] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
const ws = new WebSocket(`ws://127.0.0.1:${d.port}/ws?token=${d.token}`);
let rid = 0;
const pending = new Map();
const sessions = {};
const req = (op, args) =>
  new Promise((res, rej) => {
    pending.set(++rid, { res, rej });
    ws.send(JSON.stringify({ t: 'req', rid, op, args }));
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = () => new Date().toISOString().slice(17, 23);
async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await sleep(200);
  }
  console.log('TIMEOUT waiting for', label);
  return false;
}
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'init') {
    for (const s of m.sessions) sessions[s.id] = s;
    console.log(t(), 'init', m.sessions.length, 'sessions,', (m.notes || []).length, 'notes');
    for (const s of m.sessions) console.log('   ', s.id, s.status, s.imported ? 'imported' : '', s.name, '| csid', s.claudeSessionId);
    main().catch((e) => (console.log('FAIL', e.message), process.exit(1)));
  } else if (m.t === 'session') {
    const prev = sessions[m.s.id];
    sessions[m.s.id] = m.s;
    if (!prev || prev.status !== m.s.status || prev.claudeSessionId !== m.s.claudeSessionId)
      console.log(t(), 'session', m.s.id, m.s.status, '|', m.s.name, '| csid', m.s.claudeSessionId, '|', (m.s.lastMessage || '').slice(0, 40));
  } else if (m.t === 'res') {
    const p = pending.get(m.rid);
    pending.delete(m.rid);
    if (p) m.ok ? p.res(m.data) : p.rej(new Error(m.error));
  } else if (m.t === 'notes') console.log(t(), 'notes broadcast', m.notes.length);
});

async function main() {
  if (phase === 'phase1') {
    const past = await req('listPast');
    console.log(t(), 'listPast ->', past.length);
    for (const p of past) console.log('   ', p.id.slice(0, 8), JSON.stringify(p.title), p.prompts, 'prompts', p.cwd, p.cwdExists ? '' : '(missing)');
    const r = await req('importPast', { ids: [openId, otherId] });
    console.log(t(), 'importPast ->', r);
    const again = await req('importPast', { ids: [openId] });
    console.log(t(), 'importPast again (dedupe) ->', again);
    const left = await req('listPast');
    console.log(t(), 'listPast after import ->', left.length, '(should be', past.length - 2, ')');
    const imp = Object.values(sessions).find((s) => s.claudeSessionId === openId);
    console.log(t(), 'imported session', imp.id, imp.status);
    // fork before it's running is allowed (resume + fork from the transcript)
    await req('revive', { id: imp.id });
    await waitFor(() => sessions[imp.id].status === 'idle', 30000, 'imported idle');
    const fork = await req('fork', { id: imp.id });
    sessions[fork.id] = fork;
    console.log(t(), 'fork created', fork.id, fork.name, 'launch', JSON.stringify(fork.launch));
    await waitFor(() => sessions[fork.id].status === 'idle' && sessions[fork.id].claudeSessionId, 30000, 'fork idle');
    const fcs = sessions[fork.id].claudeSessionId;
    console.log(t(), 'fork csid', fcs, fcs && fcs !== openId ? 'OK (new id)' : 'BAD (same as parent)');
    await req('send', { id: fork.id, text: 'Reply with just the word: forked' });
    await waitFor(() => sessions[fork.id].status === 'working', 20000, 'fork working');
    await waitFor(() => sessions[fork.id].status === 'done', 60000, 'fork done');
    console.log(t(), 'fork lastMessage:', sessions[fork.id].lastMessage);
    console.log(t(), 'parent status', sessions[imp.id].status, 'csid still', sessions[imp.id].claudeSessionId === openId ? 'parent id OK' : 'CHANGED');
    try {
      await req('send', { id: Object.values(sessions).find((s) => s.claudeSessionId === otherId).id, text: 'x' });
      console.log('BAD: send to stopped session succeeded');
    } catch (e) {
      console.log(t(), 'send to stopped session rejected OK:', e.message);
    }
    await req('setNotes', { notes: [{ id: 'n1', text: 'idea one', createdAt: Date.now() }, { id: 'n2', text: 'idea two\nline 2', createdAt: Date.now(), sentAt: Date.now(), sentTo: 'x' }] });
    await sleep(800);
    const st = JSON.parse(fs.readFileSync(path.join(home, 'state.json'), 'utf8'));
    console.log(t(), 'state.json notes:', st.notes.length, '| settings.defaultCwd:', st.settings.defaultCwd);
  } else {
    // phase2 (after daemon restart): running ones resumed, never-opened import stays stopped
    await sleep(9000);
    for (const s of Object.values(sessions)) console.log('   after restart', s.id, s.status, s.imported ? 'imported' : '', s.name);
  }
  process.exit(0);
}
setTimeout(() => (console.log('global timeout'), process.exit(1)), 170000);
