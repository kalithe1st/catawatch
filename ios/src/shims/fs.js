// In-memory file system backed by the app's Application Support folder.
// boot.js preloads every file before the engine starts; writes are sent to native.
import { call } from '../native.js';

const files = new Map();
export function preload(map) { for (const [k, v] of Object.entries(map || {})) files.set(k, v); }

const base = (p) => String(p).replace(/^.*[\\/]/, '');
const pending = new Map();
let timer = null;
function persist(name) {
  pending.set(name, true);
  clearTimeout(timer);
  timer = setTimeout(flushPending, 50);
}
export function flushPending() {
  clearTimeout(timer);
  const names = [...pending.keys()];
  pending.clear();
  return Promise.all(names.map((n) => (files.has(n) ? call('write', { name: n, data: files.get(n) }) : call('remove', { name: n })).catch((e) => console.warn('write failed', n, e))));
}

export function existsSync(p) { return files.has(base(p)); }
export function readFileSync(p) {
  const n = base(p);
  if (!files.has(n)) { const e = new Error('ENOENT ' + n); e.code = 'ENOENT'; throw e; }
  return files.get(n);
}
export function writeFileSync(p, data) { files.set(base(p), String(data)); if (!base(p).endsWith('.tmp')) persist(base(p)); }
export function renameSync(a, b) {
  const from = base(a), to = base(b);
  files.set(to, files.get(from));
  files.delete(from);
  persist(to);
}
export function mkdirSync() {}
export function unlinkSync(p) { files.delete(base(p)); persist(base(p)); }
export default { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync };
