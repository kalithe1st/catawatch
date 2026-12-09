'use strict';
const fs = require('fs');
const path = require('path');

/** Tiny JSON-file persistence with debounced, atomic writes. */
class JsonStore {
  constructor(dir, name, defaults) {
    this.file = path.join(dir, name + '.json');
    this.data = defaults;
    this._timer = null;
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.data = (defaults && typeof defaults === 'object' && !Array.isArray(defaults))
          ? { ...defaults, ...parsed } : parsed;
      }
    } catch (e) { console.warn('store load failed', name, e.message); }
  }
  save(delay = 1500) {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), delay);
  }
  flush() {
    clearTimeout(this._timer);
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.warn('store save failed', this.file, e.message); }
  }
}

/** Key/value cache with per-entry TTL, persisted. */
class TtlCache {
  constructor(dir, name) {
    this.store = new JsonStore(dir, name, {});
    const now = Date.now();
    for (const [k, v] of Object.entries(this.store.data)) if (!v || v.exp < now) delete this.store.data[k];
  }
  get(key) {
    const v = this.store.data[key];
    if (!v) return undefined;
    if (v.exp < Date.now()) { delete this.store.data[key]; return undefined; }
    return v.val;
  }
  getStale(key) { const v = this.store.data[key]; return v ? v.val : undefined; }
  set(key, val, ttlMs) { this.store.data[key] = { val, exp: Date.now() + ttlMs }; this.store.save(4000); }
  flush() { this.store.flush(); }
}

module.exports = { JsonStore, TtlCache };
