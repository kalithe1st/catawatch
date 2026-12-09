export { html, render, useState, useEffect, useMemo, useRef, useCallback } from '../node_modules/htm/preact/standalone.module.js';
import { html } from '../node_modules/htm/preact/standalone.module.js';

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;

export const fmtLeft = (ms) => {
  if (ms == null || isNaN(ms)) return '—';
  if (ms <= 0) return 'Ended';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d >= 1) return `${d}d ${h}h`;
  if (h >= 1) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
};

export const leftClass = (ms) => (ms <= 0 ? '' : ms < 10 * MIN ? 'urgent' : ms < HOUR ? 'soon' : '');

export const eur = (v, dec) => {
  if (v == null || isNaN(v)) return '—';
  const d = dec != null ? dec : Math.abs(v) < 100 && v % 1 !== 0 ? 2 : 0;
  return '€' + Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
export const usd = (v) => (v == null ? '—' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: v < 100 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0 }));

/** Big money number in the reference style: small currency, big integer, small fraction. */
export const Money = ({ v, cur = '€', cls = '' }) => {
  if (v == null || isNaN(v)) return html`<span class="money ${cls}">—</span>`;
  const neg = v < 0;
  const a = Math.abs(v);
  const int = Math.floor(a);
  const frac = Math.round((a - int) * 100);
  return html`<span class="money ${cls}"><small>${neg ? '-' : ''}${cur}</small>${int.toLocaleString('en-US')}${frac ? html`<span class="frac">.${String(frac).padStart(2, '0')}</span>` : ''}</span>`;
};

export const ago = (t) => {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};

/** Single shared 1s ticker that updates every countdown in the DOM directly (no re-render). */
export function startTicker() {
  const tick = () => {
    const now = Date.now();
    for (const el of document.querySelectorAll('[data-end]')) {
      const left = Number(el.dataset.end) - now;
      const t = el.querySelector('.t') || el;
      const txt = fmtLeft(left);
      if (t.innerHTML !== txt) t.innerHTML = txt;
      el.classList.toggle('urgent', left > 0 && left < 10 * MIN);
      el.classList.toggle('soon', left >= 10 * MIN && left < HOUR);
    }
    for (const el of document.querySelectorAll('[data-cd]')) {
      const left = Math.max(0, Number(el.dataset.cd) - now);
      const s = Math.floor(left / 1000);
      const parts = [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
      el.querySelectorAll('b').forEach((b, i) => { const v = String(parts[i]).padStart(2, '0'); if (b.innerHTML !== v) b.innerHTML = v; });
      el.classList.toggle('urgent', left > 0 && left < 10 * MIN);
    }
  };
  tick();
  return setInterval(tick, 1000);
}

export const TimeLeft = ({ end, icon = true }) => html`<span class="timeleft ${leftClass((end || 0) - Date.now())}" data-end=${end || 0}>${icon ? Icon.clock : ''}<span class="t" dangerouslySetInnerHTML=${{ __html: fmtLeft((end || 0) - Date.now()) }}></span></span>`;

export const Conf = ({ v }) => {
  const n = Math.round((v || 0) * 5);
  const cls = v >= 0.8 ? '' : v >= 0.55 ? 'mid' : 'low';
  return html`<span class="conf ${cls}" title=${`Match confidence ${Math.round((v || 0) * 100)}%`}>${[0, 1, 2, 3, 4].map((i) => html`<i class=${i < n ? 'on' : ''}></i>`)}</span>`;
};

const svg = (d, extra = '') => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: d + extra }}></svg>`;
export const Icon = {
  menu: svg('<path d="M5 8h14M5 12h10M5 16h14"/>'),
  arrow: svg('<path d="M7 17L17 7M9 7h8v8"/>'),
  refresh: svg('<path d="M20 11a8 8 0 0 0-14.9-3.9M4 5v4h4M4 13a8 8 0 0 0 14.9 3.9M20 19v-4h-4"/>'),
  bell: svg('<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>'),
  bellOff: svg('<path d="M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l1.5 2H8M10 20a2 2 0 0 0 4 0M3 3l18 18"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  star: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  starFill: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>`,
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  filter: svg('<path d="M4 6h16M7 12h10M10 18h4"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  ext: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  card: svg('<rect x="6" y="3.5" width="12" height="17" rx="2"/><path d="M9 8h6M9 12h6"/>'),
  slab: svg('<rect x="5.5" y="2.5" width="13" height="19" rx="2"/><path d="M5.5 7h13M9 11h6v6H9z"/>'),
  box: svg('<path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/>'),
  flame: svg('<path d="M12 21c-3.9 0-7-2.8-7-6.5 0-3.3 2.6-5.6 4-8.5.7 2 1.8 3 3 3.5 0-2 .8-4.5 3-6 .3 3 4 5.6 4 10 0 4.2-3.1 7.5-7 7.5z"/>'),
  wallet: svg('<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h14v-11H6.5A2.5 2.5 0 0 1 4 7.5z"/><circle cx="16" cy="13.5" r="1.2"/>'),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  gavel: svg('<path d="M14 4l6 6M11.5 6.5l6 6M13 5l-6.5 6.5 6 6L19 11M9.5 14.5L3 21"/>'),
};

export const kindIcon = (k) => (k === 'graded' ? Icon.slab : k === 'sealed' ? Icon.box : Icon.card);
export const kindLabel = { raw: 'Raw card', graded: 'Graded', sealed: 'Sealed' };

export function Sparkline({ points, w = 300, h = 56, stroke = '#121212' }) {
  if (!points || points.length < 2) return null;
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = (x) => ((x - x0) / (x1 - x0 || 1)) * w;
  const Y = (y) => h - 4 - ((y - y0) / (y1 - y0 || 1)) * (h - 8);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return html`<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <path d="${d} L${w},${h} L0,${h} Z" fill="rgba(255,122,26,.10)" stroke="none" />
    <path d=${d} fill="none" stroke=${stroke} stroke-width="1.6" vector-effect="non-scaling-stroke" />
    <circle cx=${X(last[0])} cy=${Y(last[1])} r="3" fill="#ff7a1a" />
  </svg>`;
}
