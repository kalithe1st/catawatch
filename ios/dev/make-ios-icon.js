// Renders ios/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png (full-bleed, iOS rounds the corners)
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 512 512">
<defs><radialGradient id="g" cx="35%" cy="30%" r="85%"><stop offset="0" stop-color="#ffd767"/><stop offset=".45" stop-color="#f59a2f"/><stop offset="1" stop-color="#5f8fb0"/></radialGradient></defs>
<rect width="512" height="512" fill="url(#g)"/>
<circle cx="256" cy="256" r="150" fill="#121212"/>
<g transform="translate(256 256) scale(9) translate(-12 -12)" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
<path d="M14 4l6 6M11.5 6.5l6 6M13 5l-6.5 6.5 6 6L19 11M9.5 14.5L3 21"/></g></svg>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 1024, height: 1024, useContentSize: true, frame: false, webPreferences: { offscreen: true, zoomFactor: 1 } });
  await w.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:#f59a2f">${svg}</body></html>`));
  await new Promise((r) => setTimeout(r, 700));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(path.join(__dirname, '..', 'App', 'Assets.xcassets', 'AppIcon.appiconset', 'icon-1024.png'), img.resize({ width: 1024, height: 1024 }).toPNG());
  app.quit();
});
