import { html, useState, useEffect, useRef, Icon, Money, Conf, eur, usd, fmtLeft, Sparkline, kindLabel } from './lib.js';

const api = window.api;
const COUNTRY_NAMES = { nl: 'Netherlands', be: 'Belgium', de: 'Germany', fr: 'France', it: 'Italy', es: 'Spain', pt: 'Portugal', ch: 'Switzerland' };

const Link = ({ href, children }) => html`<a class="lnk" style="cursor:pointer" onClick=${() => api.openExternal(href)}>${children} ${Icon.ext}</a>`;

function Gallery({ images, onZoom }) {
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [images.length]);
  if (!images.length) return null;
  const cur = images[Math.min(i, images.length - 1)];
  return html`<div class="gallery">
    <div class="main" onClick=${() => onZoom(cur.large)}><img src=${cur.medium || cur.large} /></div>
    ${images.length > 1 && html`<div class="strip">${images.map((im, k) => html`<button class=${k === i ? 'on' : ''} onClick=${() => setI(k)}><img src=${im.medium} loading="lazy" /></button>`)}</div>`}
  </div>`;
}

function Countdown({ end }) {
  const left = Math.max(0, (end || 0) - Date.now());
  const s = Math.floor(left / 1000);
  const parts = [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
  return html`<div class="countdown" data-cd=${end || 0}>${['days', 'hours', 'min', 'sec'].map((l, k) => html`<div><b dangerouslySetInnerHTML=${{ __html: String(parts[k]).padStart(2, '0') }}></b><span>${l}</span></div>`)}</div>`;
}

function CardmarketBox({ cm, name, sealed }) {
  const url = `https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(name || '')}`;
  return html`<div class="box">
    <h4>Cardmarket ${cm && cm.variant && cm.variant !== 'Normal' ? `· ${cm.variant}` : ''}<${Link} href=${(cm && cm.url) || url}>Open<//></h4>
    ${cm ? html`
      <div class="pbig">${eur(cm.trend || cm.avg30 || cm.avg)}<small>trend</small></div>
      <table class="ptable" style="margin-top:8px"><tbody>
        ${[['30-day average', cm.avg30], ['7-day average', cm.avg7], ['1-day average', cm.avg1], ['Average sell price', cm.avg], ['Lowest listing', cm.low]].filter((r) => r[1] != null).map(([l, v]) => html`<tr><td>${l}</td><td>${eur(v)}</td></tr>`)}
      </tbody></table>
      ${sealed && cm.name ? html`<div class="na" style="margin-top:8px">Matched: ${cm.name}</div>` : ''}` : html`<div class="na">No Cardmarket price found for this item.</div>`}
  </div>`;
}

function TcgBox({ tcg, fx, sealed }) {
  const href = tcg ? (tcg.url || (tcg.productId ? `https://www.tcgplayer.com/product/${tcg.productId}` : null)) : null;
  return html`<div class="box">
    <h4>TCGplayer ${tcg && tcg.variant ? `· ${tcg.variant.replace(/([a-z])([A-Z])/g, '$1 $2')}` : ''}${href && html`<${Link} href=${href}>Open<//>`}</h4>
    ${tcg ? html`
      <div class="pbig">${usd(tcg.market || tcg.mid)}<small>market · ${eur((tcg.market || tcg.mid) * fx)}</small></div>
      <table class="ptable" style="margin-top:8px"><tbody>
        ${[['Low', tcg.low], ['Mid', tcg.mid], ['High', tcg.high]].filter((r) => r[1] != null).map(([l, v]) => html`<tr><td>${l}</td><td class="mut">${eur(v * fx)}</td><td>${usd(v)}</td></tr>`)}
      </tbody></table>
      ${sealed && tcg.name ? html`<div class="na" style="margin-top:8px">Matched: ${tcg.name}</div>` : ''}` : html`<div class="na">No TCGplayer price found for this item.</div>`}
  </div>`;
}

function GradedBox({ pc, fx, parsed, kind, loading }) {
  const [sel, setSel] = useState(null);
  if (!pc) return html`<div class="box"><h4>Graded prices · PriceCharting</h4>${loading ? html`<div class="loading-line"></div><div class="na" style="margin-top:8px">Looking up PSA / BGS / CGC prices…</div>` : html`<div class="na">No graded price data found for this card.</div>`}</div>`;
  const hitLabel = (() => {
    if (kind !== 'graded' || parsed.grade == null) return null;
    if (parsed.grade === 10) {
      const want = parsed.grader === 'BGS' && parsed.label === 'Black Label' ? 'BGS 10 Black' : parsed.grader === 'CGC' && parsed.label === 'Pristine' ? 'CGC 10 Pristine' : `${parsed.grader} 10`;
      return (pc.prices.find((p) => p.label.toLowerCase() === want.toLowerCase()) || pc.prices.find((p) => p.label === `${parsed.grader} 10`) || {}).label;
    }
    return `Grade ${parsed.grade}`;
  })();
  const histKey = sel || (hitLabel && pc.history[hitLabel] ? hitLabel : pc.history['PSA 10'] ? 'PSA 10' : 'Ungraded');
  return html`<div class="box">
    <h4>Graded prices · PriceCharting<${Link} href=${pc.url}>Open<//></h4>
    <div class="na" style="margin:-6px 0 8px">${pc.title}${pc.console ? ` · ${pc.console}` : ''}</div>
    <table class="ptable"><tbody>
      ${pc.prices.map((p) => html`<tr class=${p.label === hitLabel ? 'hit' : ''} style="cursor:${pc.history[p.label] ? 'pointer' : 'default'}" onClick=${() => pc.history[p.label] && setSel(p.label)}>
        <td>${p.label}${pc.history[p.label] ? html` <span style="color:var(--orange);font-size:10px">${histKey === p.label ? '●' : '○'}</span>` : ''}</td><td class="mut">${usd(p.usd)}</td><td>${eur(p.usd * fx)}</td></tr>`)}
    </tbody></table>
    ${pc.history[histKey] && html`<div class="na" style="margin-top:10px">${histKey} price history (monthly, USD)</div><${Sparkline} points=${pc.history[histKey]} />`}
  </div>`;
}

function MatchBox({ lot, onChanged }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [open, setOpen] = useState(false);
  const m = lot.match;
  useEffect(() => {
    if (!q.trim()) { setRes([]); return; }
    const t = setTimeout(() => api.searchMatch(lot.id, q).then(setRes), 180);
    return () => clearTimeout(t);
  }, [q]);
  const pick = async (r) => {
    await api.setMatch(lot.id, { source: r.source, id: r.id });
    setOpen(false); setQ(''); onChanged();
  };
  const reset = async () => { await api.setMatch(lot.id, null); onChanged(); };
  return html`<div class="box">
    <h4>Price match ${m && html`<${Conf} v=${m.confidence} />`}${m && m.manual ? html`<a class="lnk" style="cursor:pointer" onClick=${reset}>auto-match</a>` : ''}</h4>
    ${m ? html`<div class="matchbox">
      ${m.image && html`<div class="cimg"><img src=${m.image} loading="lazy" /></div>`}
      <div class="meta">
        <b>${m.name}</b>
        <span>${m.setName || ''}${m.number ? ` · #${m.number}${m.setTotal ? '/' + m.setTotal : ''}` : ''}</span>
        ${m.rarity && html`<span class="na">${m.rarity}</span>`}
        <span class="na">${Math.round(m.confidence * 100)}% confidence${m.manual ? ' · set manually' : ''}</span>
        ${lot.parsed && lot.parsed.lotCount > 1 && html`<span style="color:#c0392b;font-size:12px">Multi-card lot (${lot.parsed.lotCount} cards): price shown is for one card only.</span>`}
        <div><button class="bpill ghost" style="height:30px;font-size:12px" onClick=${() => setOpen(!open)}>${open ? 'Cancel' : 'Wrong match? Fix it'}</button></div>
      </div>
    </div>` : html`<div class="na">Couldn't identify this item automatically.</div><div style="margin-top:8px"><button class="bpill ghost" style="height:30px;font-size:12px" onClick=${() => setOpen(true)}>Pick the card manually</button></div>`}
    ${open && html`<div class="fix">
      <input autofocus placeholder=${lot.kind === 'sealed' ? 'Search Cardmarket sealed products…' : 'Search card name + number, e.g. "charizard 4 base"'} value=${q} onInput=${(e) => setQ(e.target.value)} />
      <div class="res">
        ${(q ? res : (m && m.alternatives) || []).map((r) => html`<button onClick=${() => pick(r)}>
          ${r.thumb ? html`<img src=${r.thumb} loading="lazy" />` : ''}
          <span><div>${r.name}${r.number ? ' #' + r.number : ''}</div><div class="s">${r.setName || ''}${r.price ? ' · ' + eur(r.price) : ''}</div></span>
        </button>`)}
      </div>
    </div>`}
  </div>`;
}

const COND_OPTS = [['m', 'Mint'], ['nm', 'NM'], ['ex', 'EX'], ['gd', 'GD'], ['lp', 'LP'], ['pl', 'PL'], ['poor', 'Poor']];
function ConditionBox({ lot, onChanged }) {
  const c = (lot.parsed || {}).cond;
  if (!c) return null;
  const sev = c.rank >= 5 ? 'sev-bad' : c.rank >= 2 ? 'sev-mid' : '';
  const set = (key) => api.setCondition(lot.id, key).then(onChanged);
  const why = c.source === 'description' ? `Listed as ${c.stated || 'unknown'}, but the description points to worse.`
    : c.source === 'manual' ? 'You set this condition.'
    : c.source === 'assumed' ? 'Seller states no condition: assumed Near Mint. Check the photos.'
    : `As stated by the seller.${lot.details ? ' No damage words found in the description.' : ' Description not loaded yet.'}`;
  return html`<div class="box">
    <h4>Condition${c.source === 'manual' ? html`<a class="lnk" style="cursor:pointer" onClick=${() => set(null)}>Reset to auto</a>` : ''}</h4>
    <div class="condhead"><span class="pbig ${sev}">${c.label}</span><span class="na">valued at ${Math.round(c.mult * 100)}% of Near Mint</span></div>
    <div class="na" style="margin-top:4px">${why}</div>
    ${c.issues.length > 0 && html`<div class="issues">${c.issues.map((i) => html`<div class="issue"><b>${i.issue}</b><q>${i.snippet}</q></div>`)}</div>`}
    <div class="condscale">${COND_OPTS.map(([k, l]) => html`<button class="${c.key === k ? 'on' : ''} ${c.statedKey === k ? 'stated' : ''}" title=${c.statedKey === k ? 'Stated by seller' : ''} onClick=${() => set(k)}>${l}</button>`)}</div>
    <div class="na" style="margin-top:8px;font-size:11.5px">Seen something in the photos? Pick the real condition and the value updates.</div>
  </div>`;
}

export function Detail({ id, onClose, onWatch, settings }) {
  const [lot, setLot] = useState(null);
  const [zoom, setZoom] = useState(null);
  const timer = useRef(null);
  const load = (refresh) => api.getLot(id, refresh).then((l) => l && setLot(l));
  useEffect(() => {
    setLot(null);
    load(true);
    const reload = () => { clearTimeout(timer.current); timer.current = setTimeout(() => load(false), 150); };
    const off1 = api.onLotUpdated((lid) => { if (lid === id) reload(); });
    const off2 = api.onPatch((p) => { if (p.some((x) => x.id === id)) reload(); });
    return () => { off1(); off2(); clearTimeout(timer.current); };
  }, [id]);

  if (!lot) return html`<div class="overlay" onClick=${onClose}></div><div class="drawer"><div class="loading-line"></div></div>`;

  const d = lot.details || {};
  const images = d.images && d.images.length ? d.images : lot.thumb ? [{ large: lot.thumb.replace('cw_thumb2', 'cw_large'), medium: lot.thumb.replace('cw_thumb2', 'cw_ldp_l') }] : [];
  const deal = lot.deal || {};
  const p = lot.prices || {};
  const fx = lot.fx || 0.92;
  const parsed = lot.parsed || {};
  const country = (settings && settings.country) || 'nl';
  const ended = (lot.end || 0) <= Date.now() || lot.closed;
  const nameForSearch = lot.match ? `${lot.match.name}${lot.kind !== 'sealed' && lot.match.setName ? ' ' + lot.match.setName : ''}` : lot.title;

  return html`<div class="overlay" onClick=${onClose}></div>
  <div class="drawer">
    <div class="dr-head">
      <div style="min-width:0">
        <h3>${lot.title}</h3>
        <div class="sub">
          <span class="tag" style="background:#121212;color:#fff">${kindLabel[lot.kind]}</span>
          ${parsed.grader && html`<span class="tag" style="background:#fff;color:#121212;font-weight:600">${parsed.grader} ${parsed.grade ?? ''}${parsed.label ? ' ' + parsed.label : ''}</span>`}
          <span>${lot.subtitle}</span>
          ${lot.isDeal && html`<span class="tag" style="background:#ffb020;color:#241600;font-weight:600">Deal</span>`}
        </div>
      </div>
      <div class="acts">
        <button class="bpill ghost ${lot.watched ? 'on' : ''}" onClick=${() => { onWatch(lot.id, !lot.watched); setLot({ ...lot, watched: !lot.watched }); }}>${lot.watched ? Icon.starFill : Icon.star} ${lot.watched ? 'Watching' : 'Watch'}</button>
        <button class="bpill" onClick=${() => api.openLot(lot.url)} title="Opens Catawiki inside the app. Log in once there and you can bid.">${Icon.gavel} Bid on Catawiki</button>
        <button class="ibtn" onClick=${onClose}>${Icon.x}</button>
      </div>
    </div>
    ${(!lot.details) && html`<div class="loading-line"></div>`}
    <div class="dr-body">
      <div class="col">
        <div class="box" style="padding:12px"><${Gallery} images=${images} onZoom=${setZoom} /></div>
        <div class="box">
          <h4>${ended ? 'Auction ended' : 'Time left'}</h4>
          <${Countdown} end=${lot.end} />
          <div class="bidrow">
            <div><div class="na">${lot.hasBids ? 'Current bid' : 'Starting bid'}</div><${Money} v=${lot.bid} /></div>
            <div style="text-align:right;font-size:12.5px;line-height:1.6">
              ${lot.reserveSet ? html`<div style="color:${lot.reserveMet === false ? '#c0392b' : '#1e8a55'}">${lot.reserveMet === false ? 'Reserve not met' : lot.reserveMet ? 'Reserve met' : 'Has reserve'}</div>` : html`<div class="na">No reserve</div>`}
              <div class="na">${d.bidHistory ? `${d.bidHistory.length}${d.bidHistory.length >= 25 ? '+' : ''} bids · ` : ''}${lot.favorites ?? 0} following</div>
              <div class="na">Ends ${lot.end ? new Date(lot.end).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}</div>
            </div>
          </div>
        </div>
        ${d.bidHistory && d.bidHistory.length > 0 && html`<div class="box"><h4>Bid history</h4><div class="hist">
          ${d.bidHistory.map((b) => html`<div><b>${eur(b.amount)}</b><span>Bidder ${b.bidder} ${b.country ? '· ' + b.country.toUpperCase() : ''}</span><span>${fmtLeft(Date.now() - Date.parse(b.at)).replace('Ended', 'now')} ago</span></div>`)}
        </div></div>`}
        ${d.seller && html`<div class="box"><h4>Seller<${Link} href=${d.seller.url}>Profile<//></h4><dl class="kv">
          <dt>Name</dt><dd>${d.seller.name}${d.seller.isPro ? ' · Pro' : ''}${d.seller.isTop ? ' · Top' : ''}</dd>
          ${d.seller.score != null && html`<dt>Rating</dt><dd>${d.seller.score}% (${d.seller.reviews} reviews)</dd>`}
          ${d.seller.country && html`<dt>Ships from</dt><dd>${d.seller.country.toUpperCase()}</dd>`}
          ${lot.shipping && lot.shipping.delivery && html`<dt>Delivery</dt><dd>${lot.shipping.delivery}</dd>`}
        </dl></div>`}
      </div>

      <div class="col">
        <div class="box">
          <h4>Is it worth a bid?</h4>
          <dl class="kv">
            <dt>${lot.hasBids ? 'Current bid' : 'Starting bid'}</dt><dd>${eur(lot.bid, 2)}</dd>
            <dt>Buyer protection (${lot.fee ? lot.fee.pct : 9}% + ${eur(lot.fee ? lot.fee.fixed : 3, 2)})</dt><dd>${eur(deal.fee, 2)}</dd>
            <dt>Shipping to ${COUNTRY_NAMES[country] || country.toUpperCase()}${deal.shipEst ? ' (estimate)' : ''}</dt><dd>${eur(deal.ship, 2)}</dd>
            <dt class="total">Total cost now</dt><dd class="total">${eur(deal.cost, 2)}</dd>
            ${deal.refNm && deal.ref != null && deal.refNm > deal.ref + 0.01 ? html`<dt>Near Mint value</dt><dd class="na">${eur(deal.refNm, 2)}</dd>` : ''}
            <dt class="total">Market value${deal.refLabel ? html` <span class="na" style="font-weight:400">(${deal.refLabel})</span>` : ''}</dt><dd class="total">${deal.ref != null ? eur(deal.ref, 2) : '—'}</dd>
          </dl>
          ${deal.ref != null ? html`<div class="verdict ${deal.isDeal ? 'good' : deal.discount < 0 ? 'bad' : ''}">
            <div class="big">${deal.discount >= 0 ? '−' : '+'}${Math.abs(Math.round(deal.discount))}%</div>
            <div class="txt">
              <b>${deal.isDeal ? 'Good deal right now' : deal.damaged && deal.discount >= 0 ? 'Cheap, but in bad condition' : deal.discount >= 0 ? 'Below market, under your deal threshold' : 'Already above market value'}</b><br />
              ${deal.maxBid > 0 ? html`Bid up to <b>${eur(deal.maxBid, 0)}</b> to keep a ${settings ? settings.targetMargin : 15}% margin after fees & shipping.` : 'No profitable bid left at this market value.'}
              ${deal.reserveBlocked ? html`<br />Reserve price not met yet.` : ''}
              ${deal.damaged ? html`<br /><b style="color:#c0392b">Played / damaged card</b>: excluded from deals. Value already reduced for condition.` : ''}
              ${(lot.match && lot.match.confidence < 0.6) ? html`<br />Low-confidence match: check the card below.` : ''}
            </div>
          </div>` : html`<div class="na" style="margin-top:10px">No market value yet${lot.match ? ' (fetching prices…)' : ': fix the match below to price it'}.</div>`}
        </div>

        ${lot.kind === 'raw' && html`<${ConditionBox} lot=${lot} onChanged=${() => load(false)} />`}
        <${MatchBox} lot=${lot} onChanged=${() => load(false)} />

        ${lot.kind === 'sealed' ? html`<div class="pgrid">
          <${CardmarketBox} cm=${p.cmSealed} name=${nameForSearch} sealed />
          <${TcgBox} tcg=${p.tcgSealed} fx=${fx} sealed />
        </div>` : html`
          <div class="pgrid">
            <${CardmarketBox} cm=${p.cm} name=${nameForSearch} />
            <${TcgBox} tcg=${p.tcg} fx=${fx} />
          </div>
          <${GradedBox} pc=${p.pc} fx=${fx} parsed=${parsed} kind=${lot.kind} loading=${p.pc === undefined} />
        `}

        ${lot.catawikiHistory && lot.catawikiHistory.length > 0 && html`<div class="box"><h4>Recent Catawiki results for this card</h4><div class="hist">
          ${lot.catawikiHistory.map((r) => html`<div><b>${eur(r.bid)}</b><span style="flex:1;margin:0 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.title}</span><span>${r.sold ? 'sold' : 'unsold'} · ${new Date(r.end).toLocaleDateString()}</span></div>`)}
        </div></div>`}

        ${d.specList && d.specList.length > 0 && html`<div class="box"><h4>Lot details</h4><dl class="specs">${d.specList.map((s) => html`<dt>${s.name}</dt><dd>${s.value}</dd>`)}</dl></div>`}
        ${d.description && html`<div class="box"><h4>Description</h4><div class="desc">${d.description}</div></div>`}
      </div>
    </div>
  </div>
  ${zoom && html`<div class="lightbox" onClick=${() => setZoom(null)}><img src=${zoom} /></div>`}`;
}
