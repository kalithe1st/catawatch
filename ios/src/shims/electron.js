// Stand-in for Electron's BrowserWindow, used by main/catawiki.js.
// The native side keeps one hidden WKWebView on catawiki.com (same cookies as the
// in-app bid browser) and runs the fetch() code inside it.
import { call } from '../native.js';

export class BrowserWindow {
  constructor() {
    this._destroyed = false;
    this.webContents = {
      setUserAgent() {},
      setAudioMuted() {},
      executeJavaScript: async (code) => {
        const r = await call('cwEval', { code });
        if (r && r.error) throw new Error(r.error);
        return r && r.value;
      },
    };
  }
  async loadURL(url) {
    const r = await call('cwLoad', { url });
    if (r && r.error) throw new Error(r.error);
  }
  isDestroyed() { return this._destroyed; }
  destroy() { this._destroyed = true; }
}
export default { BrowserWindow };
