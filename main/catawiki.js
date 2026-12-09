'use strict';
/**
 * Catawiki client. Catawiki sits behind bot protection that rejects plain HTTP
 * clients, so all requests run inside a hidden Chromium window on the
 * catawiki.com origin (same JSON endpoints the website itself uses).
 */
const { BrowserWindow } = require('electron');
const { sleep, UA } = require('./util');

const ORIGIN = 'https://www.catawiki.com';
const PARTITION = 'persist:catawiki';

// Pokémon categories (L2) on Catawiki
const POKEMON_CATEGORIES = [1465, 1589, 1672, 1591];
const LANG_ENGLISH = 62468; // spec 929

// Spec 1241 "Trading card type" values, grouped by what we track
const TYPE_GROUPS = {
  raw: [154505, 165727],
  graded: [154503],
  sealed: [154527, 154529, 154533, 165731, 165728, 154531, 165724, 154543, 154539],
};

const SPEC = { condition: 914, type: 1241, character: 1243, cardNumber: 992, language: 929, gradeCompany: 1185, grade: 1187, set: 1371, features: 1370, edition: 906 };

class Catawiki {
  constructor() {
    this.win = null;
    this.ready = null;
    this.buildId = null;
    this.lastOk = 0;
  }

  init() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.win = new BrowserWindow({
        show: false, width: 1200, height: 900,
        webPreferences: { partition: PARTITION, backgroundThrottling: false, contextIsolation: true, sandbox: true, images: false },
      });
      this.win.webContents.setUserAgent(UA);
      this.win.webContents.setAudioMuted(true);
      await this._home();
    })();
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async _home() {
    // robots.txt is a tiny same-origin document to run fetch() from
    await this.win.loadURL(ORIGIN + '/robots.txt');
  }

  async _solve() {
    // Bot challenge: load a real HTML page so the browser can pass it, then return
    try { await this.win.loadURL(ORIGIN + '/en/'); await sleep(4000); } catch {}
    await this._home();
  }

  async _raw(path, type = 'json') {
    const code = `fetch(${JSON.stringify(path)}, {credentials:'include', headers:{accept:${JSON.stringify(type === 'json' ? 'application/json' : 'text/html')}}})
      .then(async r => ({ status: r.status, body: await r.text() }))
      .catch(e => ({ status: 0, body: String(e) }))`;
    return this.win.webContents.executeJavaScript(code, true);
  }

  async get(path, { type = 'json', tries = 3 } = {}) {
    await this.init();
    let last;
    for (let i = 0; i < tries; i++) {
      if (!this.win || this.win.isDestroyed()) throw new Error('Catawiki client closed');
      let res;
      try { res = await this._raw(path, type); } catch (e) { res = { status: 0, body: String(e) }; }
      last = res;
      if (res.status >= 200 && res.status < 300) {
        this.lastOk = Date.now();
        if (type !== 'json') return res.body;
        try { return JSON.parse(res.body); } catch { /* fallthrough to retry */ }
      } else if (res.status === 404) {
        const e = new Error('404 ' + path); e.status = 404; throw e;
      } else if (res.status === 403 || res.status === 429 || res.status === 0) {
        await this._solve();
      }
      await sleep(1000 * (i + 1));
    }
    const e = new Error(`Catawiki request failed (${last && last.status}) ${path}`);
    e.status = last && last.status;
    throw e;
  }

  async getBuildId(force = false) {
    if (this.buildId && !force) return this.buildId;
    const html = await this.get('/en/s?q=pokemon', { type: 'html' });
    const m = html.match(/"buildId":"([^"]+)"/);
    if (!m) throw new Error('Could not find Catawiki build id');
    this.buildId = m[1];
    return this.buildId;
  }

  /** All open lots for a kind ("raw" | "graded" | "sealed"). */
  async searchKind(kind, { english = true, onPage } = {}) {
    const params = ['q=pokemon', 'per_page=200', 'locale=en'];
    for (const c of POKEMON_CATEGORIES) params.push(`filters[l2_categories][]=${c}`);
    if (english) params.push(`filters[${SPEC.language}][]=${LANG_ENGLISH}`);
    for (const t of TYPE_GROUPS[kind]) params.push(`filters[${SPEC.type}][]=${t}`);
    const out = [];
    for (let page = 1; page <= 40; page++) {
      const j = await this.get(`/buyer/api/v1/search?${params.join('&')}&page=${page}`);
      const lots = j.lots || [];
      for (const l of lots) out.push(l);
      if (onPage) onPage(out.length, j.total);
      if (lots.length < 200 || out.length >= (j.total || 0)) break;
      await sleep(250);
    }
    return out;
  }

  /** Live bid state for many lots (batched). */
  async bidding(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 150) {
      const chunk = ids.slice(i, i + 150);
      const j = await this.get(`/buyer/api/v3/bidding/lots?ids=${chunk.join(',')}`);
      for (const l of j.lots || []) out.push(l);
      if (i + 150 < ids.length) await sleep(150);
    }
    return out;
  }

  /** Full lot page data (gallery, specs, description, seller, bid history). */
  async lotDetails(id) {
    let buildId = await this.getBuildId();
    let j;
    try { j = await this.get(`/_next/data/${buildId}/en/l/${id}.json`, { tries: 2 }); }
    catch (e) {
      if (e.status !== 404) throw e;
      buildId = await this.getBuildId(true); // site redeployed
      j = await this.get(`/_next/data/${buildId}/en/l/${id}.json`, { tries: 2 });
    }
    const p = j.pageProps || {};
    const d = p.lotDetailsData || {};
    const images = [];
    for (const g of (p.rawGallery && p.rawGallery.gallery) || []) {
      for (const im of g.images || []) {
        const big = (im.xl && im.xl.url) || (im.l && im.l.url);
        if (big) images.push({ large: big, medium: (im.l && im.l.url) || big });
      }
    }
    const specs = {};
    for (const s of d.specifications || []) specs[s.specificationId] = s.value;
    const bb = p.biddingBlockResponse || {};
    const hist = (bb.biddingHistory && bb.biddingHistory.bids) || [];
    const seller = d.sellerInfo || {};
    return {
      images,
      specs,
      specList: (d.specifications || []).map((s) => ({ name: s.name, value: s.value })),
      description: d.description || '',
      translatedDescription: typeof d.autoTranslatedDescription === 'string' ? d.autoTranslatedDescription : (d.autoTranslatedDescription && (d.autoTranslatedDescription.description || d.autoTranslatedDescription.text)) || '',
      expertsEstimate: d.expertsEstimate || null,
      seller: {
        name: seller.sellerName || seller.userName || '',
        url: seller.url || '',
        country: seller.address && seller.address.country && seller.address.country.shortCode,
        score: seller.score && seller.score.score,
        reviews: seller.score && seller.score.lifetimeCount,
        isPro: !!seller.isPro, isTop: !!seller.isTop,
      },
      bidCount: hist.length,
      bidHistory: hist.slice(0, 25).map((b) => ({ at: b.createdAt, amount: b.localizedBidAmount, bidder: b.bidderName, country: b.country && b.country.code })),
      minBid: bb.localizedMinBidAmount ?? null,
      startBid: bb.localizedStartBidAmount ?? null,
      closeToReserve: bb.closeToReservePrice ?? null,
    };
  }

  async bids(id) {
    const j = await this.get(`/buyer/api/v3/lots/${id}/bids?currency_code=EUR&per_page=200`);
    return j.bids || [];
  }

  /** Shipping rates per region (EUR). */
  async shipping(id) {
    const j = await this.get(`/buyer/api/v2/lots/${id}/shipping?locale=en&currency_code=EUR&amount=100`);
    const rates = {};
    for (const r of (j.shipping && j.shipping.rates) || []) rates[r.region_code] = { name: r.region_name, eur: r.price / 100 };
    const del = j.shipping && j.shipping.estimated_delivery_times && j.shipping.estimated_delivery_times[0];
    return { rates, delivery: del ? `${del.from_days}–${del.to_days} days` : null };
  }

  async commission(id) {
    const j = await this.get(`/fees/api/v1/buyer/lots/${id}/commission?currency_code=EUR`);
    return { pct: (j.variable && j.variable.percentage) || 9, fixed: ((j.fixed && j.fixed.amount) || 300) / 100 };
  }

  destroy() { if (this.win && !this.win.isDestroyed()) this.win.destroy(); }
}

module.exports = { Catawiki, PARTITION, ORIGIN, SPEC, TYPE_GROUPS };
