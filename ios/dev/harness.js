// iPhone emulator for the web bundle: an iPhone-sized window plus a fake of the Swift bridge.
// `npx electron ios/dev/harness.js`  (env: HARNESS_DATA dir, HARNESS_SNAP png, HARNESS_DELAY ms, HARNESS_EVAL js)
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const dataDir = process.env.HARNESS_DATA || path.join(os.tmpdir(), 'catawatch-ios-harness');
fs.mkdirSync(dataDir, { recursive: true });
let cw = null;
const log = (...a) => console.log('[native]', ...a);

async function cwWin() {
  if (cw && !cw.isDestroyed()) return cw;
  cw = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:harness-cw', images: false } });
  cw.webContents.setUserAgent(UA);
  return cw;
}

const ops = {
  async readAll() {
    const out = {};
    for (const f of fs.readdirSync(dataDir)) if (f.endsWith('.json')) out[f] = fs.readFileSync(path.join(dataDir, f), 'utf8');
    return out;
  },
  async write({ name, data }) { fs.writeFileSync(path.join(dataDir, name), data); return true; },
  async remove({ name }) { try { fs.unlinkSync(path.join(dataDir, name)); } catch {} return true; },
  async fetch({ url, headers, method }) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, ...headers }, method, redirect: 'follow' });
      const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
      return { status: r.status, url: r.url, body: await r.text(), headers: h };
    } catch (e) { return { error: String(e.message || e) }; }
  },
  async cwLoad({ url }) { const w = await cwWin(); try { await w.loadURL(url); } catch (e) { return { error: String(e.message) }; } return true; },
  async cwEval({ code }) { const w = await cwWin(); try { return { value: await w.webContents.executeJavaScript(code, true) }; } catch (e) { return { error: String(e.message) }; } },
  async notify(m) { log('NOTIFY', m.title, '|', m.body.replace(/\n/g, ' / ')); return true; },
  async schedule({ items }) { log('SCHEDULE', items.length, 'ending alerts', items.slice(0, 2).map((i) => `${i.id}@${new Date(i.at).toLocaleTimeString()}`).join(', ')); return true; },
  async askNotify() { log('ASK notification permission'); return true; },
  async open({ url }) { log('OPEN', url); return true; },
  async openLot({ url }) { log('OPEN LOT in-app', url); return true; },
  async haptic() { return true; },
  async bgDone() { log('BG DONE'); return true; },
  async ready() { log('READY'); return true; },
};

app.whenReady().then(() => {
  ipcMain.handle('native', async (_e, msg) => {
    const fn = ops[msg.op];
    if (!fn) return { error: 'unknown op ' + msg.op };
    return fn(msg);
  });
  const win = new BrowserWindow({
    width: 393, height: 852, useContentSize: true, backgroundColor: '#e9e7e3',
    webPreferences: { preload: path.join(__dirname, 'harness-preload.js'), contextIsolation: true, sandbox: false },
  });
  win.webContents.setUserAgent(UA);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) console.log('[page]', msg); });
  win.loadFile(path.join(__dirname, '..', 'App', 'web', 'index.html'));
  // HARNESS_STEPS = path to a JSON file: [[js, pngPath, waitMs], ...] run in order, then quit
  if (process.env.HARNESS_STEPS) {
    setTimeout(async () => {
      for (const [js, png, wait] of JSON.parse(fs.readFileSync(process.env.HARNESS_STEPS, 'utf8'))) {
        try {
          if (js) await win.webContents.executeJavaScript(js, true);
          await new Promise((r) => setTimeout(r, wait || 1500));
          if (png) fs.writeFileSync(png, (await win.webContents.capturePage()).toPNG());
        } catch (e) { console.error('step failed', e.message); }
      }
      app.quit();
    }, Number(process.env.HARNESS_DELAY || 30000));
  }
});
app.on('window-all-closed', () => app.quit());
