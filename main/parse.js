'use strict';
/** Extract structured hints (grade, number, quantity, variant) from a Catawiki lot title + specs. */
const { normalize } = require('./util');
const { SPEC } = require('./catawiki');
const { assessCondition } = require('./condition');

const GRADERS = {
  psa: 'PSA', bgs: 'BGS', beckett: 'BGS', cgc: 'CGC', sgc: 'SGC', ace: 'ACE', tag: 'TAG',
  pca: 'PCA', gg: 'GG', ap: 'AP', graad: 'GRAAD', mnt: 'MNT', ars: 'ARS', pgs: 'PGS', ags: 'AGS',
};
const GRADER_RE = new RegExp(`\\b(${Object.keys(GRADERS).join('|')})\\b[\\s\\-:]*(?:gem\\s*mint|gem\\s*mt|gem|mint|pristine|black\\s*label|perfect|nm[\\s\\-]*mt|nm)?[\\s\\-:]*(10|[1-9](?:[.,]5)?)(?![\\d/])`, 'i');

function parseGrade(text, specs = {}) {
  let grader = null, grade = null, label = null;
  const m = String(text).match(GRADER_RE);
  if (m) { grader = GRADERS[m[1].toLowerCase()]; grade = parseFloat(m[2].replace(',', '.')); }
  const sc = specs[SPEC.gradeCompany];
  const sg = specs[SPEC.grade];
  if (sc) { const k = normalize(sc).split(' ')[0]; if (GRADERS[k]) grader = GRADERS[k]; else grader = grader || sc.toUpperCase(); }
  if (sg) { const g = String(sg).match(/(10|[1-9](?:[.,]5)?)/); if (g) grade = parseFloat(g[1].replace(',', '.')); }
  if (/pristine|black\s*label/i.test(text + ' ' + (sg || ''))) label = /black\s*label/i.test(text + ' ' + (sg || '')) ? 'Black Label' : 'Pristine';
  return { grader, grade, label };
}

function parseNumber(text, specs = {}) {
  const fromSpec = specs[SPEC.cardNumber];
  const tryStr = (s) => {
    if (!s) return null;
    // 4/102, 202/165, TG13/TG30, GG44/GG70, SV107/SV122
    let m = s.match(/(?:#|no\.?\s*)?\b([a-z]{0,5}\d{1,4}[a-z]?)\s*\/\s*([a-z]{0,4}\d{1,4})\b/i);
    if (m && !/^(19|20)\d\d$/.test(m[1])) return { number: m[1], total: m[2] };
    // #103, #SWSH050, No. 25
    m = s.match(/(?:#|\bno\.\s*)\s*([a-z]{0,5}\d{1,4}[a-z]?)\b/i);
    if (m) return { number: m[1], total: null };
    // promo codes: SWSH050, SVP 049, SM60, XY121, BW28, DP45, HGSS18
    m = s.match(/\b(swsh|svp|sm|xy|bw|dp|hgss|smp)\s?(\d{1,3})\b/i);
    if (m) return { number: (m[1] + m[2]).toUpperCase(), total: null, promo: true };
    return null;
  };
  if (fromSpec) {
    const r = tryStr(fromSpec) || (fromSpec.match(/^\s*([a-z]{0,5}\d{1,4}[a-z]?)\b/i) ? { number: fromSpec.match(/^\s*([a-z]{0,5}\d{1,4}[a-z]?)\b/i)[1], total: null } : null);
    if (r) return r;
  }
  return tryStr(text);
}

/** Loose numbers in the name segment, e.g. "Zapdos Ex 202" -> "202" (not years / grades). */
function looseNumbers(segment) {
  const out = [];
  const re = /\b(\d{1,3}[a-z]?)\b/gi;
  let m;
  while ((m = re.exec(segment))) {
    const n = m[1];
    if (/^(19|20)\d\d$/.test(n)) continue;
    out.push(n);
  }
  return out;
}

function parseQuantity(title) {
  // Catawiki format: "Pokémon - 20 Booster pack - …"
  const lead = title.match(/^(?:(?:pok[eé]mon|wizards of the coast|the pok[eé]mon company|nintendo|topps)\s*-\s*)?(\d{1,3})\s+(?:booster\s*pack|booster\s*box|box|elite\s*trainer\s*box|booster\s*bundle|blister\s*pack|sealed\s*box|case|sealed\s*deck|sealed\s*card|card)s?\b/i);
  if (lead) { const n = parseInt(lead[1], 10); if (n > 0 && n < 200) return n; }
  const m = title.match(/(?:^|[\s\-])(\d{1,3})\s*x\b/i) || title.match(/\bx\s?(\d{1,3})\b/i) || title.match(/\b(\d{1,3})\s+(?:booster\s*packs|packs|boosters|booster\s*bundles|elite\s*trainer\s*boxes|etbs|booster\s*boxes|displays)\b/i);
  const q = m ? parseInt(m[1], 10) : 1;
  return q > 0 && q < 200 ? q : 1;
}

/** "Pokémon - 3 Graded card - …" → 3 (multi-card lots can't be valued as one card) */
function lotCount(title) {
  const m = title.match(/^(?:(?:pok[eé]mon|wizards of the coast|the pok[eé]mon company|nintendo)\s*-\s*)?(\d{1,3})\s+(?:graded\s*card|card)s?\b/i);
  return m ? parseInt(m[1], 10) : 1;
}

function parseVariant(text, specs = {}) {
  const t = normalize(text + ' ' + (specs[SPEC.features] || '') + ' ' + (specs[SPEC.edition] || ''));
  return {
    firstEdition: /\b1st\s*ed|first\s*edition|1st\s*edition|\bed\s*1\b/.test(t),
    reverse: /\breverse\b|\brev\s*holo\b/.test(t),
    shadowless: /shadowless/.test(t),
    holo: /\bholo\b|\bholofoil\b/.test(t),
    japanese: /\bjapanese\b|\bjp\b|\bjpn\b/.test(t),
  };
}

function parseLot(lot, kind, conditionOverride) {
  const specs = (lot.details && lot.details.specs) || {};
  const text = `${lot.title || ''} ${lot.subtitle || ''}`;
  const stated = specs[SPEC.condition] || (lot.subtitle || '').split(' - ').slice(1).join(' - ') || null;
  const d = lot.details || {};
  return {
    cond: kind === 'raw' ? assessCondition({ stated, title: lot.title, description: [d.description, d.translatedDescription].filter(Boolean).join('\n'), override: conditionOverride }) : null,
    condChecked: !!lot.details,
    kind,
    ...parseGrade(text, specs),
    ...(parseNumber(lot.title || '', specs) || { number: null, total: null }),
    quantity: kind === 'sealed' ? parseQuantity(lot.title || '') : 1,
    lotCount: lotCount(lot.title || ''),
    variant: parseVariant(text, specs),
    character: specs[SPEC.character] || null,
    condition: stated,
  };
}

module.exports = { parseLot, parseGrade, parseNumber, looseNumbers, parseQuantity, parseVariant };
