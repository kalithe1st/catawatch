// Bundles engine + UI into ios/App/web for the iPhone app: `node ios/build.js`
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(__dirname, 'App', 'web');
const shim = (n) => path.join(__dirname, 'src', 'shims', n + '.js');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const common = { bundle: true, minify: true, logLevel: 'warning', absWorkingDir: root };

Promise.all([
  esbuild.build({
    ...common,
    entryPoints: [path.join(__dirname, 'src', 'boot.js')],
    outfile: path.join(out, 'app.js'),
    format: 'iife',
    platform: 'browser',
    target: ['safari15'],
    alias: { fs: shim('fs'), path: shim('path'), events: shim('events'), electron: shim('electron') },
    define: { 'process.env.NODE_ENV': '"production"' },
    inject: [path.join(__dirname, 'src', 'shims', 'process.js')],
  }),
  esbuild.build({
    ...common,
    entryPoints: [path.join(__dirname, 'src', 'app.css')],
    outfile: path.join(out, 'app.css'),
    loader: { '.woff2': 'file', '.woff': 'file' },
    assetNames: 'fonts/[name]',
  }),
]).then(() => {
  fs.copyFileSync(path.join(__dirname, 'src', 'index.html'), path.join(out, 'index.html'));
  const size = fs.readdirSync(out).map((f) => f + ' ' + (fs.statSync(path.join(out, f)).isFile() ? Math.round(fs.statSync(path.join(out, f)).size / 1024) + 'k' : '')).join(', ');
  console.log('ios web bundle:', size);
}).catch(() => process.exit(1));
