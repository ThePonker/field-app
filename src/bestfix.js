// Hold the best GPS fix: keep the live fixes of the last 30 s and use the one with the smallest
// accuracy among those within 15 m of the newest fix. If the newest fix is more than 15 m from the
// current best, the person has moved: start afresh. (The precision rules stay in gps.js.)
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

// Distance in metres between two { lat, lon } points
export function distM(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function createBestFix({ windowMs = 30000, radiusM = 15, now = Date.now } = {}) {
  let fixes = [];
  let best = null;
  return {
    add(fix) {
      const t = now();
      if (best && distM(fix, best) > radiusM) fixes = [];
      fixes.push({ fix, t });
      fixes = fixes.filter((f) => t - f.t <= windowMs);
      best = fix;
      for (const f of fixes) if (f.fix.acc < best.acc && distM(f.fix, fix) <= radiusM) best = f.fix;   // a tie keeps the newer fix
      return best;
    },
    get best() { return best; },
  };
}
