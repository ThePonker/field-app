// A grid ref typed by the user: checked as a real OS grid reference (2 to 10 digits, even).
import OsGridRef from 'geodesy/osgridref.js';

export function parseTyped(text) {
  const s = String(text ?? '').replace(/\s+/g, '').toUpperCase();
  const m = /^([HNST][A-HJ-Z])(\d+)$/.exec(s);
  if (!m || m[2].length < 2 || m[2].length > 10 || m[2].length % 2) {
    return { error: 'Not a grid ref. Use two letters and 2 to 10 digits, e.g. SU7453 or SU74235385.' };
  }
  let g;
  try { g = OsGridRef.parse(s); } catch { return { error: 'Not a valid grid ref.' }; }
  if (!(g.easting >= 0 && g.easting < 700000 && g.northing >= 0 && g.northing < 1300000)) return { error: 'That grid ref is outside Great Britain.' };
  const metres = 10 ** (5 - m[2].length / 2);
  const c = new OsGridRef(g.easting + metres / 2, g.northing + metres / 2).toLatLon();   // centre of the square
  return { gridref: s, precision: metres, lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6) };
}
