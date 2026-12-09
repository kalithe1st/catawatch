'use strict';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Concurrency-limited async queue with priorities (lower number = sooner). */
class TaskQueue {
  constructor({ concurrency = 2, delay = 0 } = {}) {
    this.concurrency = concurrency;
    this.delay = delay;
    this.running = 0;
    this.items = [];
    this.keys = new Map(); // key -> item (dedupe)
  }
  push(key, fn, priority = 100) {
    const existing = key && this.keys.get(key);
    if (existing) {
      if (priority < existing.priority) {
        existing.priority = priority;
        this.items.sort((a, b) => a.priority - b.priority);
      }
      return existing.promise;
    }
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const item = { key, fn, priority, resolve, reject, promise };
    this.items.push(item);
    this.items.sort((a, b) => a.priority - b.priority);
    if (key) this.keys.set(key, item);
    this._pump();
    return promise;
  }
  get size() { return this.items.length + this.running; }
  _pump() {
    while (this.running < this.concurrency && this.items.length) {
      const item = this.items.shift();
      this.running++;
      (async () => {
        try { item.resolve(await item.fn()); }
        catch (e) { item.reject(e); }
        finally {
          if (item.key) this.keys.delete(item.key);
          if (this.delay) await sleep(this.delay);
          this.running--;
          this._pump();
        }
      })();
    }
  }
}

function normalize(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(/'s\b/g, 's')
    .replace(/'/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9.\/#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(s) {
  return normalize(s).replace(/[\/#.]/g, ' ').split(' ').filter(Boolean);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function httpGet(url, { type = 'json', timeout = 30000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...headers }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) { const e = new Error(`HTTP ${res.status} for ${url}`); e.status = res.status; throw e; }
    const body = type === 'json' ? await res.json() : await res.text();
    return { body, url: res.url };
  } finally { clearTimeout(t); }
}

async function retry(fn, tries = 3, base = 800) {
  let err;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { err = e; if (e && e.status === 404) break; await sleep(base * (i + 1)); }
  }
  throw err;
}

module.exports = { sleep, TaskQueue, normalize, tokens, httpGet, retry, UA };
