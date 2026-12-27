// Place on map: move the map so the cross is on the spot. Precision follows the zoom.
import * as locate from './locate.js';
import { gridRef } from './gps.js';
import { createMap } from './map.js';
import { sheet, closeSheet } from './ui.js';
import { spacedRef } from './util.js';

export const precisionAt = (zoom) => (zoom >= 16 ? { digits: 8, metres: 10 } : zoom >= 13 ? { digits: 6, metres: 100 } : { digits: 4, metres: 1000 });

export async function placeOnMap(from, use) {
  const s = sheet(`<div class="pin-head"><button type="button" class="cancel" id="pin-cancel">‹ Cancel</button><b>Place on map</b></div>
    <p class="note" id="pin-status">Drag the map so the cross is on the spot. Zoom in for more figures.</p>
    <div class="pin-wrap"><div id="pin-map"></div><div class="cross" aria-hidden="true">+</div></div>
    <div class="ref" id="pin-ref">–</div><div class="note" id="pin-note">precision follows the zoom</div>
    <button type="button" class="primary wide" id="pin-use" disabled>Use this spot</button>`);
  const q = (x) => s.querySelector(x);
  let map = null;
  const close = () => { map?.remove(); map = null; closeSheet(); };
  q('#pin-cancel').onclick = close;
  const at = from || locate.locOf(locate.current());
  map = await createMap(q('#pin-map'), at ? { center: [at.lon, at.lat], zoom: 16 } : {});
  if (!map) { q('#pin-status').textContent = 'No map packs on this phone yet. Open one under More → Packs.'; return; }
  let spot = null;
  const read = () => {
    if (!map) return;
    const c = map.getCenter(), p = precisionAt(map.getZoom());
    const ref = gridRef(c.lat, c.lng, p.digits);
    spot = ref ? { gridref: ref, precision: p.metres, source: 'map', lat: +c.lat.toFixed(6), lon: +c.lng.toFixed(6), acc: '' } : null;
    q('#pin-ref').textContent = spot ? spacedRef(ref) : 'outside the grid';
    q('#pin-note').textContent = `${p.metres} m square · precision follows the zoom`;
    q('#pin-use').disabled = !spot;
  };
  map.on('move', read);
  read();
  q('#pin-use').onclick = () => { const chosen = spot; close(); use(chosen); };
}
