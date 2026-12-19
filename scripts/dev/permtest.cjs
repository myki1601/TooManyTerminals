// Dev helper: verify the needs-input flow. usage: node scripts/permtest.cjs <home> <cwd>
const fs = require('fs'), path = require('path'), WebSocket = require('ws');
const [home, cwd] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
const ws = new WebSocket(`ws://127.0.0.1:${d.port}/ws?token=${d.token}`);
let sid = null, approved = false, last = '';
const t0 = Date.now();
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'init') ws.send(JSON.stringify({ t: 'req', rid: 1, op: 'create', args: { kind: 'claude', cwd, name: 'perm-test', cols: 110, rows: 32, launch: { permissionMode: 'manual', initialPrompt: 'Use the Write tool to create the file C:/Users/Michael/AppData/Local/Temp/claude/1b324c2a0976e825/027b8175-6a20-4b92-b991-1c3746c81636/scratchpad/sbhome/perm-test.txt containing the text hi. Then reply with one word: done' } } }));
  if (m.t === 'res' && m.data && m.data.id) { sid = m.data.id; ws.send(JSON.stringify({ t: 'attach', id: sid, cols: 110, rows: 32 })); }
  if (m.t === 'session' && m.s.id === sid) {
    const line = `${m.s.status} | ${m.s.activity || ''} | ${m.s.lastMessage || ''}`;
    if (line !== last) console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', line);
    last = line;
    if (m.s.status === 'needs-input' && !approved) { approved = true; setTimeout(() => { console.log('-> approving (Enter)'); ws.send(JSON.stringify({ t: 'in', id: sid, d: '\r' })); }, 2500); }
    if (m.s.status === 'done') setTimeout(() => process.exit(0), 500);
  }
});
setTimeout(() => { console.log('timeout'); process.exit(1); }, 70000);
