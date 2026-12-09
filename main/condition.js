'use strict';
/**
 * Card condition: the seller's stated grade (Catawiki spec / subtitle) plus a scan of the
 * title + description for damage words (EN/NL/DE/FR/IT/ES; Catawiki sellers write in all of them).
 * Value multipliers are relative to Near Mint market prices (Cardmarket/TCGplayer are NM-based).
 */

const SCALE = [
  // key, label, short, value multiplier vs NM
  ['m', 'Mint', 'M', 1],
  ['nm', 'Near Mint', 'NM', 1],
  ['ex', 'Excellent', 'EX', 0.8],
  ['gd', 'Good', 'GD', 0.6],
  ['lp', 'Light Played', 'LP', 0.5],
  ['pl', 'Played', 'PL', 0.35],
  ['poor', 'Poor', 'Poor', 0.2],
];
const BY_KEY = Object.fromEntries(SCALE.map(([key, label, short, mult], rank) => [key, { key, label, short, mult, rank }]));

/** Map a free-text condition ("Near Mint (NM)", "Light Played", "Poor") to a scale key. */
function conditionKey(text) {
  if (!text) return null;
  const t = String(text).toLowerCase();
  if (/poor|damaged|beschadigd|besch[aä]digt/.test(t)) return 'poor';
  if (/heav(y|ily)\s*played|\bhp\b/.test(t)) return 'poor';
  if (/light(ly)?\s*played|\blp\b/.test(t)) return 'lp';
  if (/moderate(ly)?\s*played|\bmp\b|\bplayed\b|\bpl\b/.test(t)) return 'pl';
  if (/\bgood\b|\bgd\b/.test(t)) return 'gd';
  if (/excellent|\bex\b/.test(t)) return 'ex';
  if (/near\s*mint|\bnm\b/.test(t)) return 'nm';
  if (/\bmint\b|\(m\)/.test(t)) return 'm';
  return null;
}

// [regex, what it means, cap condition when found]
const DAMAGE = [
  [/\bcreas(e|ed|es|ing)\b|\bkreuk(en|je|jes|el|els)?\b|\bgekreukt\b|\bknik(je|jes|ken)?\b|\bgeknikt\b|\bvouw(en|tje)?\b|\bgevouwen\b|\bknick(e|en)?\b|\bgeknickt\b|\bpli(é|ure|s)?\b|\bpieg(a|he|ata)\b|\barrug(a|ado)\b|\bdoblad[oa]\b/, 'crease', 'pl'],
  [/\bbent\b|\bgebogen\b|\bverbogen\b|\bverbogen\b|\bgeknickt\b|\bpiegat[oa]\b|\bdoblad[oa]\b/, 'bent', 'pl'],
  [/water\s*-?\s*damage|\bwaterschade\b|\bwasserschaden\b|\bdégât des eaux\b|\bdanni da acqua\b|\bwater\s*stain/, 'water damage', 'poor'],
  [/\btear\b|\btorn\b|\bripped\b|\bscheur(tje|en)?\b|\bgescheurd\b|\briss\b|\beingerissen\b|\bdéchir|\bstrapp(o|ato)\b|\brott[oa]\b|\broto\b/, 'tear', 'poor'],
  [/\bink\b|\bpen\s*marks?\b|\bwriting\b|\bwritten on\b|\bmarker\b|\bbeschreven\b|\bbeschrieben\b|\bstift\b|\bkuli\b/, 'ink / writing', 'poor'],
  [/heav(y|ily)\s*played|\bheavy\s*wear\b|\bzwaar\s*gespeeld\b|\bstark\s*bespielt\b/, 'heavily played', 'poor'],
  [/\bdamage(d)?\b|\bbeschadig(d|ing)\b|\bbesch[aä]digt\b|\bbesch[aä]digung\b|\bab[iî]m[ée]e?s?\b|\bdanneggiat[oa]\b|\bdañad[oa]\b|\bdefect\b|\bdefekt\b/, 'damage mentioned', 'pl'],
  [/\bstain(s|ed)?\b|\bvlek(ken|je)?\b|\bflecken?\b|\btache(s)?\b|\bmacchi(a|e)\b/, 'stain', 'pl'],
  [/\bsticker\s*residue\b|\blijmrest|\bglue\b|\bkleber(rest)?\b/, 'glue / sticker residue', 'pl'],
  [/\bmissing\s*corner\b|\bhole\b|\bgaatje\b|\bloch\b|\btrou\b/, 'hole / missing piece', 'poor'],
  [/\bscratch(es|ed)?\b|\bkras(sen|je|jes)?\b|\bgekrast\b|\bkratzer(n)?\b|\bzerkratzt\b|\brayure(s)?\b|\brayé\b|\bgraff(io|i)\b|\barañaz/, 'scratches', 'gd'],
  [/\bwhitening\b|\bwhite\s*(edges?|spots?|marks?)\b|\bwitte?\s*(randen|randjes|rand|plekjes|puntjes|hoekjes)\b|\bwei(ß|ss)e\s*(kanten|ecken|stellen)\b/, 'whitening', 'ex'],
  [/\bedge\s*wear\b|\bcorner\s*wear\b|\brandslijtage\b|\bslijtage\b|\bgebruikssporen\b|\bgespeeld\b|\bbespielt\b|\babgenutzt\b|\bwear\b|\bworn\b|\busure\b|\busur[ae]\b/, 'wear', 'ex'],
  [/\bdent(s|ed)?\b|\bdeuk(je|jes)?\b|\bbosse(s)?\b|\bammaccat/, 'dent', 'lp'],
  [/\bscuff(s|ed)?\b|\bschuurplek/, 'scuffs', 'gd'],
];

const NEGATION = /\b(no|not|zero|without|free of|never|nor|geen|zonder|niet|keine?n?|ohne|nicht|sans|aucune?|pas de|ni|senza|nessun[oa]?|non|sin|ningún|ninguna|avoid|prevent|protect(ed|ion)?|against|in case of|transport|shipping|shipment|verzend\w*|verpak\w*|voorkomen|vermijden|tegen|vermeiden|schutz|schützen|versand|éviter|evitare|evitar|envío|spedizione|insurance|insured|verzeker\w*|versicher\w*|assicura\w*|seguro|privo|priva|privi|prive|libre de|vrij van|frei von|exempt)\b(?:(?!\b(?:but|however|except|maar|behalve|aber|außer|mais|sauf|ma|tranne|pero|excepto)\b)[^.!?\n]){0,45}$/i;
// only softens the light issues (scratches, whitening, wear): "minimal wear" on a NM card is still NM
const MILD = /\b(minimal|minor|tiny|barely|hardly|almost no|very light|very slight|nauwelijks|minimale?|kaum|à peine|appena|apenas|liev\w*|leggerissim\w*)\b[^.!?\n]{0,20}$/i;
// grading-scale legends sellers paste in ("PO (Poor) – creases, tears…", "damage such as scratches")
const LEGEND = /\b[a-z]{1,4}\s*\((poor|good|excellent|near mint|mint|played|light(ly)? played|heavily played)\)|\((poor|good|excellent|near mint|played)\)\s*[–:-]|following grades|grading (scale|system)|condition (scale|guide)|conditieschaal|zustandsskala|such as|may include|can include|which may/i;
// "damage during shipping" is about the parcel, not the card
const AFTER_SHIP = /^[^.!?\n]{0,30}\b(during|in) (shipping|transit|transport|delivery)|^[^.!?\n]{0,20}\b(tijdens|bij) (verzending|transport)|^[^.!?\n]{0,20}\b(beim|während) (versand|transport)/i;

/** Find damage words in free text. Returns [{issue, cap, snippet}] (negated mentions are skipped). */
function scanDamage(text) {
  if (!text) return [];
  const src = String(text).replace(/\s+/g, ' ');
  const low = src.toLowerCase();
  const found = new Map();
  for (const [re, issue, cap] of DAMAGE) {
    const g = new RegExp(re.source, 'gi');
    let m;
    while ((m = g.exec(low))) {
      const before = low.slice(Math.max(0, m.index - 70), m.index);
      if (NEGATION.test(before)) continue;
      if ((cap === 'ex' || cap === 'gd' || cap === 'lp' || issue === 'damage mentioned') && MILD.test(before)) continue;
      if (LEGEND.test(low.slice(Math.max(0, m.index - 90), m.index))) continue;
      if (AFTER_SHIP.test(low.slice(m.index + m[0].length, m.index + m[0].length + 40))) continue;
      // questions / boilerplate like "any questions about damage?" are not statements of damage
      const after = low.slice(m.index, m.index + 60);
      if (/^[^.!\n]{0,50}\?/.test(after) && /\b(vraag|question|frage|domande?)\b/.test(low.slice(Math.max(0, m.index - 80), m.index + 80))) continue;
      if (!found.has(issue)) {
        const s = Math.max(0, m.index - 50), e = Math.min(src.length, m.index + m[0].length + 50);
        found.set(issue, { issue, cap, snippet: (s > 0 ? '…' : '') + src.slice(s, e).trim() + (e < src.length ? '…' : '') });
      }
      break;
    }
  }
  return [...found.values()];
}

/**
 * Combine stated condition, description scan and a manual override into the condition used for valuation.
 * Only ever downgrades from the stated grade (damage text can't make a card better).
 */
function assessCondition({ stated, title, description, override }) {
  const statedKey = conditionKey(stated);
  const issues = scanDamage(`${title || ''}\n${description || ''}`);
  let key = statedKey || 'nm';
  let source = statedKey ? 'listing' : 'assumed';
  for (const i of issues) {
    if (BY_KEY[i.cap].rank > BY_KEY[key].rank) { key = i.cap; source = 'description'; }
  }
  if (override && BY_KEY[override]) { key = override; source = 'manual'; }
  const c = BY_KEY[key];
  return { key, label: c.label, short: c.short, mult: c.mult, rank: c.rank, stated: stated || null, statedKey, issues, source };
}

module.exports = { SCALE, BY_KEY, conditionKey, scanDamage, assessCondition };
