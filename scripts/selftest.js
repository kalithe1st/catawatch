// Headless backend check: `npx electron scripts/selftest.js [seconds]`
const { app } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { Engine } = require('../main/engine');
app.whenReady().then(async () => {
  const dir = path.join(os.tmpdir(), 'catawatch-selftest');
  fs.mkdirSync(dir, { recursive: true });
  const e = new Engine(dir);
  e.on('notify', (n) => console.log('NOTIFY', n.title));
  e.start();
  const secs = Number(process.argv[process.argv.length - 1]) || 90;
  const t0 = Date.now();
  const iv = setInterval(() => console.log(`[${Math.round((Date.now()-t0)/1000)}s]`, JSON.stringify({ ...e.status, error: e.status.error && e.status.error.slice(0, 120) })), 10000);
  setTimeout(() => {
    clearInterval(iv);
    const lots = Object.values(e.lots);
    const by = (k) => lots.filter((l) => l.kind === k);
    for (const k of ['raw', 'graded', 'sealed']) {
      const L = by(k);
      console.log(`\n== ${k}: ${L.length} lots, matched ${L.filter((l) => l.match).length}, priced ${L.filter((l) => l.deal && l.deal.ref).length}, details ${L.filter((l) => l.details).length}, deals ${L.filter((l) => l.deal && l.deal.isDeal).length}`);
      for (const l of L.filter((l) => l.deal && l.deal.ref).sort((a, b) => a.end - b.end).slice(0, 8)) {
        console.log(` - ${l.title.slice(0, 80)} | ${l.subtitle} | bid €${l.bid} | ${l.match ? `${l.match.name} #${l.match.number} ${l.match.setName} (${l.match.confidence})` : '-'} | ref €${l.deal.ref} ${l.deal.refLabel} | disc ${l.deal.discount}% max €${l.deal.maxBid}`);
      }
      for (const l of L.filter((l) => !l.match).slice(0, 6)) console.log(`   UNMATCHED: ${l.title} | ${l.subtitle}`);
    }
    e.stop();
    app.quit();
  }, secs * 1000);
});
app.on('window-all-closed', () => {});
