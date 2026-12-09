'use strict';
/** PriceCharting: ungraded + graded (PSA/BGS/CGC/SGC/...) sold-price guide, scraped from public pages. */
const { httpGet, tokens, sleep } = require('../util');

const BASE = 'https://www.pricecharting.com';
const SEARCH_TTL = 24 * 3600e3;
const PRODUCT_TTL = 12 * 3600e3;

const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const money = (s) => { const m = String(s || '').replace(/,/g, '').match(/\$\s*([\d.]+)/); return m ? parseFloat(m[1]) : null; };

function parseSearch(html) {
  const rows = [];
  const re = /<tr id="product-(\d+)"[\s\S]*?<\/tr>/g;
  let m;
  while ((m = re.exec(html))) {
    const block = m[0];
    const title = block.match(/<td class="title">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    const consoleM = block.match(/<td class="console[^"]*">\s*<a[^>]*>([\s\S]*?)<\/a>/);
    const used = block.match(/used_price">\s*<span class="js-price">([^<]*)</);
    const img = block.match(/<img class="photo"[^>]*src="([^"]+)"/);
    if (title) rows.push({ id: m[1], url: title[1].startsWith('http') ? title[1] : BASE + title[1], title: decode(title[2]), console: decode(consoleM && consoleM[1]), ungraded: money(used && used[1]), image: img ? img[1] : null });
  }
  return rows;
}

const HISTORY_KEYS = { used: 'Ungraded', cib: 'Grade 7', new: 'Grade 8', graded: 'Grade 9', boxonly: 'Grade 9.5', manualonly: 'PSA 10' };

function parseProduct(html, url) {
  const out = { url, title: null, console: null, prices: [], history: {}, image: null };
  const h1 = html.match(/<h1[^>]*id="product_name"[^>]*>([\s\S]*?)<\/h1>/);
  if (h1) {
    const t = h1[1];
    out.title = decode(t.replace(/<a[\s\S]*<\/a>/, '').replace(/<[^>]+>/g, ''));
    const c = t.match(/<a[^>]*>([\s\S]*?)<\/a>/); if (c) out.console = decode(c[1].replace(/<[^>]+>/g, ''));
  }
  const fp = html.indexOf('id="full-prices"');
  if (fp >= 0) {
    const seg = html.slice(fp, html.indexOf('</table>', fp));
    const re = /<td>([^<]+)<\/td>\s*<td class="price[^"]*">([^<]*)<\/td>/g;
    let m;
    while ((m = re.exec(seg))) { const usd = money(m[2]); if (usd) out.prices.push({ label: decode(m[1]), usd }); }
  }
  const cd = html.match(/VGPC\.chart_data\s*=\s*(\{[\s\S]*?\});/);
  if (cd) {
    try {
      const data = JSON.parse(cd[1]);
      for (const [k, label] of Object.entries(HISTORY_KEYS)) {
        const arr = (data[k] || []).filter((p) => p[1] > 0).slice(-24).map((p) => [p[0], p[1] / 100]);
        if (arr.length) out.history[label] = arr;
      }
    } catch {}
  }
  const img = html.match(/<div class="cover">[\s\S]*?<img[^>]*src="([^"]+)"/);
  if (img) out.image = img[1];
  return out;
}

const MIN_GAP = 1300; // PriceCharting rate-limits bursts; stay polite

class PriceCharting {
  constructor(cache) { this.cache = cache; this.last = 0; this.pauseUntil = 0; this.chain = Promise.resolve(); }

  /** Serialised, throttled GET with back-off on HTTP 429. */
  _get(url) {
    const run = async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const wait = Math.max(this.last + MIN_GAP, this.pauseUntil) - Date.now();
        if (wait > 0) await sleep(wait);
        this.last = Date.now();
        try { return await httpGet(url, { type: 'text' }); }
        catch (e) {
          if (e.status === 429) { this.pauseUntil = Date.now() + 60e3 * (attempt + 1); continue; }
          if (e.status === 404 || attempt >= 1) throw e;
          await sleep(1500);
        }
      }
      throw new Error('PriceCharting rate limited');
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  get throttled() { return this.pauseUntil > Date.now(); }

  async search(query) {
    const key = 'pc:s:' + query.toLowerCase();
    const hit = this.cache.get(key);
    if (hit) return hit;
    const { body, url } = await this._get(`${BASE}/search-products?q=${encodeURIComponent(query)}&type=prices`);
    let res;
    if (url.includes('/game/')) {
      const product = parseProduct(body, url.split('?')[0]);
      this.cache.set('pc:p:' + product.url, product, PRODUCT_TTL);
      res = [{ url: product.url, title: product.title || '', console: product.console || '', ungraded: (product.prices.find((p) => p.label === 'Ungraded') || {}).usd || null, direct: true }];
    } else res = parseSearch(body);
    this.cache.set(key, res, SEARCH_TTL);
    return res;
  }

  async product(url) {
    const key = 'pc:p:' + url;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const { body } = await this._get(url);
    const p = parseProduct(body, url);
    this.cache.set(key, p, PRODUCT_TTL);
    return p;
  }

  /** Rank search rows against the identified card. */
  pick(rows, { name, number, setName, firstEdition, sealed }) {
    const nameTok = tokens(name);
    const setTok = tokens(setName || '').filter((t) => !['pokemon', 'and', 'the', 'set'].includes(t));
    const num = number ? String(number).replace(/^0+(?=\d)/, '').toLowerCase() : null;
    let best = null;
    for (const r of rows) {
      const tt = tokens(r.title);
      const ct = tokens(r.console);
      let s = 0;
      s += (nameTok.filter((t) => tt.includes(t)).length / Math.max(1, nameTok.length)) * 4;
      if (num) {
        const m = r.title.match(/#\s*([a-z]*\d+[a-z]?)/i);
        if (m && m[1].replace(/^0+(?=\d)/, '').toLowerCase() === num) s += 5; else if (m) s -= 3;
      }
      if (setTok.length) s += (setTok.filter((t) => ct.includes(t) || tt.includes(t)).length / setTok.length) * 3;
      if (/japanese|chinese|korean|german|french|italian|spanish/i.test(r.console)) s -= 6;
      const isFirst = /1st edition/i.test(r.title);
      if (!sealed) { if (isFirst && !firstEdition) s -= 2.5; if (!isFirst && firstEdition) s -= 2; }
      if (!/pokemon/i.test(r.console)) s -= 4;
      if (!best || s > best.s) best = { s, r };
    }
    if (!best || best.s < 4) return null;
    return { ...best.r, score: best.s };
  }

  async lookup({ name, number, setName, firstEdition }) {
    const queries = [];
    if (number) queries.push(`${name} ${number}`);
    if (setName) queries.push(`${name} ${setName}`);
    queries.push(name);
    for (const q of queries) {
      const rows = await this.search(q);
      const pick = this.pick(rows, { name, number, setName, firstEdition });
      if (pick) {
        const product = await this.product(pick.url);
        return { ...product, matchScore: pick.score, query: q };
      }
    }
    return null;
  }
}

/** Find the guide price matching a slab's grader + grade. */
function gradedPrice(product, grader, grade, label) {
  if (!product || !product.prices.length || grade == null) return null;
  const find = (l) => product.prices.find((p) => p.label.toLowerCase() === l.toLowerCase());
  let hit = null;
  if (grade === 10) {
    if (grader === 'BGS' && label === 'Black Label') hit = find('BGS 10 Black');
    if (!hit && grader === 'CGC' && label === 'Pristine') hit = find('CGC 10 Pristine');
    if (!hit && grader) hit = find(`${grader} 10`);
    if (!hit && !grader) hit = find('PSA 10');
  } else {
    hit = find(`Grade ${grade}`) || (grader ? find(`${grader} ${grade}`) : null);
  }
  return hit ? { label: hit.label, usd: hit.usd } : null;
}

module.exports = { PriceCharting, gradedPrice, parseSearch, parseProduct };
