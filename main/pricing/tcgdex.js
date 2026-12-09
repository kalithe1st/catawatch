'use strict';
/**
 * TCGdex: free card database with Cardmarket (EUR) and TCGplayer (USD) prices per card.
 * We keep the full English card list locally for fast matching; per-card prices are fetched lazily.
 */
const { httpGet, retry, tokens, normalize } = require('../util');
const { looseNumbers } = require('../parse');

const API = 'https://api.tcgdex.net/v2/en';
const DAY = 24 * 3600e3;
const PRICE_TTL = 6 * 3600e3;

const STOP_SINGLE = new Set(['energy', 'pokemon', 'card', 'cards', 'trainer', 'rare', 'holo', 'promo', 'box', 'booster', 'tin', 'collection', 'english', 'potion', 'switch', 'ball', 'gym', 'base', 'set', 'full', 'art', 'gold', 'secret', 'shiny', 'special', 'illustration', 'ultra', 'mint', 'near', 'graded', 'japanese', 'first', 'edition', 'unown']);
const GENERIC_SET_TOKENS = new Set(['pokemon', 'set', 'and', 'the', 'promos', 'promo', 'black', 'star', 'trainer', 'kit', 'series', 'collection', 'expansion', 'pack', 'of']);

const SYNONYM = { anniversary: 'celebration', anniv: 'celebration', annv: 'celebration', celebrations: 'celebrations', coll: 'collection' };

const numKey = (n) => {
  if (n == null) return null;
  const s = String(n).toLowerCase().replace(/\s+/g, '');
  const t = s.replace(/[^a-z0-9]/g, '');
  const m = t.match(/^([a-z]*)0*(\d+)([a-z]?)$/);
  return m ? m[1] + m[2] + m[3] : t;
};

class TcgDex {
  constructor(cache) {
    this.cache = cache;
    this.loaded = false;
    this.byName = new Map();
    this.byNum = new Map();
    this.byId = new Map();
    this.sets = new Map();
    this.maxTokens = 1;
  }

  async load() {
    let cards = this.cache.get('tcgdex:cards');
    let sets = this.cache.get('tcgdex:sets');
    let pocket = this.cache.get('tcgdex:pocket');
    if (!cards || !sets || !pocket) {
      try {
        [cards, sets, pocket] = await Promise.all([
          retry(() => httpGet(`${API}/cards`, { timeout: 60000 })).then((r) => r.body.map((c) => [c.id, c.localId, c.name, c.image || ''])),
          retry(() => httpGet(`${API}/sets`)).then((r) => r.body.map((s) => [s.id, s.name, (s.cardCount && s.cardCount.official) || 0, (s.cardCount && s.cardCount.total) || 0])),
          retry(() => httpGet(`${API}/series/tcgp`)).then((r) => (r.body.sets || []).map((s) => s.id)).catch(() => []),
        ]);
        this.cache.set('tcgdex:cards', cards, DAY);
        this.cache.set('tcgdex:sets', sets, DAY);
        this.cache.set('tcgdex:pocket', pocket, DAY);
      } catch (e) {
        cards = this.cache.getStale('tcgdex:cards');
        sets = this.cache.getStale('tcgdex:sets');
        pocket = this.cache.getStale('tcgdex:pocket') || [];
        if (!cards || !sets) throw e;
      }
    }
    const pocketSet = new Set(pocket);
    this.sets.clear(); this.byName.clear(); this.byId.clear(); this.byNum.clear();
    for (const [id, name, official, total] of sets) this.sets.set(id, { id, name, official, total, tokens: tokens(name).filter((t) => !GENERIC_SET_TOKENS.has(t)) });
    for (const [id, localId, name, image] of cards) {
      const setId = id.slice(0, id.length - String(localId).length - 1);
      if (pocketSet.has(setId) || image.includes('/tcgp/')) continue;
      const key = tokens(name).join(' ');
      if (!key) continue;
      const c = { id, localId, name, image, setId, key, num: numKey(localId) };
      this.byId.set(id, c);
      if (!this.byNum.has(c.num)) this.byNum.set(c.num, []);
      this.byNum.get(c.num).push(c);
      if (!this.byName.has(key)) this.byName.set(key, []);
      this.byName.get(key).push(c);
      this.maxTokens = Math.max(this.maxTokens, key.split(' ').length);
    }
    this.loaded = true;
    return this.byId.size;
  }

  /** Find the longest known card name inside a text. */
  findName(text) {
    const tk = tokens(text);
    let best = null;
    for (let len = Math.min(this.maxTokens, tk.length); len >= 1; len--) {
      for (let i = 0; i + len <= tk.length; i++) {
        const key = tk.slice(i, i + len).join(' ');
        if (len === 1 && (STOP_SINGLE.has(key) || key.length < 3 || /^\d/.test(key))) continue;
        if (this.byName.has(key)) { best = { key, start: i, len, after: tk.slice(i + len, i + len + 4).join(' ') }; break; }
      }
      if (best) break;
    }
    return best;
  }

  /** Match a Catawiki lot to a TCGdex card. Number (+ set size) first, name second. */
  match(title, parsed) {
    if (!this.loaded) return null;
    const segs = String(title).split(/\s+-\s+/).filter((s) => !/^(pok[eé]mon|pokemon)\s*(\d+\s*)?(card|graded card|tcg)?$/i.test(s.trim()) && !/^\d+\s+(graded\s+)?card$/i.test(s.trim()) && !/^wizards of the coast$/i.test(s.trim()) && !/^the pok[eé]mon company$/i.test(s.trim()));
    const nameText = segs.join(' - ');
    let hit = null;
    if (parsed.character) hit = this.findName(parsed.character);
    if (!hit) hit = this.findName(nameText);

    const titleTok = new Set(tokens(title).map((t) => SYNONYM[t] || t));
    const wantNums = [];
    if (parsed.number) wantNums.push(numKey(parsed.number));
    if (hit) for (const n of looseNumbers(hit.after)) { const k = numKey(n); if (!wantNums.includes(k)) wantNums.push(k); }
    const totalN = parsed.total ? parseInt(String(parsed.total).replace(/\D/g, ''), 10) : null;
    const hitTok = hit ? hit.key.split(' ') : [];

    // Candidate pool: same number (name must contain the detected name), else same name
    const pool = new Map();
    for (const n of wantNums) {
      for (const c of this.byNum.get(n) || []) {
        if (hit) { const ct = new Set(c.key.split(' ')); if (!hitTok.every((t) => ct.has(t))) continue; }
        else {
          const set = this.sets.get(c.setId);
          if (!totalN || !set || (set.official !== totalN && set.total !== totalN)) continue;
        }
        pool.set(c.id, c);
      }
    }
    let byNumber = pool.size > 0;
    if (!byNumber && hit) for (const c of this.byName.get(hit.key) || []) pool.set(c.id, c);
    if (!pool.size) return null;

    const scored = [...pool.values()].map((c) => {
      const set = this.sets.get(c.setId) || { name: c.setId, tokens: [], official: 0, total: 0 };
      let s = 0, numHit = false, setHit = false, totalHit = false;
      const ni = wantNums.indexOf(c.num);
      if (ni === 0) { s += 6; numHit = true; } else if (ni > 0) { s += 4; numHit = true; }
      else if (wantNums.some((n) => c.num.replace(/[a-z]$/, '') === n)) { s += 3; numHit = true; }
      if (totalN && (totalN === set.official || totalN === set.total)) { s += 3; totalHit = true; }
      if (set.tokens.length) {
        const hits = set.tokens.filter((t) => titleTok.has(t)).length;
        if (hits === set.tokens.length) { s += 2 + hits * 0.5; setHit = true; } else s += hits * 0.4;
      }
      if (hit && c.key === hit.key) s += 1; // exact name beats "Genesect EX" when title says EX
      else if (hit) s -= 0.2 * (c.key.split(' ').length - hitTok.length);
      if (parsed.variant && parsed.variant.firstEdition && /^(base|gym|neo|ecard|lc)/.test(c.setId)) s += 0.5;
      return { c, s, numHit, setHit, totalHit };
    }).sort((a, b) => b.s - a.s);

    const top = scored[0];
    const second = scored[1];
    const clear = !second || second.s < top.s - 0.9;
    let confidence;
    if (top.numHit && hit) confidence = (top.totalHit || top.setHit) ? (clear ? 0.97 : 0.85) : (clear ? 0.85 : 0.65);
    else if (top.numHit) confidence = (top.setHit ? 0.8 : 0.6) - (clear ? 0 : 0.15);
    else {
      confidence = 0.4 + (top.setHit ? 0.2 : 0) + (scored.length === 1 ? 0.2 : clear ? 0.05 : 0);
      if (wantNums.length) confidence -= 0.15;
    }
    if (parsed.variant && parsed.variant.japanese) confidence -= 0.25;
    if (parsed.lotCount > 1) confidence -= 0.4;
    confidence = Math.max(0.05, Math.min(1, confidence));
    const out = this._card(top.c);
    out.confidence = Math.round(confidence * 100) / 100;
    out.alternatives = scored.slice(1, 6).map((x) => this._card(x.c));
    return out;
  }

  _card(c) {
    const set = this.sets.get(c.setId);
    return { source: 'tcgdex', id: c.id, name: c.name, number: c.localId, setId: c.setId, setName: set ? set.name : c.setId, setTotal: set ? set.official : null, image: c.image ? c.image + '/high.webp' : null, thumb: c.image ? c.image + '/low.webp' : null };
  }

  cardRef(id) { const c = this.byId.get(id); return c ? this._card(c) : null; }

  search(query, limit = 40) {
    const qt = tokens(query);
    if (!qt.length) return [];
    const nums = qt.filter((t) => /\d/.test(t)).map(numKey);
    const words = qt.filter((t) => !/\d/.test(t) || /[a-z]{2,}/.test(t));
    const res = [];
    for (const [key, cards] of this.byName) {
      const kt = key.split(' ');
      if (!words.some((w) => kt.includes(w))) continue; // at least one word must be in the card name
      for (const c of cards) {
        const set = this.sets.get(c.setId);
        const hay = new Set([...kt, ...(set ? set.tokens : [])]);
        const wordOk = words.filter((w) => hay.has(w)).length;
        if (wordOk < words.length) continue;
        if (nums.length && !nums.includes(c.num)) continue;
        res.push({ s: wordOk * 2 + (nums.includes(c.num) ? 5 : 0) - kt.length * 0.1, c });
      }
    }
    return res.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => this._card(x.c));
  }

  async prices(id, variant = {}) {
    const key = 'tcgdex:card:' + id;
    let card = this.cache.get(key);
    if (!card) {
      const r = await retry(() => httpGet(`${API}/cards/${encodeURIComponent(id)}`));
      card = { pricing: r.body.pricing || null, rarity: r.body.rarity || null, variants: r.body.variants || null };
      this.cache.set(key, card, PRICE_TTL);
    }
    const p = card.pricing || {};
    const out = { rarity: card.rarity, cm: null, tcg: null };
    const cm = p.cardmarket;
    if (cm) {
      const useHolo = variant.reverse && (cm['trend-holo'] || cm['avg-holo']);
      const f = (k) => { const v = useHolo ? cm[k + '-holo'] : cm[k]; return typeof v === 'number' && v > 0 ? v : null; };
      out.cm = { trend: f('trend'), avg: f('avg'), low: f('low'), avg1: f('avg1'), avg7: f('avg7'), avg30: f('avg30'), idProduct: cm.idProduct || null, updated: cm.updated || null, variant: useHolo ? 'Reverse holo' : 'Normal' };
      if (!out.cm.trend && !out.cm.avg && !out.cm.avg30) out.cm = null;
    }
    const tp = p.tcgplayer;
    if (tp) {
      const keys = Object.keys(tp).filter((k) => tp[k] && typeof tp[k] === 'object');
      let k = null;
      const find = (re, not) => keys.find((x) => re.test(x) && !(not && not.test(x)));
      if (variant.firstEdition) k = find(/1st/i);
      if (!k && variant.reverse) k = find(/reverse/i);
      if (!k) k = find(/^holofoil$/i) || find(/^normal$/i) || find(/holo/i, /reverse|1st/i) || find(/normal/i, /1st/i) || keys[0];
      if (k) {
        const v = tp[k];
        out.tcg = { variant: k, market: v.marketPrice || null, low: v.lowPrice || null, mid: v.midPrice || null, high: v.highPrice || null, productId: v.productId || null, updated: tp.updated || null, variants: keys };
        if (!out.tcg.market && !out.tcg.mid) out.tcg = null;
      }
    }
    return out;
  }
}

module.exports = { TcgDex, numKey };
