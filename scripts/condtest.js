// Condition check on live lots: `npx electron scripts/condtest.js <dataDir> [seconds]`
const { app } = require('electron');
const { Engine } = require('../main/engine');
app.whenReady().then(() => {
  const e = new Engine(process.argv[2]);
  e.start();
  setTimeout(() => {
    const raw = Object.values(e.lots).filter((l) => l.kind === 'raw' && l.parsed && l.parsed.cond);
    const by = {};
    for (const l of raw) by[l.parsed.cond.key] = (by[l.parsed.cond.key] || 0) + 1;
    const fromDesc = raw.filter((l) => l.parsed.cond.source === 'description');
    console.log(`raw ${raw.length} | with details ${raw.filter((l) => l.details).length} | by condition ${JSON.stringify(by)} | downgraded by description ${fromDesc.length} | damaged ${raw.filter((l) => l.deal && l.deal.damaged).length} | raw deals ${raw.filter((l) => l.deal && l.deal.isDeal).length}`);
    for (const l of fromDesc.slice(0, 25)) console.log(` - [${l.parsed.cond.stated} -> ${l.parsed.cond.short}] ${l.title.slice(0, 60)} :: ${l.parsed.cond.issues.map((i) => i.issue + ' «' + i.snippet.slice(0, 90) + '»').join(' | ')}`);
    const lug = raw.filter((l) => /Lugia 105/.test(l.title));
    for (const l of lug) console.log('LUGIA', l.id, l.parsed.cond.label, l.parsed.cond.mult, 'ref', l.deal && l.deal.ref, 'nm', l.deal && l.deal.refNm, 'isDeal', l.deal && l.deal.isDeal, 'damaged', l.deal && l.deal.damaged);
    e.stop(); app.quit();
  }, (Number(process.argv[3]) || 60) * 1000);
});
app.on('window-all-closed', () => {});
