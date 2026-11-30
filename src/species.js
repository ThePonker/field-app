// Species search over the full UKSI from the phone pack: scientific names, synonyms and common
// names. Every typed word must be the start of some word in the name ("pter mad" finds
// Pterostichus madidus). A synonym shows and stores the current name and TVK.
import { getKV, setKV } from './db.js';

let pack = null;         // { taxa, synonyms, common }
let words = null;        // sorted word strings
let wordEntry = null;    // Int32Array: entry index for each word
let entryTaxon = null;   // Int32Array: taxon index for each entry
let entryKind = null;    // Uint8Array: 0 scientific, 1 synonym, 2 common name
let entryText = null;    // string[] the name the entry matched on
let used = new Map();    // tvk -> number of Wil's records (from the phone pack)
export let buildMs = 0;

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const split = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

export function loaded() {
  return !!pack;
}

export function taxonCount() {
  return pack ? pack.taxa.length : 0;
}

export function taxon(i) {
  const t = pack.taxa[i];
  return { index: i, tvk: t[0], name: t[1], label: t[2] || t[1], rank: t[3], order: t[4], family: t[5] };
}

export function commonNameOf(i) {
  if (!pack._common) {
    pack._common = new Map();
    for (const [name, ti, pref] of pack.common) {
      if (pref || !pack._common.has(ti)) pack._common.set(ti, name);
    }
  }
  return pack._common.get(i) || '';
}

export async function load(speciesJsonText, usedJsonText = null) {
  const t0 = performance.now();
  pack = JSON.parse(speciesJsonText);
  used = new Map(usedJsonText ? JSON.parse(usedJsonText) : []);
  const texts = [], taxa = [], kinds = [];
  pack.taxa.forEach((t, i) => { texts.push(t[2] || t[1]); taxa.push(i); kinds.push(0); });
  for (const [name, i] of pack.synonyms) { texts.push(name); taxa.push(i); kinds.push(1); }
  for (const [name, i] of pack.common) { texts.push(name); taxa.push(i); kinds.push(2); }
  entryText = texts;
  entryTaxon = Int32Array.from(taxa);
  entryKind = Uint8Array.from(kinds);
  const pairs = [];
  texts.forEach((txt, e) => { for (const w of new Set(split(txt))) pairs.push([w, e]); });
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
  words = pairs.map((p) => p[0]);
  wordEntry = Int32Array.from(pairs.map((p) => p[1]));
  buildMs = Math.round(performance.now() - t0);
  return buildMs;
}

function lowerBound(prefix) {
  let lo = 0, hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid] < prefix) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function entriesWithPrefix(prefix, cap = 200000) {
  const out = new Set();
  for (let i = lowerBound(prefix); i < words.length && words[i].startsWith(prefix); i++) {
    out.add(wordEntry[i]);
    if (out.size >= cap) break;
  }
  return out;
}

export async function search(query, limit = 30) {
  if (!pack) return { hits: [], ms: 0 };
  const t0 = performance.now();
  const tokens = split(query);
  if (!tokens.length) return { hits: [], ms: 0 };
  tokens.sort((a, b) => b.length - a.length);           // most selective first
  let cand = entriesWithPrefix(tokens[0]);
  for (const tok of tokens.slice(1)) {
    const next = new Set();
    for (const e of cand) {
      if (split(entryText[e]).some((w) => w.startsWith(tok))) next.add(e);
    }
    cand = next;
  }
  const recent = new Map(((await getKV('recent_species', [])) || []).map((tvk, i) => [tvk, i]));
  const q = fold(query.trim());
  const scored = [];
  for (const e of cand) {
    const ti = entryTaxon[e];
    const t = pack.taxa[ti];
    let score = entryKind[e] * 10;                             // scientific before synonym before common
    if (t[3] !== 'Species') score += 5;
    if (fold(entryText[e]).startsWith(q)) score -= 8;
    if (recent.has(t[0])) score -= 30 - Math.min(recent.get(t[0]), 20);
    if (used.has(t[0])) score -= 6 + Math.min(Math.log10(used.get(t[0])) * 3, 9);   // species Wil records
    score += entryText[e].length / 100;
    scored.push([score, e]);
  }
  scored.sort((a, b) => a[0] - b[0]);
  const seen = new Set(), hits = [];
  for (const [, e] of scored) {
    const ti = entryTaxon[e];
    if (seen.has(ti)) continue;
    seen.add(ti);
    hits.push({ ...taxon(ti), matched: entryText[e], kind: ['name', 'synonym', 'common name'][entryKind[e]],
      common: commonNameOf(ti) });
    if (hits.length >= limit) break;
  }
  return { hits, ms: Math.round((performance.now() - t0) * 10) / 10, candidates: cand.size };
}

export async function remember(tvk) {
  const list = ((await getKV('recent_species', [])) || []).filter((t) => t !== tvk);
  list.unshift(tvk);
  await setKV('recent_species', list.slice(0, 200));
}
