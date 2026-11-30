// Sample points (squares, numbered) and traps (diamonds, labelled) on the map. Tap one for a pop-up
// listing the point's samples or the trap's emptyings, each with an Open link.
import * as maplibregl from 'maplibre-gl';
import { db } from './db.js';
import * as E from './entries.js';
import { esc, fmtDate } from './util.js';

let markers = [];
let popup = null;

async function popupHtml(e) {
  if (e.form_id === E.POINT) {
    const rows = await E.samplesOf(e.entry_uuid);
    return `<div class="pop-list"><div><b>Point ${e.point_number}</b> ${esc(e.grid_ref)} <a href="#" data-open="point" data-id="${esc(e.entry_uuid)}">Open point</a></div>
      ${rows.map((r) => `<div>${esc(r.label)} <a href="#" data-open="sample" data-id="${esc(r.row_uuid)}">Open sample</a></div>`).join('') || '<div class="note">No samples yet.</div>'}</div>`;
  }
  const ems = await E.emptyingsOf(e.entry_uuid);
  return `<div class="pop-list"><div><b>${esc(e.trap_label)}</b> ${esc(e.grid_ref)} set ${fmtDate(e.set_date)}${e.closed ? ' · taken up' : ''}
    <a href="#" data-open="trap" data-id="${esc(e.entry_uuid)}">Open trap</a></div>
    ${ems.map((m) => `<div>${esc(m.label)} · ${esc(m.condition)} <a href="#" data-open="empty" data-id="${esc(m.entry_uuid)}">Open emptying</a></div>`).join('') || '<div class="note">Not emptied yet.</div>'}</div>`;
}

function markerElement(e) {
  const el = document.createElement('div');
  if (e.form_id === E.POINT) {
    el.className = 'mk mk-point';
    el.textContent = e.point_number;
  } else {
    el.className = `mk mk-trap${e.closed ? ' done' : ''}`;
    el.innerHTML = `<span class="mk-d"></span><span class="mk-lab">${esc(e.trap_label)}</span>`;
  }
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', e.form_id === E.POINT ? `Point ${e.point_number}` : e.trap_label);
  return el;
}

export async function plotEntries(map, openEntry) {
  markers.forEach((m) => m.remove());
  markers = [];
  const ents = (await db.entries.toArray()).filter((e) => e.form_id !== E.EMPTYING && e.lat !== '' && e.lat != null);
  for (const e of ents) {
    const el = markerElement(e);
    el.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      popup?.remove();
      popup = new maplibregl.Popup({ closeButton: true, anchor: 'bottom', offset: 20, maxWidth: '300px' }).setLngLat([e.lon, e.lat]).setHTML(await popupHtml(e)).addTo(map);
      popup.getElement().querySelectorAll('[data-open]').forEach((a) => {
        a.onclick = (evt) => { evt.preventDefault(); popup.remove(); openEntry?.(a.dataset.open, a.dataset.id); };
      });
    });
    markers.push(new maplibregl.Marker({ element: el }).setLngLat([e.lon, e.lat]).addTo(map));
  }
}
