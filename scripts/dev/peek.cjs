// Dev helper: print the screen + status of every session. usage: node scripts/peek.cjs <home>
const fs = require('fs'), path = require('path'), WebSocket = require('ws');
const d = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'daemon.json'), 'utf8'));
const ws = new WebSocket(`ws://127.0.0.1:${d.port}/ws?token=${d.token}`);
const outs = {};
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'init') for (const s of m.sessions) { console.log(s.id, s.kind, s.status, s.claudeSessionId || ''); ws.send(JSON.stringify({ t: 'attach', id: s.id, cols: 100, rows: 30 })); }
  if (m.t === 'snap' || m.t === 'out') outs[m.id] = (outs[m.id] || '') + m.d;
});
setTimeout(() => { for (const [id, o] of Object.entries(outs)) console.log(`=== ${id}\n` + o.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]/g, '').replace(/\n\s*\n+/g, '\n').slice(-500)); process.exit(0); }, 2500);
