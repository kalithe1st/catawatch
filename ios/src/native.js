// Bridge to the Swift host (WKScriptMessageHandlerWithReply named "native").
// Every call returns a Promise with the native reply.
const handler = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native;

export function call(op, args = {}) {
  const h = handler();
  if (!h) return Promise.reject(new Error('native bridge missing'));
  return Promise.resolve(h.postMessage({ op, ...args }));
}

// Native → JS events: Swift runs `window.__native.emit(name, payload)`.
const listeners = new Map();
window.__native = {
  emit(name, payload) { for (const fn of listeners.get(name) || []) { try { fn(payload); } catch (e) { console.warn(e); } } },
};
export function onNative(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}

// The page runs from the app bundle, so every web request is cross-origin and would be
// blocked by CORS. Route absolute http(s) requests through native URLSession instead.
const pageFetch = window.fetch ? window.fetch.bind(window) : null;
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (!/^https?:\/\//i.test(url)) return pageFetch(input, init);
  const headers = {};
  if (init.headers) for (const [k, v] of Object.entries(init.headers)) headers[k] = String(v);
  const r = await call('fetch', { url, headers, method: init.method || 'GET', timeout: 30 });
  if (r.error) throw new TypeError(r.error);
  const body = r.body || '';
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    url: r.url || url,
    headers: { get: (k) => (r.headers || {})[String(k).toLowerCase()] || null },
    text: async () => body,
    json: async () => JSON.parse(body),
  };
};
