import { html, render, useState, useEffect, useMemo, useRef, useCallback, Icon, Money, TimeLeft, Conf, eur, ago, startTicker, kindIcon, kindLabel, fmtLeft } from './lib.js';
import { Detail } from './detail.js';
import { Settings } from './settings.js';

const api = window.api;
const MIN = 60e3, HOUR = 60 * MIN;

// ---------- global lot store (outside React for speed) ----------
const store = { lots: new Map(), listeners: new Set(), version: 0 };
let pending = false;
function bump() {
  if (pending) return;
  pending = true;
  setTimeout(() => { pending = false; store.version++; for (const l of store.listeners) l(store.version); }, 250);
}
function useStoreVersion() {
  const [v, setV] = useState(0);
  useEffect(() => { store.listeners.add(setV); return () => store.listeners.delete(setV); }, []);
  return v;
}

const WINDOWS = [['1h', HOUR], ['6h', 6 * HOUR], ['24h', 24 * HOUR], ['3d', 72 * HOUR], ['all', Infinity]];
const SORTS = [
  ['score', 'Best deal'], ['ending', 'Ending soonest'], ['discount', 'Biggest discount'], ['profit', 'Biggest € margin'],
  ['market', 'Highest market value'], ['bid_asc', 'Lowest bid'], ['bid_desc', 'Highest bid'], ['new', 'Newest listed'],
];
const COND_RANK = { m: 0, nm: 1, ex: 2, gd: 3, lp: 4, pl: 5, poor: 6 };
const GRADERS = ['PSA', 'BGS', 'CGC', 'SGC', 'ACE', 'TAG', 'GG', 'AP'];

const DEFAULT_FILTERS = {
  q: '', window: 'all', sort: 'score', kinds: { raw: true, graded: true, sealed: true },
  minDiscount: '', minBid: '', maxBid: '', minMarket: '', graders: [], minGrade: '', minConf: 0,
  hideReserve: true, onlyPriced: false, freeShip: false, dealsOnly: false, hasBids: 'any', minCond: 'any',
};
const VIEW_DEFAULTS = {
  deals: { dealsOnly: true, sort: 'score', window: 'all' },
  browse: { dealsOnly: false, sort: 'ending', window: 'all' },
  watch: { dealsOnly: false, sort: 'ending', window: 'all' },
};

function loadFilters() {
  try { const f = JSON.parse(localStorage.getItem('filters') || 'null'); if (f) return f; } catch {}
  return { deals: { ...DEFAULT_FILTERS, ...VIEW_DEFAULTS.deals }, browse: { ...DEFAULT_FILTERS, ...VIEW_DEFAULTS.browse }, watch: { ...DEFAULT_FILTERS, ...VIEW_DEFAULTS.watch } };
}

function applyFilters(list, f, view) {
  const now = Date.now();
  const win = (WINDOWS.find((w) => w[0] === f.window) || WINDOWS[4])[1];
  const q = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const minD = num(f.minDiscount), minB = num(f.minBid), maxB = num(f.maxBid), minM = num(f.minMarket), minG = num(f.minGrade);
  const out = [];
  for (const l of list) {
    if (view === 'watch') { if (!l.watched) continue; }
    else if (l.closed) continue;
    const left = (l.end || 0) - now;
    if (view !== 'watch' && left <= 0 && l.end) continue;
    if (left > win) continue;
    if (!f.kinds[l.kind]) continue;
    if (f.dealsOnly && !l.isDeal) continue;
    if (f.onlyPriced && l.ref == null) continue;
    if (f.hideReserve && l.reserveBlocked) continue;
    if (f.freeShip && !l.freeShipping) continue;
    if (f.hasBids === 'yes' && !l.hasBids) continue;
    if (f.hasBids === 'no' && l.hasBids) continue;
    if (f.minCond && f.minCond !== 'any' && l.kind === 'raw' && l.cond && COND_RANK[l.cond.key] > COND_RANK[f.minCond]) continue;
    if (minD != null && !(l.discount >= minD)) continue;
    if (minB != null && !(l.bid >= minB)) continue;
    if (maxB != null && !(l.bid <= maxB)) continue;
    if (minM != null && !(l.ref >= minM)) continue;
    if (f.minConf && !((l.confidence || 0) * 100 >= f.minConf)) continue;
    if (f.graders.length && l.kind === 'graded' && !f.graders.includes(l.grader)) continue;
    if (minG != null && l.kind === 'graded' && !(l.grade >= minG)) continue;
    if (q.length) {
      const hay = `${l.title} ${l.subtitle} ${l.matchName || ''} ${l.matchSet || ''} ${l.grader || ''} ${l.seller || ''}`.toLowerCase();
      if (!q.every((t) => hay.includes(t))) continue;
    }
    out.push(l);
  }
  const by = {
    score: (a, b) => (b.isDeal - a.isDeal) || ((b.score ?? -1e9) - (a.score ?? -1e9)) || (a.end - b.end),
    ending: (a, b) => (a.end || 9e15) - (b.end || 9e15),
    discount: (a, b) => (b.discount ?? -1e9) - (a.discount ?? -1e9),
    profit: (a, b) => (b.profit ?? -1e9) - (a.profit ?? -1e9),
    market: (a, b) => (b.ref ?? -1) - (a.ref ?? -1),
    bid_asc: (a, b) => (a.bid || 0) - (b.bid || 0),
    bid_desc: (a, b) => (b.bid || 0) - (a.bid || 0),
    new: (a, b) => (b.firstSeen || 0) - (a.firstSeen || 0),
  }[f.sort] || ((a, b) => a.end - b.end);
  return out.sort(by);
}

// ---------- hero ----------
function Gauge({ value }) {
  // value 0..60 (% discount) mapped across the arc
  const v = Math.max(0, Math.min(1, (value || 0) / 60));
  const ang = Math.PI * (1 - v);
  const cx = 105, cy = 110, r = 92;
  const nx = cx + Math.cos(ang) * (r - 4), ny = cy - Math.sin(ang) * (r - 4);
  const arc = (from, to, rr) => { const a0 = Math.PI * (1 - from), a1 = Math.PI * (1 - to); return `M${cx + Math.cos(a0) * rr},${cy - Math.sin(a0) * rr} A${rr},${rr} 0 0 1 ${cx + Math.cos(a1) * rr},${cy - Math.sin(a1) * rr}`; };
  return html`<div class="gauge">
    <svg viewBox="0 0 210 120">
      <path d=${arc(0, 1, r)} stroke="rgba(18,18,18,.08)" stroke-width="16" fill="none" />
      <path d=${arc(0, 1, r + 8)} stroke="rgba(18,18,18,.25)" stroke-width="1" fill="none" stroke-dasharray="1 5" />
      ${v > 0.01 && html`<path d=${arc(0, v, r)} stroke="#121212" stroke-width="2.2" fill="none" />`}
      <line x1=${cx} y1=${cy} x2=${nx} y2=${ny} stroke="#121212" stroke-width="1.2" />
      <circle cx=${nx} cy=${ny} r="3" fill="#121212" />
      <circle cx=${cx} cy=${cy} r="2.4" fill="#121212" />
    </svg>
    <div class="g-lbl"><b>${value != null ? Math.round(value) + '%' : '—'}</b><br />avg. under market</div>
  </div>`;
}

function Bars({ ratio, n = 8 }) {
  const lit = Math.max(1, Math.min(n, Math.round((ratio || 0) * n)));
  return html`<span class="bars">${Array.from({ length: n }, (_, i) => html`<i class=${i < lit ? '' : 'dim'} style=${`height:${8 + ((i * 37) % 17)}px`}></i>`)}</span>`;
}

function Tile({ lot, hl, onOpen }) {
  if (!lot) return html`<div class="tile empty"><div class="top"><span class="ring">${Icon.flame}</span></div><div class="t-name">Waiting for deals…</div><div class="bottom"><span class="pct">—</span></div></div>`;
  return html`<button class="tile ${hl ? 'hl' : ''}" onClick=${() => onOpen(lot.id)}>
    ${hl && html`<div class="bgimg" style=${`background-image:url('${lot.thumb}')`}></div>`}
    <div class="top">
      <span class="ring">${lot.thumb ? html`<img src=${lot.thumb} loading="lazy" />` : kindIcon(lot.kind)}</span>
      <span class="go ${hl ? 'light' : ''}">${Icon.arrow}</span>
    </div>
    <div class="t-name">${lot.matchName || lot.title}${lot.kind === 'graded' && lot.grader ? ` · ${lot.grader} ${lot.grade}` : ''}</div>
    <div class="t-sub"><span class="tl" data-end=${lot.end}><span class="t" dangerouslySetInnerHTML=${{ __html: fmtLeft(lot.end - Date.now()) }}></span></span> · bid ${eur(lot.bid)}</div>
    <div class="bottom">
      <span class="pct">${lot.discount != null ? Math.round(lot.discount) : '—'}<small>% under</small></span>
      <${Bars} ratio=${lot.ref ? lot.cost / lot.ref : 0} />
    </div>
  </button>`;
}

function Hero({ lots, settings, status, heroKind, setHeroKind, onOpen, view, setView, counts, onSettings, onRefresh, notifOn, toggleNotif }) {
  const now = Date.now();
  const winH = settings ? settings.dealAlertWindowH : 6;
  const pool = lots.filter((l) => !l.closed && l.end > now && (heroKind === 'all' || l.kind === heroKind));
  const deals = pool.filter((l) => l.isDeal);
  const soon = deals.filter((l) => l.end - now <= winH * HOUR);
  const avgDisc = soon.length ? soon.reduce((a, l) => a + l.discount, 0) / soon.length : (deals.length ? deals.reduce((a, l) => a + l.discount, 0) / deals.length : null);
  const profit = soon.reduce((a, l) => a + Math.max(0, l.profit || 0), 0);
  const watched = lots.filter((l) => l.watched && !l.closed && l.end > now).sort((a, b) => a.end - b.end);
  const tiles = [...pool].filter((l) => l.ref && l.discount > 0 && l.confidence >= 0.6 && !l.reserveBlocked && !l.suspect)
    .sort((a, b) => (b.isDeal - a.isDeal) || ((a.end - now < 24 * HOUR ? 0 : 1) - (b.end - now < 24 * HOUR ? 0 : 1)) || (b.score - a.score)).slice(0, 6);
  const busy = status.sweeping || status.queue > 0;
  return html`<section class="hero">
    <div class="blob"><i class="b4"></i><i class="b1"></i><i class="b2"></i><i class="b3"></i></div>
    <div class="topbar">
      <div class="brand">
        <button class="ibtn" onClick=${onSettings} title="Settings">${Icon.menu}</button>
        <span class="logo">${Icon.gavel}</span>
        <span class="name"><b>cata</b>watch</span>
      </div>
      <nav class="tabs">
        ${[['deals', 'Deals', counts.deals], ['browse', 'Browse', counts.open], ['watch', 'Watchlist', counts.watch], ['results', 'Results', null]].map(([k, l, c]) => html`<button class="pill ${view === k ? 'on' : ''}" onClick=${() => setView(k)}>${l}${c != null ? html`<span class="count">${c}</span>` : ''}</button>`)}
      </nav>
      <div class="right">
        <button class="ibtn ${busy ? '' : ''}" onClick=${onRefresh} title="Rescan Catawiki now">${Icon.refresh}</button>
        <button class="ibtn ${notifOn ? '' : 'on'}" onClick=${toggleNotif} title=${notifOn ? 'Notifications on' : 'Notifications muted'}>${notifOn ? Icon.bell : Icon.bellOff}</button>
        <button class="ibtn" onClick=${onSettings} title="Settings">${Icon.gear}</button>
        <div class="status" title=${status.error || ''}>
          <span class="dot ${status.phase === 'error' ? 'err' : busy ? 'busy' : ''}"></span>
          <span class="txt"><b>${status.phase === 'error' ? 'Connection issue' : status.sweeping ? 'Scanning…' : 'Live'} · ${status.lots.toLocaleString()} lots</b><span>${status.progress || (status.queue ? `pricing ${status.queue} · ` : '') + 'bids ' + ago(status.lastBids)}</span></span>
        </div>
      </div>
    </div>

    <div class="hero-grid">
      <div>
        <h1>Deal Radar</h1>
        <div class="chips">
          ${[['all', 'All'], ['raw', 'Raw cards'], ['graded', 'Graded'], ['sealed', 'Sealed']].map(([k, l]) => html`<button class="pill ${heroKind === k ? 'on' : ''}" onClick=${() => setHeroKind(k)}>${l}</button>`)}
        </div>
        <div class="score">
          <div>
            <div class="delta"><b>${deals.length}</b> deals live in total</div>
            <div class="big"><span class="n">${soon.length}</span><span class="lbl">Deals ending<br />within ${winH}h</span></div>
          </div>
          <${Gauge} value=${avgDisc} />
        </div>
        <div class="mini-cards">
          <div class="mcard">
            <div class="top"><span class="ring">${Icon.wallet}</span><button class="go" onClick=${() => setView('deals')}>${Icon.arrow}</button></div>
            <div class="bottom"><span class="lbl2">Potential<br />margin</span><${Money} v=${Math.round(profit)} /></div>
          </div>
          <div class="mcard">
            <div class="top"><span class="ring">${Icon.eye}</span>${watched.length && watched[0].end - now < 15 * MIN ? html`<span class="alert-dot">!</span>` : ''}<button class="go" onClick=${() => setView('watch')}>${Icon.arrow}</button></div>
            <div class="bottom"><span class="lbl2">Watchlist<br /><span class="tl" style="font-size:11px">${watched.length ? html`next <span data-end=${watched[0].end}><span class="t" dangerouslySetInnerHTML=${{ __html: fmtLeft(watched[0].end - now) }}></span></span>` : 'nothing watched'}</span></span><span class="money">${watched.length}</span></div>
          </div>
        </div>
      </div>
      <div class="tiles">
        ${Array.from({ length: 6 }, (_, i) => html`<${Tile} lot=${tiles[i]} hl=${i === 0} onOpen=${onOpen} />`)}
      </div>
    </div>
  </section>`;
}

// ---------- lot card ----------
const COND_SEV = { m: 'ok', nm: 'ok', ex: 'mid', gd: 'mid', lp: 'mid', pl: 'bad', poor: 'bad' };
function CondTag({ c }) {
  const fromDesc = c.source === 'description';
  const tip = fromDesc ? `Listed better, but the description mentions: ${c.issues.join(', ')}` : c.source === 'manual' ? 'Condition set by you' : c.source === 'assumed' ? 'No condition stated: assumed Near Mint' : `Listed as ${c.label}`;
  return html`<span class="tag cond ${COND_SEV[c.key]}" title=${tip + (c.key === 'pl' || c.key === 'poor' ? '. Excluded from deals.' : '')}>${fromDesc ? '⚠ ' : ''}${c.short}${c.mult < 1 ? ` ×${c.mult}` : ''}</span>`;
}
function LotCard({ l, onOpen, onWatch }) {
  const discCls = l.discount == null ? 'na' : l.discount >= 0 ? 'pos' : 'neg';
  return html`<div class="lot k-${l.kind} ${l.isDeal ? 'deal' : ''} ${l.closed ? 'closed' : ''}" onClick=${() => onOpen(l.id)}>
    <div class="media">
      <div class="thumb">
        ${l.thumb && html`<img src=${l.thumb} loading="lazy" decoding="async" />`}
        ${l.matchThumb && l.kind !== 'sealed' && html`<div class="ref" title="Matched card"><img src=${l.matchThumb} loading="lazy" /></div>`}
      </div>
      <div class="info">
        <div class="head">
          <span style="display:flex;gap:4px;flex-wrap:wrap">
            <span class="tag">${kindLabel[l.kind]}${l.qty > 1 ? ` ×${l.qty}` : ''}</span>
            ${l.kind === 'raw' && l.cond && html`<${CondTag} c=${l.cond} />`}
          </span>
          ${l.isDeal ? html`<span class="tag dealtag">Deal</span>` : l.suspect ? html`<span class="tag warn" title="Huge discount close to the end: usually a wrong match, empty box or proxy. Check before bidding.">Too good? Check</span>` : l.reserveBlocked ? html`<span class="tag warn">Reserve not met</span>` : l.kind === 'graded' && l.grader ? html`<span class="tag grade">${l.grader} ${l.grade ?? ''}</span>` : ''}
        </div>
        <div class="title">${l.title}</div>
        ${l.matchName ? html`<div class="match"><${Conf} v=${l.confidence} /><span>${l.matchName}${l.matchNumber ? ' #' + l.matchNumber : ''} · ${l.matchSet || ''}</span></div>` : html`<div class="match"><span>${l.priced ? '' : 'No market match yet'}</span></div>`}
      </div>
    </div>
    <div class="stats">
      <div class="stat"><label>Current bid</label><div class="v"><small>€</small>${(l.bid || 0).toLocaleString('en-US')}</div></div>
      <div class="stat"><label>${l.kind === 'graded' ? 'Graded value' : l.kind === 'raw' && l.cond && l.cond.mult < 1 ? `Market · ${l.cond.short}` : 'Market'}</label><div class="v">${l.ref != null ? html`<small>€</small>${Math.round(l.ref).toLocaleString('en-US')}` : '—'}</div></div>
      <div class="stat"><label>Total w/ fees</label><div class="v" style="font-size:16px"><small>€</small>${Math.round(l.cost || 0).toLocaleString('en-US')}</div></div>
      <div class="stat"><label>vs market</label><span class="disc ${discCls}">${l.discount == null ? 'n/a' : (l.discount >= 0 ? '−' : '+') + Math.abs(Math.round(l.discount)) + '%'}</span></div>
    </div>
    <div class="foot">
      <${TimeLeft} end=${l.end} />
      ${l.maxBid != null && l.ref ? html`<span class="maxbid">bid up to <b>${eur(l.maxBid, 0)}</b></span>` : html`<span></span>`}
      <button class="star ${l.watched ? 'on' : ''}" title=${l.watched ? 'Remove from watchlist' : 'Watch (ending alerts)'} onClick=${(e) => { e.stopPropagation(); onWatch(l.id, !l.watched); }}>${l.watched ? Icon.starFill : Icon.star}</button>
    </div>
  </div>`;
}

function Grid({ items, onOpen, onWatch, loading }) {
  const [limit, setLimit] = useState(60);
  const sentinel = useRef(null);
  useEffect(() => { setLimit(60); }, [items.length === 0]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) setLimit((n) => n + 60); }, { rootMargin: '900px' });
    io.observe(el);
    return () => io.disconnect();
  }, [sentinel.current]);
  if (loading && !items.length) return html`<div class="grid">${Array.from({ length: 8 }, () => html`<div class="skeleton"></div>`)}</div>`;
  if (!items.length) return html`<div class="empty-state"><b>Nothing here (yet)</b>Try widening the filters or the time window.</div>`;
  return html`<div class="grid">${items.slice(0, limit).map((l) => html`<${LotCard} key=${l.id} l=${l} onOpen=${onOpen} onWatch=${onWatch} />`)}</div><div class="more" ref=${sentinel}></div>`;
}

// ---------- filters ----------
function Toggle({ on, onChange, children }) {
  return html`<span class="toggle ${on ? 'on' : ''}" onClick=${() => onChange(!on)}><span class="sw"></span>${children}</span>`;
}

function Filters({ f, set }) {
  const upd = (k) => (e) => set({ ...f, [k]: e.target.value });
  return html`<div class="filters">
    <div class="fgroup"><label>Type</label><div class="row">
      ${['raw', 'graded', 'sealed'].map((k) => html`<button class="dpill ${f.kinds[k] ? 'on' : ''}" onClick=${() => set({ ...f, kinds: { ...f.kinds, [k]: !f.kinds[k] } })}>${kindLabel[k]}</button>`)}
    </div></div>
    <div class="fgroup"><label>Current bid (€)</label><div class="row"><input class="num" placeholder="min" value=${f.minBid} onInput=${upd('minBid')} /><input class="num" placeholder="max" value=${f.maxBid} onInput=${upd('maxBid')} /></div></div>
    <div class="fgroup"><label>Min market value (€)</label><div class="row"><input class="num" placeholder="any" value=${f.minMarket} onInput=${upd('minMarket')} /></div></div>
    <div class="fgroup"><label>Min % under market</label><div class="row"><input class="num" placeholder="any" value=${f.minDiscount} onInput=${upd('minDiscount')} /></div></div>
    <div class="fgroup"><label>Grading company</label><div class="row">
      ${GRADERS.map((g) => html`<button class="dpill ${f.graders.includes(g) ? 'on' : ''}" onClick=${() => set({ ...f, graders: f.graders.includes(g) ? f.graders.filter((x) => x !== g) : [...f.graders, g] })}>${g}</button>`)}
    </div></div>
    <div class="fgroup"><label>Min grade</label><div class="row"><input class="num" placeholder="any" value=${f.minGrade} onInput=${upd('minGrade')} /></div></div>
    <div class="fgroup"><label>Match confidence ≥ ${f.minConf}%</label><div class="row"><input type="range" min="0" max="100" step="5" value=${f.minConf} onInput=${(e) => set({ ...f, minConf: Number(e.target.value) })} /></div></div>
    <div class="fgroup"><label>Raw card condition (incl. description check)</label><div class="row">${[['any', 'Any'], ['nm', 'NM or better'], ['ex', 'EX+'], ['gd', 'GD+'], ['lp', 'LP+']].map(([k, l]) => html`<button class="dpill ${(f.minCond || 'any') === k ? 'on' : ''}" onClick=${() => set({ ...f, minCond: k })}>${l}</button>`)}</div></div>
    <div class="fgroup"><label>Bids</label><div class="row">${[['any', 'Any'], ['no', 'No bids yet'], ['yes', 'Has bids']].map(([k, l]) => html`<button class="dpill ${f.hasBids === k ? 'on' : ''}" onClick=${() => set({ ...f, hasBids: k })}>${l}</button>`)}</div></div>
    <div class="fgroup"><label>Options</label><div class="row" style="gap:16px">
      <${Toggle} on=${f.dealsOnly} onChange=${(v) => set({ ...f, dealsOnly: v })}>Deals only<//>
      <${Toggle} on=${f.onlyPriced} onChange=${(v) => set({ ...f, onlyPriced: v })}>Has market price<//>
      <${Toggle} on=${f.hideReserve} onChange=${(v) => set({ ...f, hideReserve: v })}>Hide reserve not met<//>
      <${Toggle} on=${f.freeShip} onChange=${(v) => set({ ...f, freeShip: v })}>Free shipping<//>
    </div></div>
    <div class="fgroup"><label> </label><div class="row"><button class="dpill" onClick=${() => set({ ...DEFAULT_FILTERS, sort: f.sort, window: f.window })}>Reset filters</button></div></div>
  </div>`;
}

// ---------- results ----------
function Results({ onOpen }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { api.results().then(setRows); const t = setInterval(() => api.results().then(setRows), 30000); return () => clearInterval(t); }, []);
  const list = (rows || []).filter((r) => !q || `${r.title} ${r.matchName || ''}`.toLowerCase().includes(q.toLowerCase()));
  return html`<div>
    <div class="phead"><div class="phead-row"><h2>Closed auctions</h2><span class="cnt">${list.length}<small>results recorded</small></span><span class="spacer"></span>
      <div class="search">${Icon.search}<input placeholder="Search results…" value=${q} onInput=${(e) => setQ(e.target.value)} /></div></div></div>
    ${!rows ? html`<div class="loading-line"></div>` : !list.length ? html`<div class="empty-state"><b>No closed auctions yet</b>Final prices are recorded here as auctions close while CataWatch is running.</div>` : html`
    <table class="rtable"><thead><tr><th></th><th>Lot</th><th>Final bid</th><th>Market</th><th>Final vs market</th><th>Status</th><th>Closed</th></tr></thead><tbody>
      ${list.slice(0, 600).map((r) => html`<tr>
        <td>${r.thumb && html`<img src=${r.thumb} loading="lazy" />`}</td>
        <td class="t"><a style="color:#fff;text-decoration:none;cursor:pointer" onClick=${() => api.openLot(r.url)}>${r.title}</a><div style="font-size:11px;color:rgba(255,255,255,.5)">${r.matchName || ''}${r.grader ? ` · ${r.grader} ${r.grade}` : ''}</div></td>
        <td>${eur(r.bid)}</td><td>${r.ref ? eur(r.ref) : '—'}</td>
        <td>${r.ref ? html`<span class="disc ${r.bid <= r.ref ? 'pos' : 'neg'}">${Math.round((r.bid / r.ref) * 100)}%</span>` : '—'}</td>
        <td>${r.sold ? 'Sold' : r.reserveMet === false ? 'Reserve not met' : 'No bids'}</td>
        <td>${r.end ? new Date(r.end).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</td>
      </tr>`)}
    </tbody></table>`}
  </div>`;
}

// ---------- app ----------
function App() {
  const version = useStoreVersion();
  const [status, setStatus] = useState({ phase: 'starting', lots: 0, queue: 0 });
  const [settings, setSettingsState] = useState(null);
  const [view, setView] = useState(localStorage.getItem('view') || 'deals');
  const [heroKind, setHeroKind] = useState('all');
  const [filtersByView, setFiltersByView] = useState(loadFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const scroller = useRef(null);
  const panel = useRef(null);

  useEffect(() => {
    api.snapshot().then((s) => {
      for (const l of s.lots) store.lots.set(l.id, l);
      setSettingsState(s.settings); setStatus(s.status); setLoaded(true); bump();
    });
    const offs = [
      api.onPatch((patch) => { for (const p of patch) { if (p.removed) store.lots.delete(p.id); else store.lots.set(p.id, p); } bump(); }),
      api.onStatus((s) => setStatus({ ...s })),
      api.onFocusLot((id) => setOpenId(id)),
    ];
    const t = startTicker();
    const onKey = (e) => { if (e.key === 'Escape') { setOpenId(null); setShowSettings(false); } };
    window.addEventListener('keydown', onKey);
    return () => { offs.forEach((o) => o()); clearInterval(t); window.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => { localStorage.setItem('view', view); }, [view]);
  useEffect(() => { localStorage.setItem('filters', JSON.stringify(filtersByView)); }, [filtersByView]);

  const lots = useMemo(() => [...store.lots.values()], [version]);
  const fview = view === 'results' ? 'browse' : view;
  const f = filtersByView[fview];
  const setF = useCallback((nf) => setFiltersByView((all) => ({ ...all, [fview]: nf })), [fview]);
  const items = useMemo(() => applyFilters(lots, f, fview), [lots, f, fview]);
  const counts = useMemo(() => {
    const now = Date.now();
    let deals = 0, open = 0, watch = 0;
    for (const l of lots) { if (l.watched) watch++; if (l.closed || l.end < now) continue; open++; if (l.isDeal) deals++; }
    return { deals, open, watch };
  }, [lots]);

  const onWatch = useCallback((id, on) => { api.watch(id, on); const l = store.lots.get(id); if (l) { store.lots.set(id, { ...l, watched: on }); bump(); } }, []);
  const changeView = (v) => { setView(v); if (panel.current && scroller.current) { const top = panel.current.offsetTop - 10; if (scroller.current.scrollTop < top - 200) scroller.current.scrollTo({ top }); } };
  const saveSettings = async (patch) => { const s = await api.setSettings(patch); setSettingsState({ ...s }); };
  const notifOn = settings ? settings.notifyDeals || settings.notifyEnding : true;
  const toggleNotif = () => { const on = !notifOn; saveSettings({ notifyDeals: on, notifyEnding: on }); setToast(on ? 'Notifications on' : 'Notifications muted'); setTimeout(() => setToast(null), 1800); };
  const refresh = () => { api.refresh(); setToast('Rescanning Catawiki…'); setTimeout(() => setToast(null), 1800); };

  const titles = { deals: 'Live deals', browse: 'All auctions', watch: 'Watchlist' };
  return html`<div class="scroller" ref=${scroller}>
    <${Hero} lots=${lots} settings=${settings} status=${status} heroKind=${heroKind} setHeroKind=${setHeroKind} onOpen=${setOpenId}
      view=${view} setView=${changeView} counts=${counts} onSettings=${() => setShowSettings(true)} onRefresh=${refresh} notifOn=${notifOn} toggleNotif=${toggleNotif} />
    <section class="panel" ref=${panel}>
      <div class="notch" onClick=${() => scroller.current.scrollTo({ top: scroller.current.scrollTop > 100 ? 0 : panel.current.offsetTop - 10 })}></div>
      ${view === 'results' ? html`<${Results} onOpen=${setOpenId} />` : html`
        <div class="phead">
          <div class="phead-row">
            <h2>${titles[view]}</h2>
            <span class="cnt">${items.length.toLocaleString()}<small>${view === 'deals' ? 'worth a bid' : 'lots'}</small></span>
            <span class="spacer"></span>
            ${WINDOWS.map(([k]) => html`<button class="dpill ${f.window === k ? 'on' : ''}" onClick=${() => setF({ ...f, window: k })}>${k === 'all' ? 'Any time' : '≤ ' + k}</button>`)}
            <div class="search">${Icon.search}<input placeholder="Search card, set, grader, seller…" value=${f.q} onInput=${(e) => setF({ ...f, q: e.target.value })} /></div>
            <select class="dsel" value=${f.sort} onChange=${(e) => setF({ ...f, sort: e.target.value })}>${SORTS.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select>
            <button class="dpill ${showFilters ? 'on solid' : ''}" onClick=${() => setShowFilters(!showFilters)}>${Icon.filter} Filters</button>
          </div>
          ${showFilters && html`<${Filters} f=${f} set=${setF} />`}
        </div>
        <${Grid} items=${items} onOpen=${setOpenId} onWatch=${onWatch} loading=${!loaded || (status.sweeping && !lots.length)} />
      `}
    </section>
    ${openId && html`<${Detail} id=${openId} onClose=${() => setOpenId(null)} onWatch=${onWatch} settings=${settings} />`}
    ${showSettings && settings && html`<${Settings} settings=${settings} save=${saveSettings} onClose=${() => setShowSettings(false)} />`}
    ${toast && html`<div class="toast">${toast}</div>`}
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
