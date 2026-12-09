'use strict';
/**
 * Sealed product pricing:
 *  - Cardmarket: official public price-guide files (EUR), refreshed daily.
 *  - TCGplayer: market prices via tcgcsv.com (USD), fetched per set group.
 */
const { httpGet, retry, tokens } = require('../util');

const CM_PRODUCTS = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json';
const CM_PRICES = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json';
const TCGCSV = 'https://tcgcsv.com/tcgplayer/3';
const DAY = 24 * 3600e3;

const TYPE_RULES = [
  ['case', /\b\d+\s*(?:booster\s*box|elite\s*trainer\s*box|etb|sleeved\s*booster|booster\s*bundle|tin)s?\s*case\b|\bcase\s+of\b|\bsealed\s+case\b/],
  ['booster box', /booster\s*box|\bdisplay\b|\b36\s*(?:booster|pack)|\bbooster\s*display/],
  ['etb', /elite\s*trainer\s*box|\betb\b/],
  ['bundle', /booster\s*bundle|\bbundle\b/],
  ['case', /\bcase\b/],
  ['blister', /blister|checklane|sleeved\s*booster/],
  ['tin', /\btins?\b/],
  ['build', /build\s*(?:and|&)?\s*battle/],
  ['collection', /collection|premium|box\s*set|\bupc\b|\bspc\b|\bgift\s*box\b|\bbinder\b|special\s*box/],
  ['deck', /\bdeck\b|theme\s*deck|battle\s*deck/],
  ['booster', /\bbooster\b|\bpacks?\b/],
];

function sealedType(text) {
  const t = tokens(text).join(' ');
  for (const [type, re] of TYPE_RULES) if (re.test(t)) return type;
  return null;
}

const NOISE = new Set(['pokemon', 'pokémon', 'tcg', 'sealed', 'english', 'new', 'factory', 'booster', 'boosters', 'box', 'boxes', 'pack', 'packs', 'elite', 'trainer', 'bundle', 'display', 'etb', 'x', 'and', 'the', 'of', 'en', 'eng', 'original', 'blister', 'tin', 'collection', 'premium', 'card', 'cards', 'game', 'trading', 'company', 'wizards', 'coast', 'nintendo', 'a', 'set', 'sv', 'swsh', 'unopened', 'in', 'with', 'version', 'edition', 'international', 'mint', 'nm', 'near']);
const ERA = new Set(['scarlet', 'violet', 'sword', 'shield', 'sun', 'moon', 'xy', 'black', 'white', 'sm', 'me', 'mega', 'evolution']);
const distinct = (text) => tokens(text).filter((t) => !NOISE.has(t) && !/^\d+x$/.test(t) && !(/^\d+$/.test(t) && t !== '151' && t.length < 3));

function scoreSealed(title, productName) {
  const wantType = sealedType(title);
  const pType = sealedType(productName);
  if (!wantType || !pType || wantType !== pType) return 0;
  const tt = new Set(distinct(title));
  let pt = distinct(productName);
  const core = pt.filter((t) => !ERA.has(t));
  const eraHits = pt.filter((t) => ERA.has(t) && tt.has(t)).length;
  const specific = core.length > 0;
  if (specific) pt = core; // era words ("Scarlet & Violet") are optional
  if (!pt.length) return 0;
  const hit = pt.filter((t) => tt.has(t)).length;
  const need = pt.length - (pt.length >= 4 ? 1 : 0);
  if (hit === 0 || hit < need) return 0;
  let s = (hit / pt.length) * 10 + hit + eraHits * 0.3 + (specific ? hit : -1.5);
  const pc = /pokemon\s*center/i;
  if (pc.test(productName) !== pc.test(title)) s -= 4;
  const paren = productName.match(/\((\d+)\s*(cards|boosters)\)/i);
  if (paren && !new RegExp('\\b' + paren[1] + '\\s*(cards|boosters|packs)', 'i').test(title)) s -= 2;
  if (/fun\s*pack/i.test(productName) !== /fun\s*pack/i.test(title)) s -= 3;
  if (/sleeved/i.test(productName) && !/sleeved/i.test(title)) s -= 1;
  return s;
}

class Sealed {
  constructor(cache) {
    this.cache = cache;
    this.cm = null; // [{id,name,category,price}]
    this.groups = null;
    this.loading = null;
  }

  async loadCardmarket() {
    if (this.cm) return this.cm;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      let data = this.cache.get('cm:sealed');
      if (!data) {
        try {
          const [prod, price] = await Promise.all([
            retry(() => httpGet(CM_PRODUCTS, { timeout: 60000 })),
            retry(() => httpGet(CM_PRICES, { timeout: 120000 })),
          ]);
          const byId = new Map();
          for (const g of price.body.priceGuides || []) byId.set(g.idProduct, g);
          data = [];
          for (const p of prod.body.products || []) {
            const g = byId.get(p.idProduct);
            if (!g) continue;
            const v = { trend: g.trend || null, avg: g.avg || null, low: g.low || null, avg7: g.avg7 || null, avg30: g.avg30 || null };
            if (!v.trend && !v.avg && !v.low) continue;
            data.push([p.idProduct, p.name, p.categoryName, v]);
          }
          this.cache.set('cm:sealed', data, DAY);
        } catch (e) {
          data = this.cache.getStale('cm:sealed');
          if (!data) throw e;
        }
      }
      this.cm = data.map(([id, name, category, price]) => ({ id, name, category, price }));
      return this.cm;
    })();
    try { return await this.loading; } finally { this.loading = null; }
  }

  async cardmarket(title) {
    const list = await this.loadCardmarket();
    let best = null;
    for (const p of list) {
      if (/coins|lot/i.test(p.category)) continue;
      const s = scoreSealed(title, p.name + (/display/i.test(p.category) && !sealedType(p.name) ? ' booster box' : ''));
      if (s > 0 && (!best || s > best.s)) best = { s, p };
    }
    if (!best) return null;
    const p = best.p;
    return { id: p.id, name: p.name, category: p.category, ...p.price, score: best.s, url: `https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(p.name)}` };
  }

  searchCardmarket(query, limit = 30) {
    if (!this.cm) return [];
    const q = tokens(query);
    return this.cm.filter((p) => { const n = tokens(p.name); return q.every((t) => n.includes(t)); }).slice(0, limit)
      .map((p) => ({ source: 'cardmarket', id: p.id, name: p.name, setName: p.category, price: p.price.trend || p.price.avg }));
  }

  cardmarketById(id) {
    const p = (this.cm || []).find((x) => x.id === id);
    return p ? { id: p.id, name: p.name, category: p.category, ...p.price, score: 99, url: `https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(p.name)}` } : null;
  }

  async loadGroups() {
    if (this.groups) return this.groups;
    let g = this.cache.get('tcgcsv:groups');
    if (!g) {
      const r = await retry(() => httpGet(`${TCGCSV}/groups`));
      g = (r.body.results || []).map((x) => ({ id: x.groupId, name: x.name, abbr: x.abbreviation }));
      this.cache.set('tcgcsv:groups', g, DAY);
    }
    this.groups = g;
    return g;
  }

  async groupProducts(groupId) {
    const key = 'tcgcsv:g:' + groupId;
    let data = this.cache.get(key);
    if (!data) {
      const [prod, price] = await Promise.all([
        retry(() => httpGet(`${TCGCSV}/${groupId}/products`)),
        retry(() => httpGet(`${TCGCSV}/${groupId}/prices`)),
      ]);
      const prices = new Map();
      for (const p of price.body.results || []) if (!prices.has(p.productId)) prices.set(p.productId, p);
      data = [];
      for (const p of prod.body.results || []) {
        const isSingle = (p.extendedData || []).some((e) => e.name === 'Number');
        if (isSingle) continue;
        const pr = prices.get(p.productId);
        if (!pr || (!pr.marketPrice && !pr.midPrice)) continue;
        data.push({ id: p.productId, name: p.name, url: p.url, image: p.imageUrl, market: pr.marketPrice || null, low: pr.lowPrice || null, mid: pr.midPrice || null });
      }
      this.cache.set(key, data, 12 * 3600e3);
    }
    return data;
  }

  async tcgplayer(title) {
    const groups = await this.loadGroups();
    const tt = new Set(distinct(title));
    const ranked = groups.map((g) => {
      const gt = distinct(g.name.replace(/^[A-Z]{1,4}\d*[a-z]?:\s*/, ''));
      const hit = gt.filter((t) => tt.has(t)).length;
      return { g, s: gt.length ? hit / gt.length + hit * 0.1 : 0 };
    }).filter((x) => x.s >= 0.6).sort((a, b) => b.s - a.s).slice(0, 3);
    let best = null;
    for (const { g } of ranked) {
      const products = await this.groupProducts(g.id);
      for (const p of products) {
        const s = scoreSealed(title, p.name);
        if (s > 0 && (!best || s > best.s)) best = { s, p, group: g.name };
      }
    }
    return best ? { ...best.p, group: best.group, score: best.s } : null;
  }
}

module.exports = { Sealed, sealedType, scoreSealed };
