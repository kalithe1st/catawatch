export class EventEmitter {
  constructor() { this._ev = new Map(); }
  on(name, fn) { if (!this._ev.has(name)) this._ev.set(name, []); this._ev.get(name).push(fn); return this; }
  off(name, fn) { const l = this._ev.get(name); if (l) this._ev.set(name, l.filter((f) => f !== fn)); return this; }
  removeListener(name, fn) { return this.off(name, fn); }
  once(name, fn) { const w = (...a) => { this.off(name, w); fn(...a); }; return this.on(name, w); }
  emit(name, ...args) {
    const l = this._ev.get(name);
    if (!l || !l.length) return false;
    for (const fn of [...l]) { try { fn(...args); } catch (e) { console.warn(e); } }
    return true;
  }
}
export default { EventEmitter };
