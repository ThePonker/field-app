// GPS fix -> OS grid ref. Precision follows accuracy: <= 10 m 8-figure, <= 50 m 6-figure,
// else 4-figure (never 10-figure: the conversion is good to about 4-5 m). Accuracy stuck above
// 500 m means Chrome is set to Approximate location for this app: GPS grid refs are refused.
import OsGridRef, { LatLon } from 'geodesy/osgridref.js';

export const APPROX_LIMIT_M = 500;

export function precisionFor(acc) {
  if (acc <= 10) return { digits: 8, metres: 10 };   // agreed with Wil 30 Nov 2026 (was 5 m)
  if (acc <= 50) return { digits: 6, metres: 100 };
  return { digits: 4, metres: 1000 };
}

export function gridRef(lat, lon, digits) {
  try {
    const g = new LatLon(lat, lon).toOsGrid();
    return g.toString(digits).replace(/\s+/g, '');
  } catch {
    return null;                     // outside the OS grid (e.g. Ireland, offshore)
  }
}

export function describe(pos) {
  const { latitude: lat, longitude: lon, accuracy } = pos.coords;
  const acc = Math.round(accuracy);
  const approximate = acc > APPROX_LIMIT_M;
  const p = precisionFor(acc);
  return {
    lat: +lat.toFixed(6), lon: +lon.toFixed(6), acc, approximate,
    gridref: approximate ? null : gridRef(lat, lon, p.digits),
    precision: p.metres,
    at: new Date(pos.timestamp).toISOString(),
  };
}

let watchId = null;
let wakeLock = null;
let wideSince = null;
let timer = null;
const APPROX_AFTER_MS = 15000;     // still worse than 500 m after 15 s: Chrome is set to Approximate

// Watch the position while a screen needs it; keeps the screen on so the fix keeps updating.
// A coarse first fix is normal; only a fix that stays coarse for 15 s raises the warning.
export async function start(onFix, onError, onApproximate) {
  stop();
  wideSince = null;
  let warned = false;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
  let last = null;
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      last = describe(pos);
      if (last.approximate) wideSince ??= Date.now(); else { wideSince = null; warned = false; }
      onFix(last);
    },
    (err) => onError?.(err),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 },
  );
  timer = setInterval(() => {
    if (!warned && wideSince && Date.now() - wideSince >= APPROX_AFTER_MS) {
      warned = true;
      onApproximate?.(last);
    }
  }, 1000);
}

export function stop() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  clearInterval(timer);
  timer = null;
  watchId = null;
  wakeLock?.release?.();
  wakeLock = null;
}

// Checks OS grid refs against known points (run on the Status screen; no GPS needed).
export function selfTest() {
  const cases = [
    // geodesy's documented example; Observatum's shared/osgb.py gives the same TG51401317
    { lat: 52.65798, lon: 1.71605, expect8: 'TG51401317', tol: 1 },
    { lat: 51.2790, lon: -0.9370, expect4: 'SU7453' },              // Murrell Green, Hook
  ];
  return cases.map((c) => {
    if (c.expect4) return { ok: gridRef(c.lat, c.lon, 4) === c.expect4, got: gridRef(c.lat, c.lon, 4), want: c.expect4 };
    const got = gridRef(c.lat, c.lon, 8);
    const near = got && got.slice(0, 2) === c.expect8.slice(0, 2)
      && Math.abs(+got.slice(2, 6) - +c.expect8.slice(2, 6)) <= c.tol
      && Math.abs(+got.slice(6) - +c.expect8.slice(6)) <= c.tol;
    return { ok: !!near, got, want: c.expect8 };
  });
}
