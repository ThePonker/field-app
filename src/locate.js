// The live GPS fix shared by the screens (best fix of the last 30 s), the site ref fallback, and records
// saved before there was a fix: they take the first one that comes within a few seconds, else the site ref.
import { db } from './db.js';
import * as gps from './gps.js';
import { createBestFix } from './bestfix.js';
import { parseTyped } from './typedref.js';
import { touch } from './track.js';

export const WAIT_MS = 8000;
const bestFix = createBestFix();
let best = null, seen = 0, watching = false;

// Start watching; cb(best fix, newest fix) on every fix. nav stops the watch on leaving a screen.
export function watch(cb, onError, onApproximate) {
  if (Date.now() - seen > 30000) best = null;          // an old fix from an earlier screen is never used
  watching = true;
  gps.start((fix) => {
    seen = Date.now();
    best = fix.approximate ? null : bestFix.add(fix);
    cb?.(best, fix);
  }, onError, onApproximate);
}
export function stop() {
  watching = false;
  gps.stop();
}
// The fix to use now: the best held, or nothing when the watch is off and it is over 30 s old
export const current = () => (best?.gridref && (watching || Date.now() - seen < 30000) ? best : null);
export const locOf = (f) => (f?.gridref ? { gridref: f.gridref, precision: f.precision, source: 'GPS', lat: f.lat, lon: f.lon, acc: f.acc } : null);

export function siteLoc(visit) {
  if (!visit?.site_gridref) return null;
  const t = parseTyped(visit.site_gridref);
  return t.error ? null : { gridref: t.gridref, precision: t.precision, source: 'site', lat: t.lat, lon: t.lon, acc: '' };
}

export const recordLoc = (loc) => ({ grid_ref: loc?.gridref || '', gridref_precision_m: loc?.precision ?? '', gridref_source: loc?.source || '',
  lat: loc?.lat ?? '', lon: loc?.lon ?? '', gps_accuracy_m: loc?.acc ?? '' });

// Give waiting records their place. force = don't wait any longer (before an export). Returns how many changed.
export async function settlePending(force = false) {
  let n = 0;
  await db.transaction('rw', db.records, db.visits, async () => {
    for (const r of await db.records.filter((x) => !!x.locating_until).toArray()) {
      const fix = current();
      let loc = null;
      if (fix && Date.now() <= r.locating_until) loc = locOf(fix);
      else if (!force && Date.now() <= r.locating_until) continue;
      else loc = siteLoc(await db.visits.get(r.visit_uuid));
      Object.assign(r, recordLoc(loc), { locating_until: 0 });
      await db.records.put(touch(r));
      n++;
    }
  });
  return n;
}
