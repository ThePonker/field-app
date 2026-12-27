// The time and position a JPEG holds, if it holds them (EXIF DateTimeOriginal and GPS tags).
export async function readExif(file) {
  const view = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
  try {
    let p = 2;
    while (p + 4 < view.byteLength && view.getUint16(p) >= 0xffe0) {
      if (view.getUint16(p) === 0xffe1 && view.getUint32(p + 4) === 0x45786966) return parse(view, p + 10);
      p += 2 + view.getUint16(p + 2);
    }
  } catch { /* a damaged header: no time or position */ }
  return {};
}

function parse(view, base) {
  const le = view.getUint16(base) === 0x4949;
  const u16 = (o) => view.getUint16(base + o, le), u32 = (o) => view.getUint32(base + o, le);
  const ifd = (o) => {
    const tags = new Map();
    for (let i = 0; i < u16(o); i++) {
      const e = o + 2 + i * 12;
      tags.set(u16(e), { count: u32(e + 4), at: e + 8 });
    }
    return tags;
  };
  const text = (t) => {
    const at = t.count > 4 ? u32(t.at) : t.at;
    return Array.from({ length: t.count - 1 }, (_, i) => String.fromCharCode(view.getUint8(base + at + i))).join('');
  };
  const degrees = (t) => [0, 1, 2].reduce((a, i) => a + u32(u32(t.at) + i * 8) / u32(u32(t.at) + i * 8 + 4) / 60 ** i, 0);
  const out = {};
  const main = ifd(u32(4));
  const sub = main.has(0x8769) ? ifd(u32(main.get(0x8769).at)) : new Map();
  const when = sub.get(0x9003) || main.get(0x0132);
  const m = when && /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text(when));
  if (m && m[1] !== '0000') out.taken_at = `${m[1]}-${m[2]}-${m[3]}T${m[4]}`;
  if (main.has(0x8825)) {
    const gps = ifd(u32(main.get(0x8825).at));
    if (gps.has(2) && gps.has(4)) {
      const lat = degrees(gps.get(2)) * (text(gps.get(1) || { count: 1 }) === 'S' ? -1 : 1);
      const lon = degrees(gps.get(4)) * (text(gps.get(3) || { count: 1 }) === 'W' ? -1 : 1);
      if (Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon)) Object.assign(out, { lat: +lat.toFixed(6), lon: +lon.toFixed(6) });
    }
  }
  return out;
}
