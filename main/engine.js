'use strict';
const { EventEmitter } = require('events');
const { Catawiki } = require('./catawiki');
const { TcgDex } = require('./pricing/tcgdex');
const { PriceCharting, gradedPrice } = require('./pricing/pricecharting');
const { Sealed } = require('./pricing/sealed');
const { Fx } = require('./pricing/fx');
const { parseLot } = require('./parse');
const { JsonStore, TtlCache } = require('./store');
const { TaskQueue, sleep, tokens } = require('./util');

const MIN = 60e3, HOUR = 60 * MIN;
const KINDS = ['raw', 'graded', 'sealed'];
const SHIP_REGIONS = new Set(['be', 'ch', 'de', 'es', 'fr', 'it', 'nl', 'pt']);
const EU = new Set(['at', 'bg', 'hr', 'cy', 'cz', 'dk', 'ee', 'fi', 'gr', 'hu', 'ie', 'lv', 'lt', 'lu', 'mt', 'pl', 'ro', 'sk', 'si', 'se']);

const DEFAULT_SETTINGS = {
  country: 'nl',
  dealThreshold: 20,       // % below market (after fees + shipping) to count as a deal
  targetMargin: 15,        // % margin used for the "bid up to" suggestion
  rawRef: 'cm_trend',      // cm_trend | cm_avg30 | tcg | low | avg
  minConfidence: 60,       // % match confidence required to flag a deal
  conditionAdjust: true,
  notifyDeals: true,
  dealAlertWindowH: 6,     // only alert for deals ending within N hours
  notifyEnding: true,
  endingMinutes: [15, 3],
  sound: true,
  sweepMinutes: 4,
  defaultShipping: 15,
  minProfit: 10,           // € margin required for a deal
  excludeDamaged: true,    // never flag Played / Poor / damaged raw cards as deals
};

class Engine extends EventEmitter {
  constructor(dataDir) {
    super();
    this.settingsStore = new JsonStore(dataDir, 'settings', { ...DEFAULT_SETTINGS });
    this.settings = this.settingsStore.data;
    this.lotsStore = new JsonStore(dataDir, 'lots', {});
    this.lots = this.lotsStore.data;
    this.watchStore = new JsonStore(dataDir, 'watchlist', { ids: [] });
    this.watch = new Set(this.watchStore.data.ids);
    this.overrides = new JsonStore(dataDir, 'overrides', {});
    this.conditions = new JsonStore(dataDir, 'conditions', {});
    this.alerted = new JsonStore(dataDir, 'alerted', { deal: {}, ending: {} });
    this.results = new JsonStore(dataDir, 'results', { items: [] });
    this.cache = new TtlCache(dataDir, 'pricecache');

    this.cw = new Catawiki();
    this.tcgdex = new TcgDex(this.cache);
    this.pc = new PriceCharting(this.cache);
    this.sealed = new Sealed(this.cache);
    this.fx = new Fx(this.cache);
    this.fee = { pct: 9, fixed: 3 };

    this.detailQ = new TaskQueue({ concurrency: 2, delay: 120 });
    this.priceQ = new TaskQueue({ concurrency: 4 });
    this.pcQ = new TaskQueue({ concurrency: 1 });
    this.sealedQ = new TaskQueue({ concurrency: 2 });

    this.dirty = new Set();
    this.status = { phase: 'starting', lots: 0, lastSweep: null, lastBids: null, catawikiOk: false, catalogOk: false, error: null, queue: 0, sweeping: false, progress: null };
    this.bidDue = new Map();
    this.timers = [];
    this.stopped = false;
  }

  // ---------- lifecycle ----------
  async start() {
    this._setStatus({ phase: 'loading catalogs' });
    const catalogs = Promise.allSettled([
      this.tcgdex.load().then((n) => { this._setStatus({ catalogOk: true }); console.log('tcgdex cards', n); }),
      this.fx.refresh(),
      this.sealed.loadCardmarket().catch((e) => console.warn('cardmarket sealed load failed', e.message)),
    ]);
    // Re-evaluate persisted lots once catalogs are ready
    catalogs.then(() => { for (const lot of Object.values(this.lots)) if (!lot.closed) this.schedulePricing(lot, this._prio(lot)); });

    this.timers.push(setInterval(() => this._flush(), 700));
    this.timers.push(setInterval(() => this._bidTick().catch((e) => this._err(e)), 5000));
    this.timers.push(setInterval(() => this._alertTick(), 5000));
    this.timers.push(setInterval(() => this.fx.refresh(), 6 * HOUR));
    this._sweepLoop();
  }

  stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    clearTimeout(this._sweepTimer);
    for (const s of [this.settingsStore, this.lotsStore, this.watchStore, this.overrides, this.conditions, this.alerted, this.results]) s.flush();
    this.cache.flush();
    this.cw.destroy();
  }

  _err(e) { console.warn(e && e.stack || e); this._setStatus({ error: String(e && e.message || e) }); }
  _setStatus(p) { Object.assign(this.status, p); this.status.lots = this._openLots().length; this.status.queue = this.detailQ.size + this.priceQ.size + this.pcQ.size + this.sealedQ.size; this._statusDirty = true; }

  async _sweepLoop() {
    if (this.stopped) return;
    try { await this.sweep(); } catch (e) { this._err(e); }
    this._sweepTimer = setTimeout(() => this._sweepLoop(), Math.max(1, this.settings.sweepMinutes) * MIN);
  }

  // ---------- Catawiki sweep ----------
  async sweep() {
    if (this.status.sweeping) return;
    this._setStatus({ sweeping: true, phase: 'scanning Catawiki', error: null });
    try {
      await this.cw.init();
      if (!this._feeLoaded) {
        const any = Object.keys(this.lots)[0];
        if (any) this.cw.commission(any).then((f) => { this.fee = f; this._feeLoaded = true; }).catch(() => {});
      }
      const seen = new Set();
      const now = Date.now();
      for (const kind of KINDS) {
        const list = await this.cw.searchKind(kind, { onPage: (n, total) => this._setStatus({ progress: `${kind}: ${n}/${total || '?'}` }) });
        for (const l of list) {
          seen.add(String(l.id));
          this._upsertFromSearch(l, kind, now);
        }
      }
      // fresh bid state for new lots right away
      const fresh = Object.values(this.lots).filter((l) => !l.closed && l.end == null).map((l) => l.id);
      if (fresh.length) await this._refreshBids(fresh);
      // lots no longer listed: let the bid refresher confirm closure
      for (const lot of Object.values(this.lots)) if (!lot.closed && !seen.has(String(lot.id))) this.bidDue.set(lot.id, 0);
      this._pruneClosed();
      this._setStatus({ lastSweep: Date.now(), catawikiOk: true, phase: 'live', progress: null });
      if (!this._feeLoaded) { const any = Object.keys(this.lots)[0]; if (any) this.cw.commission(any).then((f) => { this.fee = f; this._feeLoaded = true; }).catch(() => {}); }
    } catch (e) {
      this._setStatus({ catawikiOk: false, phase: 'error' });
      throw e;
    } finally {
      this._setStatus({ sweeping: false });
    }
  }

  _upsertFromSearch(l, kind, now) {
    const id = l.id;
    let lot = this.lots[id];
    if (!lot) {
      lot = this.lots[id] = { id, firstSeen: now, kind };
      this.bidDue.set(id, 0);
    }
    Object.assign(lot, {
      kind,
      title: l.title, subtitle: l.subtitle || '',
      url: l.url, thumb: l.thumbImageUrl, image: l.originalImageUrl,
      auctionId: l.auctionId, start: Date.parse(l.biddingStartTime) || lot.start,
      reserveSet: !!l.reservePriceSet, freeShipping: !!l.hasFreeShipping,
      buyNow: l.buyNow || null, lastSeen: now,
    });
    if (!lot.parsed || lot._titleSeen !== lot.title) {
      lot._titleSeen = lot.title;
      this.schedulePricing(lot, this._prio(lot));
    }
    if (!lot.detailsAt) this.scheduleDetails(lot, this._prio(lot) + 50);
    this.dirty.add(id);
  }

  _prio(lot) {
    if (this.watch.has(lot.id)) return 0;
    if (!lot.end) return 500;
    return Math.max(1, Math.round((lot.end - Date.now()) / MIN));
  }

  // ---------- bids ----------
  _bidInterval(lot) {
    const left = (lot.end || 0) - Date.now();
    let iv = left < 10 * MIN ? 10e3 : left < HOUR ? 20e3 : left < 6 * HOUR ? 60e3 : left < 24 * HOUR ? 3 * MIN : 6 * MIN;
    if (this.watch.has(lot.id)) iv = Math.min(iv, 15e3);
    return iv;
  }

  async _bidTick() {
    if (!this.cw.ready) return;
    const now = Date.now();
    const due = [];
    for (const lot of Object.values(this.lots)) {
      if (lot.closed) continue;
      const at = this.bidDue.get(lot.id);
      if (at == null || at <= now) due.push(lot.id);
    }
    if (!due.length) return;
    due.sort((a, b) => (this.lots[a].end || 0) - (this.lots[b].end || 0));
    await this._refreshBids(due.slice(0, 600));
  }

  async _refreshBids(ids) {
    if (this._bidBusy) return;
    this._bidBusy = true;
    try {
      const res = await this.cw.bidding(ids);
      const now = Date.now();
      const got = new Set();
      for (const b of res) {
        const lot = this.lots[b.id];
        if (!lot) continue;
        got.add(b.id);
        const prevBid = lot.bid;
        lot.bid = (b.current_bid_amount && b.current_bid_amount.EUR) || 0;
        lot.end = Date.parse(b.bidding_end_time) || lot.end;
        lot.start = Date.parse(b.bidding_start_time) || lot.start;
        lot.reserveMet = b.reserve_price_met;
        lot.favorites = b.favorite_count;
        lot.closed = !!b.closed;
        lot.hasBids = !!b.highest_bidder_token;
        if (prevBid != null && lot.bid !== prevBid) { lot.lastBidChange = now; lot.bidCountApprox = (lot.bidCountApprox || 0) + 1; }
        if (lot.closed) this._recordResult(lot);
        this.bidDue.set(lot.id, now + this._bidInterval(lot));
        this._computeDeal(lot);
        this.dirty.add(lot.id);
      }
      for (const id of ids) {
        if (got.has(id)) continue;
        const lot = this.lots[id];
        if (!lot) continue;
        if (lot.end && lot.end < now - 5 * MIN) { lot.closed = true; this._recordResult(lot); this.dirty.add(id); }
        this.bidDue.set(id, now + 5 * MIN);
      }
      this._setStatus({ lastBids: now, catawikiOk: true });
      this.lotsStore.save(5000);
    } catch (e) {
      this._err(e);
      const now = Date.now();
      for (const id of ids) this.bidDue.set(id, now + 30e3);
    } finally { this._bidBusy = false; }
  }

  _recordResult(lot) {
    if (lot._resultSaved) return;
    lot._resultSaved = true;
    this.results.data.items.unshift({
      id: lot.id, title: lot.title, kind: lot.kind, thumb: lot.thumb, url: lot.url, end: lot.end,
      bid: lot.bid, sold: lot.hasBids && lot.reserveMet !== false, reserveMet: lot.reserveMet,
      matchId: lot.match && lot.match.id, matchName: lot.match && lot.match.name, ref: lot.deal && lot.deal.ref,
      grader: lot.parsed && lot.parsed.grader, grade: lot.parsed && lot.parsed.grade,
    });
    if (this.results.data.items.length > 5000) this.results.data.items.length = 5000;
    this.results.save();
  }

  _pruneClosed() {
    const cutoff = Date.now() - 36 * HOUR;
    for (const [id, lot] of Object.entries(this.lots)) {
      if (lot.closed && (lot.end || 0) < cutoff && !this.watch.has(lot.id)) { delete this.lots[id]; this.bidDue.delete(lot.id); }
    }
    this.lotsStore.save();
  }

  // ---------- details ----------
  scheduleDetails(lot, priority = 100) {
    return this.detailQ.push('d' + lot.id, async () => {
      const [details, shipping] = await Promise.all([
        this.cw.lotDetails(lot.id),
        this.cw.shipping(lot.id).catch(() => null),
      ]);
      if (details.description && details.description.length > 5000) details.description = details.description.slice(0, 5000) + '…';
      lot.details = details;
      if (shipping) lot.shipping = shipping;
      lot.detailsAt = Date.now();
      lot.parsed = parseLot(lot, lot.kind, this.conditions.data[lot.id]);
      // specs can sharpen the match (character, card number, grade)
      this.schedulePricing(lot, priority);
      this._computeDeal(lot);
      this.dirty.add(lot.id);
      this.lotsStore.save(5000);
      this.emit('lot', lot.id);
    }, priority).catch((e) => { if (e.status === 404) { lot.detailsAt = Date.now(); } else console.warn('details', lot.id, e.message); });
  }

  // ---------- pricing ----------
  schedulePricing(lot, priority = 100) {
    if (!this.tcgdex.loaded && lot.kind !== 'sealed') return;
    lot.parsed = parseLot(lot, lot.kind, this.conditions.data[lot.id]);
    const ov = this.overrides.data[lot.id];
    if (lot.kind === 'sealed') {
      return this.sealedQ.push('s' + lot.id, () => this._priceSealed(lot, ov), priority).catch((e) => console.warn('sealed', e.message));
    }
    let match = null;
    if (ov && ov.source === 'tcgdex') { match = this.tcgdex.cardRef(ov.id); if (match) { match.confidence = 1; match.manual = true; } }
    if (!match) match = this.tcgdex.match(lot.title, lot.parsed);
    lot.match = match;
    if (!match) {
      lot.prices = lot.kind === 'graded' ? (lot.prices || {}) : {};
      if (lot.kind === 'graded') this.schedulePc(lot, priority);
      this._computeDeal(lot); this.dirty.add(lot.id);
      return;
    }
    const id = match.id;
    this.priceQ.push('p' + lot.id, async () => {
      const p = await this.tcgdex.prices(id, lot.parsed.variant);
      if (!lot.match || lot.match.id !== id) return;
      lot.prices = { ...(lot.prices || {}), cm: p.cm, tcg: p.tcg, rarity: p.rarity };
      lot.match.rarity = p.rarity;
      this._computeDeal(lot);
      this.dirty.add(lot.id);
      this.emit('lot', lot.id);
    }, priority).catch((e) => console.warn('tcgdex price', id, e.message));
    // graded lots need the graded guide for valuation; raw lots fetch it when opened
    if (lot.kind === 'graded') this.schedulePc(lot, priority);
  }

  schedulePc(lot, priority) {
    if (!lot.parsed || !('cond' in lot.parsed)) lot.parsed = parseLot(lot, lot.kind, this.conditions.data[lot.id]);
    const m = lot.match;
    let q;
    if (m) q = { name: m.name, number: m.number, setName: m.setName, firstEdition: lot.parsed.variant.firstEdition };
    else {
      const name = (lot.title || '').split(/\s+-\s+/).filter((s) => !/^(pok[eé]mon)(\s+(graded\s+)?card)?$/i.test(s.trim()) && !/^(psa|bgs|cgc|sgc|ace|tag)\b/i.test(s.trim()))[0];
      if (!name) return;
      q = { name: name.replace(/\b(psa|bgs|cgc|sgc|ace|tag)\s*\d+(\.5)?\b/ig, '').replace(/\b(19|20)\d\d\b/g, '').trim(), number: lot.parsed.number, setName: null, firstEdition: lot.parsed.variant.firstEdition };
    }
    const key = 'pc' + lot.id + ':' + (m ? m.id : 'raw');
    return this.pcQ.push(key, async () => {
      const prod = await this.pc.lookup(q);
      if (m && (!lot.match || lot.match.id !== m.id)) return;
      lot.prices = { ...(lot.prices || {}), pc: prod ? { url: prod.url, title: prod.title, console: prod.console, prices: prod.prices, history: prod.history } : null };
      this._computeDeal(lot);
      this.dirty.add(lot.id);
      this.emit('lot', lot.id);
    }, priority).catch((e) => console.warn('pricecharting', e.message));
  }

  async _priceSealed(lot, ov) {
    const title = lot.title + ' ' + (lot.subtitle || '');
    let cm = null;
    if (ov && ov.source === 'cardmarket') { await this.sealed.loadCardmarket(); cm = this.sealed.cardmarketById(ov.id); }
    if (!cm) cm = await this.sealed.cardmarket(lot.title).catch(() => null);
    const tcg = await this.sealed.tcgplayer(lot.title).catch(() => null);
    lot.match = cm || tcg ? {
      source: 'sealed', id: cm ? 'cm:' + cm.id : 'tcg:' + tcg.id, name: cm ? cm.name : tcg.name, setName: cm ? cm.category : tcg.group,
      image: tcg && tcg.image ? tcg.image.replace('_200w', '_400w') : null, thumb: tcg && tcg.image,
      confidence: ov ? 1 : Math.min(0.95, Math.max(cm ? cm.score : 0, tcg ? tcg.score : 0) / 13), manual: !!ov,
    } : null;
    lot.prices = { cmSealed: cm, tcgSealed: tcg };
    this._computeDeal(lot);
    this.dirty.add(lot.id);
    this.emit('lot', lot.id);
  }

  // ---------- valuation ----------
  _shippingFor(lot) {
    if (lot.freeShipping) return { eur: 0, est: false };
    const c = (this.settings.country || 'nl').toLowerCase();
    const rates = lot.shipping && lot.shipping.rates;
    if (rates) {
      const r = rates[c] || (SHIP_REGIONS.has(c) ? null : (EU.has(c) ? rates.europe : rates.world)) || rates.europe || rates.world;
      if (r) return { eur: r.eur, est: false };
    }
    return { eur: Number(this.settings.defaultShipping) || 0, est: true };
  }

  _reference(lot) {
    const p = lot.prices || {};
    const fx = (v) => this.fx.eur(v);
    const pq = lot.parsed || {};
    if (lot.kind === 'graded') {
      let g = gradedPrice(p.pc, pq.grader, pq.grade, pq.label);
      let mult = 1, note = '';
      const major = ['PSA', 'BGS', 'CGC', 'SGC'].includes(pq.grader);
      if (g && !major && /^Grade /.test(g.label)) { mult = 0.6; note = ` × 0.6 (${pq.grader || 'unknown grader'})`; }
      if (!g && pq.grade === 10 && p.pc && p.pc.prices) {
        // e.g. "GG 10" / "PCA 10": no own price row → estimate from a generic 9
        const g9 = p.pc.prices.find((x) => x.label === 'Grade 9');
        if (g9) { g = g9; mult = 0.7; note = ` × 0.7 (est. ${pq.grader} 10)`; }
      }
      if (g) return { eur: Math.round(fx(g.usd) * mult * 100) / 100, label: `${g.label}${note} · PriceCharting` };
      return null;
    }
    if (lot.kind === 'sealed') {
      const q = pq.quantity || 1;
      const cm = p.cmSealed, tcg = p.tcgSealed;
      const cmv = cm && robustCm(cm, true);
      const tv = tcg && fx(tcg.market || tcg.mid);
      const v = cmv || tv;
      if (!v) return null;
      return { eur: Math.round(v * q * 100) / 100, label: `${cmv ? 'Cardmarket trend' : 'TCGplayer market'}${q > 1 ? ` × ${q}` : ''}` };
    }
    const cm = p.cm, tcg = p.tcg;
    const tEur = tcg ? fx(tcg.market || tcg.mid) : null;
    const opts = {
      cm_trend: cm && robustCm(cm),
      cm_avg30: cm && (cm.avg30 || robustCm(cm)),
      tcg: tEur,
    };
    let v = null, label = '';
    const mode = this.settings.rawRef;
    if (mode === 'low' || mode === 'avg') {
      const vals = [opts.cm_trend, opts.tcg].filter((x) => x > 0);
      if (vals.length) { v = mode === 'low' ? Math.min(...vals) : vals.reduce((a, b) => a + b, 0) / vals.length; label = mode === 'low' ? 'Lowest of CM/TCG' : 'Avg of CM/TCG'; }
    } else {
      v = opts[mode] || opts.cm_trend || opts.tcg;
      label = opts[mode] ? { cm_trend: 'Cardmarket trend', cm_avg30: 'Cardmarket 30d avg', tcg: 'TCGplayer market' }[mode] : (opts.cm_trend ? 'Cardmarket trend' : 'TCGplayer market');
    }
    if (!v) return null;
    const c = pq.cond;
    const mult = this.settings.conditionAdjust && c ? c.mult : 1;
    return { eur: Math.round(v * mult * 100) / 100, nm: Math.round(v * 100) / 100, label: label + (mult < 1 ? ` × ${mult} (${c.label})` : '') };
  }

  _computeDeal(lot) {
    const s = this.settings;
    const ref = this._reference(lot);
    const ship = this._shippingFor(lot);
    const bid = lot.bid || 0;
    const feePct = this.fee.pct / 100, feeFixed = this.fee.fixed;
    const fee = Math.round((bid * feePct + feeFixed) * 100) / 100;
    const cost = Math.round((bid + fee + ship.eur) * 100) / 100;
    const conf = lot.match ? lot.match.confidence : 0;
    const d = { ref: ref ? ref.eur : null, refNm: ref ? ref.nm || null : null, refLabel: ref ? ref.label : null, fee, ship: ship.eur, shipEst: ship.est, cost, discount: null, profit: null, maxBid: null, isDeal: false, score: 0, confidence: conf };
    if (ref && ref.eur > 0) {
      d.discount = Math.round(((ref.eur - cost) / ref.eur) * 1000) / 10;
      d.profit = Math.round((ref.eur - cost) * 100) / 100;
      d.maxBid = Math.max(0, Math.floor((ref.eur * (1 - s.targetMargin / 100) - feeFixed - ship.eur) / (1 + feePct)));
      const reserveBlocked = lot.reserveSet && lot.reserveMet === false;
      d.reserveBlocked = reserveBlocked;
      const left = Math.max(0, (lot.end || 0) - Date.now()) / HOUR;
      // "Too good to be true": huge discount on a valuable item close to the end usually means
      // a wrong match, an empty box, a proxy… flag it for a manual check instead of calling it a deal.
      d.suspect = d.discount >= 85 && ref.eur >= 100 && left < 24 && !(lot.match && lot.match.manual);
      const pq = lot.parsed || {};
      d.damaged = lot.kind === 'raw' && !!pq.cond && pq.cond.rank >= 5; // Played or worse
      d.isDeal = !lot.closed && !reserveBlocked && !d.suspect && !(s.excludeDamaged && d.damaged) && conf * 100 >= s.minConfidence && d.discount >= s.dealThreshold && d.profit >= (s.minProfit || 0);
      d.score = Math.round(Math.min(d.discount, 70) * conf * (left < 1 ? 1.4 : left < 6 ? 1.2 : left < 24 ? 1 : 0.6) * (d.suspect ? 0.3 : 1) * 10) / 10;
    }
    lot.deal = d;
  }

  recomputeAll() { for (const lot of Object.values(this.lots)) { this._computeDeal(lot); this.dirty.add(lot.id); } }

  // ---------- alerts ----------
  _alertTick() {
    const s = this.settings;
    const now = Date.now();
    const deals = [];
    for (const lot of this._openLots()) {
      const left = (lot.end || 0) - now;
      if (left <= 0) continue;
      if (s.notifyDeals && lot.deal && lot.deal.isDeal && (lot.kind !== 'raw' || lot.detailsAt) && left <= s.dealAlertWindowH * HOUR && !this.alerted.data.deal[lot.id]) {
        this.alerted.data.deal[lot.id] = now;
        deals.push(lot);
      }
      if (s.notifyEnding && this.watch.has(lot.id)) {
        for (const m of s.endingMinutes || []) {
          const k = lot.id + ':' + m;
          if (left <= m * MIN && left > (m * MIN) - 3 * MIN && !this.alerted.data.ending[k]) {
            this.alerted.data.ending[k] = now;
            this.emit('notify', {
              lotId: lot.id,
              title: `⏱ ${Math.max(1, Math.round(left / MIN))} min left · €${lot.bid}`,
              body: `${lot.title}${lot.deal && lot.deal.maxBid != null ? `\nBid up to €${lot.deal.maxBid} for ${s.targetMargin}% margin` : ''}`,
              urgent: true, kind: 'ending',
            });
          }
        }
      }
    }
    if (deals.length) {
      this.alerted.save();
      deals.sort((a, b) => b.deal.discount - a.deal.discount);
      if (deals.length <= 3) {
        for (const lot of deals) this.emit('notify', { lotId: lot.id, title: `🔥 ${lot.deal.discount}% under market · €${lot.bid}`, body: `${lot.title}\nMarket €${lot.deal.ref} · ends in ${fmtLeft(lot.end - now)}` });
      } else {
        const top = deals[0];
        this.emit('notify', { lotId: top.id, title: `🔥 ${deals.length} new deals`, body: `Best: ${top.deal.discount}% under — ${top.title}` });
      }
    }
  }

  // ---------- emission ----------
  _flush() {
    if (this.dirty.size) {
      const patch = [];
      for (const id of this.dirty) { const lot = this.lots[id]; patch.push(lot ? this.summary(lot) : { id, removed: true }); }
      this.dirty.clear();
      this.emit('patch', patch);
    }
    if (this._statusDirty) { this._statusDirty = false; this.status.queue = this.detailQ.size + this.priceQ.size + this.pcQ.size + this.sealedQ.size; this.emit('status', this.status); }
  }

  _openLots() { return Object.values(this.lots).filter((l) => !l.closed); }

  summary(lot) {
    const m = lot.match, d = lot.deal || {}, p = lot.prices || {}, pq = lot.parsed || {};
    return {
      id: lot.id, kind: lot.kind, title: lot.title, subtitle: lot.subtitle, thumb: lot.thumb, url: lot.url,
      start: lot.start, end: lot.end, bid: lot.bid, hasBids: lot.hasBids, closed: !!lot.closed, reserveSet: lot.reserveSet, reserveMet: lot.reserveMet,
      favorites: lot.favorites, freeShipping: lot.freeShipping, firstSeen: lot.firstSeen, lastBidChange: lot.lastBidChange,
      grader: pq.grader, grade: pq.grade, condition: pq.condition, qty: pq.quantity,
      matchName: m && m.name, matchSet: m && m.setName, matchNumber: m && m.number, matchThumb: m && m.thumb, confidence: m ? m.confidence : 0, manual: m && m.manual,
      cm: p.cm ? p.cm.trend || p.cm.avg30 : (p.cmSealed ? p.cmSealed.trend || p.cmSealed.avg : null),
      tcgUsd: p.tcg ? p.tcg.market || p.tcg.mid : (p.tcgSealed ? p.tcgSealed.market : null),
      psa10Usd: p.pc && p.pc.prices ? (p.pc.prices.find((x) => x.label === 'PSA 10') || {}).usd || null : null,
      ref: d.ref, refLabel: d.refLabel, cost: d.cost, discount: d.discount, profit: d.profit, maxBid: d.maxBid, isDeal: !!d.isDeal, score: d.score, ship: d.ship, shipEst: d.shipEst, reserveBlocked: d.reserveBlocked, suspect: !!d.suspect,
      seller: lot.details && lot.details.seller ? lot.details.seller.name : null, sellerScore: lot.details && lot.details.seller ? lot.details.seller.score : null,
      cond: pq.cond ? { key: pq.cond.key, short: pq.cond.short, label: pq.cond.label, mult: pq.cond.mult, source: pq.cond.source, issues: pq.cond.issues.map((i) => i.issue) } : null,
      condChecked: !!lot.detailsAt, damaged: !!d.damaged,
      watched: this.watch.has(lot.id), priced: !!p.cm || !!p.tcg || !!p.pc || !!p.cmSealed || !!p.tcgSealed,
    };
  }

  snapshot() {
    return { lots: Object.values(this.lots).map((l) => this.summary(l)), settings: this.settings, status: this.status, fx: this.fx.usdEur, fee: this.fee };
  }

  getLot(id, { refresh = false } = {}) {
    const lot = this.lots[id];
    if (!lot) return null;
    if (refresh) {
      if (!lot.detailsAt || Date.now() - lot.detailsAt > 2 * MIN) this.scheduleDetails(lot, -10);
      if (lot.kind !== 'sealed' && (!lot.prices || lot.prices.pc === undefined)) this.schedulePc(lot, -10);
      this.bidDue.set(lot.id, 0);
    }
    const history = lot.match ? this.results.data.items.filter((r) => r.matchId && r.matchId === lot.match.id && r.id !== lot.id).slice(0, 12) : [];
    return { ...this.summary(lot), details: lot.details || null, shipping: lot.shipping || null, parsed: lot.parsed, match: lot.match, prices: lot.prices || {}, deal: lot.deal, fx: this.fx.usdEur, fee: this.fee, catawikiHistory: history };
  }

  setWatch(id, on) {
    if (on) this.watch.add(id); else this.watch.delete(id);
    this.watchStore.data.ids = [...this.watch];
    this.watchStore.save(200);
    const lot = this.lots[id];
    if (lot) { this.bidDue.set(id, 0); this.dirty.add(id); }
  }

  setSettings(patch) {
    Object.assign(this.settings, patch);
    this.settingsStore.save(200);
    this.recomputeAll();
    this._setStatus({});
  }

  searchMatches(id, query) {
    const lot = this.lots[id];
    if (lot && lot.kind === 'sealed') return this.sealed.searchCardmarket(query);
    return this.tcgdex.search(query);
  }

  setCondition(id, key) {
    if (key) this.conditions.data[id] = key; else delete this.conditions.data[id];
    this.conditions.save(200);
    const lot = this.lots[id];
    if (lot) { lot.parsed = parseLot(lot, lot.kind, key || undefined); this._computeDeal(lot); this.dirty.add(id); this.emit('lot', id); }
  }

  setOverride(id, ov) {
    if (ov) this.overrides.data[id] = ov; else delete this.overrides.data[id];
    this.overrides.save(200);
    const lot = this.lots[id];
    if (lot) { if (lot.prices) lot.prices.pc = undefined; this.schedulePricing(lot, -20); }
  }

  getResults() { return this.results.data.items.slice(0, 1500); }
}

/** Cardmarket trend, unless it disagrees wildly with the average sale (thin markets / outliers). */
function robustCm(cm, sealed = false) {
  const t = cm.trend, a = cm.avg30 || cm.avg, lo = cm.low;
  let v = t || a || null;
  if (t && a && (t / a > 2.5 || a / t > 2.5)) v = Math.min(t, a);
  // Sealed: the cheapest listing is real replacement cost; a trend far from it is noise
  if (sealed && lo && v && (v > 3 * lo || v < lo / 3)) v = v > lo ? lo * 1.2 : lo;
  return v || (sealed ? null : lo) || null;
}

function fmtLeft(ms) {
  const m = Math.round(ms / MIN);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

module.exports = { Engine, DEFAULT_SETTINGS };
