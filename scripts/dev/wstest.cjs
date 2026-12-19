// Dev helper: drive the daemon over WebSocket. usage: node scripts/wstest.cjs <home> <kind> <cwd> [prompt] [seconds]
const fs = require('fs'), path = require('path'), WebSocket = require('ws');
const [home, kind, cwd, prompt, secs] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
const ws = new WebSocket(`ws://127.0.0.1:${d.port}/ws?token=${d.token}`);
let rid = 0, sid = null, out = '';
const req = (op, args) => ws.send(JSON.stringify({ t: 'req', rid: ++rid, op, args }));
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'init') { console.log('init sessions', m.sessions.length); req('create', { kind, cwd, cols: 100, rows: 30, launch: prompt ? { initialPrompt: prompt } : {} }); }
  else if (m.t === 'res') { console.log('res', m.ok, m.error || ''); if (m.ok && m.data && m.data.id) { sid = m.data.id; ws.send(JSON.stringify({ t: 'attach', id: sid, cols: 100, rows: 30 })); if (kind === 'shell') setTimeout(() => ws.send(JSON.stringify({ t: 'in', id: sid, d: 'echo hi-there\r' })), 1500); } }
  else if (m.t === 'session') console.log(new Date().toISOString().slice(17, 23), 'status', m.s.status, '|', m.s.activity || '', '|', m.s.lastMessage || '', '|', (m.s.lastPrompt || '').slice(0, 40), '| csid', m.s.claudeSessionId);
  else if (m.t === 'out' || m.t === 'snap') out += m.d;
});
setTimeout(() => { console.log('--- tail of output (escapes stripped) ---'); console.log(out.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '').slice(-800)); process.exit(0); }, (Number(secs) || 8) * 1000);
