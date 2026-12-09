'use strict';
const { app, BrowserWindow, ipcMain, Notification, shell, nativeTheme } = require('electron');
const path = require('path');
const { Engine } = require('./engine');
const { PARTITION } = require('./catawiki');
const { UA } = require('./util');

app.setAppUserModelId('local.catawatch');
if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
let engine = null;
const lotWindows = new Map();

const ALLOWED_EXTERNAL = /^https:\/\/(www\.)?(catawiki\.com|cardmarket\.com|tcgplayer\.com|pricecharting\.com|tcgdex\.dev|tcgdex\.net)\//i;

function createWindow() {
  nativeTheme.themeSource = 'light';
  win = new BrowserWindow({
    width: 1500, height: 960, minWidth: 1100, minHeight: 700,
    backgroundColor: '#e9e7e3',
    title: 'CataWatch',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (ALLOWED_EXTERNAL.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}

/** Opens a lot on Catawiki in an in-app browser window (same session → stay logged in to bid). */
function openLotWindow(url) {
  if (!/^https:\/\/www\.catawiki\.com\//.test(url)) return;
  const existing = lotWindows.get(url);
  if (existing && !existing.isDestroyed()) { existing.focus(); return; }
  const w = new BrowserWindow({
    width: 1280, height: 900, autoHideMenuBar: true, title: 'Catawiki',
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
  });
  w.webContents.setUserAgent(UA);
  w.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:\/\//.test(u)) shell.openExternal(u); return { action: 'deny' }; });
  w.loadURL(url);
  lotWindows.set(url, w);
  w.on('closed', () => lotWindows.delete(url));
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

app.whenReady().then(() => {
  engine = new Engine(process.env.CATAWATCH_DATA || app.getPath('userData'));

  ipcMain.handle('snapshot', () => engine.snapshot());
  ipcMain.handle('lot:get', (_e, id, refresh) => engine.getLot(id, { refresh }));
  ipcMain.handle('lot:watch', (_e, id, on) => engine.setWatch(id, on));
  ipcMain.handle('lot:open', (_e, url) => openLotWindow(url));
  ipcMain.handle('ext:open', (_e, url) => { if (ALLOWED_EXTERNAL.test(url)) shell.openExternal(url); });
  ipcMain.handle('settings:set', (_e, patch) => { engine.setSettings(patch); return engine.settings; });
  ipcMain.handle('refresh', () => engine.sweep().catch((e) => String(e.message)));
  ipcMain.handle('match:search', (_e, id, q) => engine.searchMatches(id, q));
  ipcMain.handle('match:set', (_e, id, ov) => engine.setOverride(id, ov));
  ipcMain.handle('condition:set', (_e, id, key) => engine.setCondition(id, key));
  ipcMain.handle('results', () => engine.getResults());

  engine.on('patch', (p) => send('patch', p));
  engine.on('status', (s) => send('status', s));
  engine.on('lot', (id) => send('lot-updated', id));
  engine.on('notify', (n) => {
    if (!Notification.isSupported()) return;
    const note = new Notification({ title: n.title, body: n.body, silent: !engine.settings.sound, urgency: n.urgent ? 'critical' : 'normal' });
    note.on('click', () => {
      if (!win) createWindow();
      if (win.isMinimized()) win.restore();
      win.show(); win.focus();
      send('focus-lot', n.lotId);
    });
    note.show();
  });

  createWindow();
  engine.start();

  // Dev hook: CATAWATCH_SNAP=out.png [CATAWATCH_SNAP_DELAY=ms] [CATAWATCH_EVAL=js] captures the window and quits.
  if (process.env.CATAWATCH_SNAP) {
    setTimeout(async () => {
      try {
        if (process.env.CATAWATCH_EVAL) { await win.webContents.executeJavaScript(process.env.CATAWATCH_EVAL, true); await new Promise((r) => setTimeout(r, Number(process.env.CATAWATCH_EVAL_WAIT || 4000))); }
        const img = await win.webContents.capturePage();
        require('fs').writeFileSync(process.env.CATAWATCH_SNAP, img.toPNG());
      } catch (e) { console.error('snap failed', e); }
      if (!process.env.CATAWATCH_KEEP) app.quit();
    }, Number(process.env.CATAWATCH_SNAP_DELAY || 15000));
  }

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('before-quit', () => { if (engine) engine.stop(); });
app.on('window-all-closed', () => { app.quit(); });
