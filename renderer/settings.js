import { html, useState } from './lib.js';

const COUNTRIES = [['nl', 'Netherlands'], ['be', 'Belgium'], ['de', 'Germany'], ['fr', 'France'], ['it', 'Italy'], ['es', 'Spain'], ['pt', 'Portugal'], ['at', 'Austria'], ['dk', 'Denmark'], ['se', 'Sweden'], ['fi', 'Finland'], ['ie', 'Ireland'], ['pl', 'Poland'], ['cz', 'Czechia'], ['gr', 'Greece'], ['lu', 'Luxembourg'], ['ch', 'Switzerland'], ['gb', 'United Kingdom'], ['us', 'United States'], ['other', 'Other (rest of world)']];

export function Settings({ settings, save, onClose }) {
  const [s, setS] = useState({ ...settings, endingText: (settings.endingMinutes || []).join(', ') });
  const set = (k, v, persist = true) => { const n = { ...s, [k]: v }; setS(n); if (persist) save({ [k]: v }); };
  const num = (k) => (e) => { const v = Number(e.target.value); if (!isNaN(v)) set(k, v); };
  const Toggle = ({ k, children }) => html`<span class="toggle ${s[k] ? 'on' : ''}" onClick=${() => set(k, !s[k])}><span class="sw"></span>${children}</span>`;
  return html`<div class="overlay" onClick=${onClose}></div>
  <div class="modal">
    <div style="display:flex;align-items:flex-start;gap:12px">
      <div><h3>Settings</h3><div class="hint">Changes apply immediately and re-score every lot.</div></div>
      <button class="bpill" style="margin-left:auto" onClick=${onClose}>Done</button>
    </div>
    <div class="sgrid">
      <div class="sitem"><label>Ship to</label>
        <select value=${s.country} onChange=${(e) => set('country', e.target.value)}>${COUNTRIES.map(([c, n]) => html`<option value=${c}>${n}</option>`)}</select>
        <span class="hint">Shipping cost per lot is read from Catawiki for this destination.</span></div>
      <div class="sitem"><label>Market price for raw cards</label>
        <select value=${s.rawRef} onChange=${(e) => set('rawRef', e.target.value)}>
          <option value="cm_trend">Cardmarket trend</option><option value="cm_avg30">Cardmarket 30-day average</option>
          <option value="tcg">TCGplayer market (converted to €)</option><option value="low">Lowest of Cardmarket / TCGplayer</option><option value="avg">Average of Cardmarket / TCGplayer</option>
        </select><span class="hint">Graded slabs use PriceCharting's price for the exact grade.</span></div>
      <div class="sitem"><label>Deal threshold: ${s.dealThreshold}% under market</label>
        <input type="range" min="5" max="60" step="1" value=${s.dealThreshold} onInput=${(e) => set('dealThreshold', Number(e.target.value), false)} onChange=${num('dealThreshold')} />
        <span class="hint">Total cost (bid + fees + shipping) must be at least this far below market.</span></div>
      <div class="sitem"><label>Target margin for "bid up to": ${s.targetMargin}%</label>
        <input type="range" min="0" max="50" step="1" value=${s.targetMargin} onInput=${(e) => set('targetMargin', Number(e.target.value), false)} onChange=${num('targetMargin')} />
        <span class="hint">The suggested max bid that still leaves this margin.</span></div>
      <div class="sitem"><label>Minimum margin (€)</label>
        <input type="number" min="0" max="10000" value=${s.minProfit ?? 10} onChange=${num('minProfit')} />
        <span class="hint">A deal must leave at least this many euros after fees & shipping (hides €2 "deals").</span></div>
      <div class="sitem"><label>Minimum match confidence: ${s.minConfidence}%</label>
        <input type="range" min="0" max="100" step="5" value=${s.minConfidence} onInput=${(e) => set('minConfidence', Number(e.target.value), false)} onChange=${num('minConfidence')} />
        <span class="hint">Lots matched with less confidence are never flagged as deals.</span></div>
      <div class="sitem"><label>Condition</label>
        <${Toggle} k="conditionAdjust">Value cards by condition (EX 80%, GD 60%, LP 50%, PL 35%, Poor 20% of NM)<//>
        <${Toggle} k="excludeDamaged">Never call Played / Poor / damaged cards a deal<//>
        <span class="hint">Market prices assume Near Mint. Condition comes from the listing and is downgraded when the description mentions creases, bends, tears, water damage, ink, scratches or whitening (English, Dutch, German, French, Italian, Spanish).</span></div>
      <div class="sitem"><label>Deal alerts</label>
        <${Toggle} k="notifyDeals">Notify me about new deals<//>
        <span class="hint">Only for deals ending within</span>
        <input type="number" min="1" max="168" value=${s.dealAlertWindowH} onChange=${num('dealAlertWindowH')} /><span class="hint">hours (early bids are always low, so far-off auctions are noise).</span></div>
      <div class="sitem"><label>Ending-soon alerts (watchlist)</label>
        <${Toggle} k="notifyEnding">Notify before watched lots close<//>
        <input type="text" value=${s.endingText} onInput=${(e) => setS({ ...s, endingText: e.target.value })} onChange=${(e) => { const arr = e.target.value.split(/[,\s]+/).map(Number).filter((n) => n > 0 && n < 1440); save({ endingMinutes: arr }); }} />
        <span class="hint">Minutes before the end, comma-separated (e.g. 15, 3).</span></div>
      <div class="sitem"><label>Sound</label><${Toggle} k="sound">Play the notification sound<//></div>
      <div class="sitem"><label>Full rescan every</label>
        <input type="number" min="1" max="60" value=${s.sweepMinutes} onChange=${num('sweepMinutes')} /><span class="hint">minutes, to pick up new lots. Bids refresh continuously (every 10s for lots in their final minutes).</span></div>
      <div class="sitem"><label>Fallback shipping (€)</label>
        <input type="number" min="0" max="200" value=${s.defaultShipping} onChange=${num('defaultShipping')} /><span class="hint">Used until a lot's real shipping cost has loaded.</span></div>
    </div>
  </div>`;
}
