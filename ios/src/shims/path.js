export function join(...parts) { return parts.filter(Boolean).join('/').replace(/\/+/g, '/'); }
export function basename(p) { return String(p).replace(/^.*[\\/]/, ''); }
export default { join, basename };
