// Dev helper: screenshot the UI. usage: electron scripts/shot.cjs <daemonHome> <out.png> [jsFile] [waitMs] [--show] [--size=WxH]
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const [home, out, jsFile, wait] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
const [W, H] = (process.argv.find((a) => a.startsWith('--size=')) || '--size=1500x900').slice(7).split('x').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: W, height: H, show: process.argv.includes('--show'), webPreferences: { backgroundThrottling: false } });
  w.webContents.on('console-message', (e) => {
    const m = e.message ?? e;
    if (/error|warn/i.test(String(e.level ?? ''))) console.log('[console]', m);
  });
  await w.loadURL(`http://127.0.0.1:${d.port}/#token=${d.token}`);
  await sleep(Number(wait) || 2500);
  if (jsFile) {
    const r = await w.webContents.executeJavaScript(fs.readFileSync(jsFile, 'utf8'));
    if (r !== undefined) console.log('js result:', typeof r === 'string' ? r : JSON.stringify(r));
    await sleep(1500);
  }
  w.webContents.invalidate();
  await sleep(400);
  const img = await w.webContents.capturePage();
  fs.writeFileSync(out, img.toPNG());
  console.log('saved', out, img.getSize());
  app.exit(0);
});
