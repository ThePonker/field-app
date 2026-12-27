// Sample points (squares, numbered), traps (diamonds, labelled) and emptyings (small circles) on the map.
// Tap one for a pop-up with Open links; a trap still out has an Empty button.
import * as maplibregl from 'maplibre-gl';
import { db } from './db.js';
import * as E from './entries.js';
import { esc, fmtDate } from './util.js';

let markers = [];       // [{ marker, e }]
let popup = null;

async function popupHtml(e) {
  if (e.form_id === E.POINT) {
    const rows = await E.samplesOf(e.entry_uuid);
    return `<div class="pop-list"><div><b>Point ${e.point_number}</b> ${esc(e.grid_ref)} <a href="#" data-open="point" data-id="${esc(e.entry_uuid)}">Open point</a></div>
      ${rows.map((r) => `<div>${esc(r.label)}</div>`).join('') || '<div class="note">No samples yet.</div>'}</div>`;
  }
  if (e.form_id === E.EMPTYING) {
    return `<div class="pop-list"><div><b>${esc(e.label)}</b> ${esc(e.condition)}<a href="#" data-open="emptying" data-id="${esc(e.entry_uuid)}">Open emptying</a></div></div>`;
  }
  const ems = await E.emptyingsOf(e.entry_uuid);
  return `<div class="pop-list"><div><b>${esc(e.trap_label)}</b> ${esc(e.grid_ref)} set ${fmtDate(e.set_date)}${e.closed ? ' · taken up' : ''}
    <a href="#" data-open="trap" data-id="${esc(e.entry_uuid)}">Open trap</a>
    ${e.closed ? '' : `<button type="button" class="primary" data-open="empty" data-id="${esc(e.entry_uuid)}">Empty</button>`}</div>
    ${ems.map((m) => `<div>${esc(m.label)} · ${esc(m.condition)}</div>`).join('') || '<div class="note">Not emptied yet.</div>'}</div>`;
}

const name = (e) => (e.form_id === E.EMPTYING ? `Emptying ${e.label}` : E.labelOf(e));

function markerElement(e) {
  const el = document.createElement('div');
  if (e.form_id === E.POINT) {
    el.className = 'mk mk-point';
    el.textContent = e.point_number;
  } else if (e.form_id === E.EMPTYING) {
    el.className = 'mk mk-empty';
  } else {
    el.className = `mk mk-trap${e.closed ? ' done' : ''}`;
    el.innerHTML = `<span class="mk-d"></span><span class="mk-lab">${esc(e.trap_label)}</span>`;
  }
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', name(e));
  return el;
}

export async function plotEntries(map, open) {
  markers.forEach((m) => m.marker.remove());
  markers = [];
  const ents = (await db.entries.toArray()).filter((e) => e.lat !== '' && e.lat != null);
  for (const e of ents) {
    const el = markerElement(e);
    el.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      popup?.remove();
      popup = new maplibregl.Popup({ closeButton: true, anchor: 'bottom', offset: 20, maxWidth: '300px' }).setLngLat([e.lon, e.lat]).setHTML(await popupHtml(e)).addTo(map);
      popup.getElement().querySelectorAll('[data-open]').forEach((a) => {
        a.onclick = (evt) => { evt.preventDefault(); popup.remove(); open?.[a.dataset.open](a.dataset.id); };
      });
    });
    const offset = e.form_id === E.EMPTYING ? [16, 10] : [0, 0];       // beside its trap, not on top of it
    markers.push({ e, marker: new maplibregl.Marker({ element: el, offset }).setLngLat([e.lon, e.lat]).addTo(map) });
  }
}

export function showEntries(f) {
  for (const { e, marker } of markers) {
    const on = e.form_id === E.POINT ? f.pts : e.form_id === E.EMPTYING ? f.emp : f.set || (f.out && !e.closed);
    marker.getElement().hidden = !on;
  }
}
