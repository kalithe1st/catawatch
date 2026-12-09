// iPhone entry point: runs the desktop engine inside the app's web view and gives the
// desktop UI the same window.api it has in Electron.
import { call, onNative } from './native.js';
import { preload, flushPending } from './shims/fs.js';
import { Engine } from '../../main/engine.js';

const MIN = 60 * 1000;
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const subs = { patch: new Set(), status: new Set(), lot: new Set(), focus: new Set() };
const sub = (name) => (fn) => { subs[name].add(fn); return () => subs[name].delete(fn); };
const fire = (name, payload) => { for (const fn of subs[name]) { try { fn(payload); } catch (e) { console.warn(e); } } };

let engine = null;
const ready = (async () => {
  let files = {};
  try { files = await call('readAll'); } catch (e) { console.warn('readAll failed', e); }
  preload(files);
  engine = new Engine('data');
  engine.on('patch', (p) => { fire('patch', clone(p)); if (p.some((x) => x.watched)) syncEndingAlerts(); });
  engine.on('status', (s) => fire('status', clone(s)));
  engine.on('lot', (id) => fire('lot', id));
  engine.on('notify', (n) => {
    if (n.kind === 'ending') return; // ending alerts are scheduled natively (fire even when the app is closed)
    call('notify', { id: 'deal-' + n.lotId + '-' + Date.now(), title: n.title, body: n.body, lotId: String(n.lotId), sound: !!engine.settings.sound }).catch(() => {});
  });
  engine.start();
  syncEndingAlerts();
  return engine;
})();

// ---------- ending-soon alerts as scheduled local notifications ----------
let syncTimer = null;
function syncEndingAlerts() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (!engine) return;
    const s = engine.settings;
    const now = Date.now();
    const items = [];
    if (s.notifyEnding) {
      for (const id of engine.watch) {
        const lot = engine.lots[id];
        if (!lot || lot.closed || !lot.end) continue;
        for (const m of s.endingMinutes || []) {
          const at = lot.end - m * MIN;
          if (at <= now + 5000) continue;
          const d = lot.deal || {};
          items.push({
            id: `end-${id}-${m}`, at, lotId: String(id),
            title: `⏱ ${m} min left on a watched lot`,
            body: `${lot.title}${d.maxBid != null ? `\nBid up to €${d.maxBid}` : ''}`,
            sound: !!s.sound,
          });
        }
      }
    }
    items.sort((a, b) => a.at - b.at);
    call('schedule', { items: items.slice(0, 60) }).catch(() => {}); // iOS keeps at most 64 pending
  }, 800);
}

// ---------- window.api (same surface as the Electron preload) ----------
const use = (fn) => async (...a) => clone(fn(await ready, ...a));
window.api = {
  snapshot: use((e) => e.snapshot()),
  getLot: use((e, id, refresh) => e.getLot(id, { refresh })),
  watch: use((e, id, on) => { e.setWatch(id, on); syncEndingAlerts(); if (on) call('askNotify').catch(() => {}); }),
  openLot: (url) => call('openLot', { url }),
  openExternal: (url) => call('open', { url }),
  setSettings: use((e, patch) => { e.setSettings(patch); syncEndingAlerts(); return e.settings; }),
  refresh: async () => { const e = await ready; return e.sweep().catch((err) => String(err.message)); },
  searchMatch: use((e, id, q) => e.searchMatches(id, q)),
  setMatch: use((e, id, ov) => e.setOverride(id, ov)),
  setCondition: use((e, id, key) => e.setCondition(id, key)),
  results: use((e) => e.getResults()),
  onPatch: sub('patch'),
  onStatus: sub('status'),
  onLotUpdated: sub('lot'),
  onFocusLot: sub('focus'),
};

// ---------- app lifecycle from the native side ----------
async function flushAll() {
  const e = engine;
  if (e) {
    for (const s of [e.settingsStore, e.lotsStore, e.watchStore, e.overrides, e.conditions, e.alerted, e.results]) s.flush();
    e.cache.flush();
  }
  await flushPending();
}
onNative('focus', (lotId) => fire('focus', isNaN(+lotId) ? lotId : +lotId));
onNative('background', () => { flushAll(); syncEndingAlerts(); });
onNative('foreground', async () => {
  const e = await ready;
  for (const id of Object.keys(e.lots)) e.bidDue.set(+id || id, 0);
  const last = e.status.lastSweep ? Date.parse(e.status.lastSweep) || e.status.lastSweep : 0;
  if (!last || Date.now() - last > 2 * MIN) e.sweep().catch(() => {});
});
// Background App Refresh: iOS wakes the app for ~30 s now and then.
onNative('bgRefresh', async (token) => {
  try {
    const e = await ready;
    await Promise.race([e.sweep(), new Promise((r) => setTimeout(r, 18000))]);
    await new Promise((r) => setTimeout(r, 5000)); // let pricing of new lots catch up
    e._alertTick();
    syncEndingAlerts();
    await flushAll();
  } catch (err) { console.warn('bg refresh', err); }
  call('bgDone', { token }).catch(() => {});
});

// Start the UI (the same renderer as the desktop app), then tell the app we're listening.
import('../../renderer/app.js');
call('ready').catch(() => {});
