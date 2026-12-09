// Renders build/icon.png (512px) from the in-app logo: `npx electron scripts/make-icon.js`
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><radialGradient id="g" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#ffd767"/><stop offset=".45" stop-color="#f59a2f"/><stop offset="1" stop-color="#5f8fb0"/></radialGradient></defs>
<rect x="16" y="16" width="480" height="480" rx="120" fill="url(#g)"/>
<circle cx="256" cy="256" r="168" fill="#121212"/>
<g transform="translate(256 256) scale(10) translate(-12 -12)" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
<path d="M14 4l6 6M11.5 6.5l6 6M13 5l-6.5 6.5 6 6L19 11M9.5 14.5L3 21"/></g></svg>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 512, height: 512, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`));
  await new Promise((r) => setTimeout(r, 600));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), img.resize({ width: 512, height: 512 }).toPNG());
  app.quit();
});
