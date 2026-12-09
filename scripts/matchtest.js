// Offline matcher check against a selftest data dir: node scripts/matchtest.js <dir>
const path = require('path');
const { TtlCache, JsonStore } = require('../main/store');
const { TcgDex } = require('../main/pricing/tcgdex');
const { Sealed } = require('../main/pricing/sealed');
const { parseLot } = require('../main/parse');
(async () => {
  const dir = process.argv[2];
  const cache = new TtlCache(dir, 'pricecache');
  const t = new TcgDex(cache); await t.load();
  const s = new Sealed(cache); await s.loadCardmarket();
  const lots = Object.values(new JsonStore(dir, 'lots', {}).data);
  const stats = {};
  const lines = [];
  for (const lot of lots) {
    const p = parseLot(lot, lot.kind);
    const st = stats[lot.kind] = stats[lot.kind] || { n: 0, matched: 0, hi: 0 };
    st.n++;
    if (lot.kind === 'sealed') {
      const m = await s.cardmarket(lot.title);
      if (m) { st.matched++; if (m.score > 10) st.hi++; }
      lines.push(`[S] q${p.quantity} ${lot.title.slice(0, 90)} => ${m ? m.name + ' €' + (m.trend || m.avg) : '-'}`);
    } else {
      const m = t.match(lot.title, p);
      if (m) { st.matched++; if (m.confidence >= 0.6) st.hi++; }
      lines.push(`[${lot.kind[0].toUpperCase()}] ${lot.title.slice(0, 90)} => ${m ? `${m.name} #${m.number} ${m.setName} (${m.confidence})` : '-'} ${p.grader ? p.grader + ' ' + p.grade : ''}`);
    }
  }
  console.log(JSON.stringify(stats));
  const want = process.argv[3] || '';
  const sel = lines.filter((l) => l.startsWith(want));
  for (let i = 0; i < sel.length; i += Math.ceil(sel.length / 45)) console.log(sel[i]);
})();
