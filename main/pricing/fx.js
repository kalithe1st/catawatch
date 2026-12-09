'use strict';
const { httpGet } = require('../util');

/** USD→EUR rate (ECB via frankfurter), cached 12h with a sane fallback. */
class Fx {
  constructor(cache) { this.cache = cache; this.usdEur = cache.getStale('fx:usdeur') || 0.92; }
  async refresh() {
    const hit = this.cache.get('fx:usdeur');
    if (hit) { this.usdEur = hit; return hit; }
    try {
      const { body } = await httpGet('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR');
      if (body && body.rates && body.rates.EUR) { this.usdEur = body.rates.EUR; this.cache.set('fx:usdeur', this.usdEur, 12 * 3600e3); }
    } catch (e) { console.warn('fx refresh failed', e.message); }
    return this.usdEur;
  }
  eur(usd) { return usd == null ? null : Math.round(usd * this.usdEur * 100) / 100; }
}

module.exports = { Fx };
