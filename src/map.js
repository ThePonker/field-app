// Offline map: OS Open Zoomstack (Outdoor style) from map packs stored on the phone. A custom
// "packs://" address asks each pack in turn for a tile: job-area packs first (field zoom), then
// the GB pack (low zoom). Nothing comes from the internet.
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// The map's worker is a separate module; Vite bundles it on its own and gives its address here.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { PMTiles, FileSource } from 'pmtiles';
import { db, getKV, listMapPacks, recordResult } from './db.js';
import { plotEntries, showEntries } from './map_entries.js';
import { esc } from './util.js';

let packs = [];          // [{ name, pm, minZoom, maxZoom, bounds }]
let protocolAdded = false;
let map = null;

async function openPacks() {
  packs = [];
  for (const p of await listMapPacks()) {
    const pm = new PMTiles(new FileSource(p.file));
    const h = await pm.getHeader();
    packs.push({ name: p.name, pm, minZoom: h.minZoom, maxZoom: h.maxZoom,
      bounds: [h.minLon, h.minLat, h.maxLon, h.maxLat], size: p.size });
  }
  packs.sort((a, b) => b.minZoom - a.minZoom);        // area packs (higher zooms) before the GB pack
  return packs;
}

function addProtocol() {
  if (protocolAdded) return;
  maplibregl.setWorkerUrl(workerUrl);
  maplibregl.addProtocol('packs', async (params, abort) => {
    const [z, x, y] = params.url.replace('packs://', '').split('/').map(Number);
    for (const p of packs) {
      if (z < p.minZoom || z > p.maxZoom) continue;
      const got = await p.pm.getZxy(z, x, y, abort.signal);
      if (got?.data) return { data: got.data };
    }
    return { data: new ArrayBuffer(0) };     // a fresh one each time: the map hands it to its worker
  });
  protocolAdded = true;
}

// A map drawn from the packs on the phone (null if there are none); also used by "Place on map"
export async function createMap(container, { center, zoom } = {}) {
  await openPacks();
  if (!packs.length) return null;
  addProtocol();
  const base = new URL('.', document.baseURI).href;
  const style = await (await fetch(`${base}map/style.json`)).json();
  style.glyphs = `${base}map/fonts/{fontstack}/{range}.pbf`;
  style.sources.composite.maxzoom = Math.max(...packs.map((p) => p.maxZoom));
  const area = packs.find((p) => p.minZoom > 0) || packs[0];
  const [w, s, e, n] = area.bounds;
  const m = new maplibregl.Map({ container, style, center: center || [(w + e) / 2, (s + n) / 2],
    zoom: zoom ?? Math.min(area.minZoom + 2, style.sources.composite.maxzoom), maxZoom: 19, attributionControl: { compact: true } });
  m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  const geo = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true },
    trackUserLocation: true, showAccuracyCircle: true });
  m.addControl(geo, 'top-right');
  m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  return m;
}

export async function show(container, status, open) {
  const t0 = performance.now();
  map?.remove();
  map = await createMap(container);
  if (!map) {
    status('No map packs on this phone yet. Open one under More → Packs.');
    return null;
  }
  map.once('idle', async () => {
    const ms = Math.round(performance.now() - t0);
    status(`Map ready in ${ms} ms. Packs: ${packs.map((p) => `${p.name} (z${p.minZoom}-${p.maxZoom})`).join(', ')}`);
    await recordResult('offline map shown', true, `${packs.length} pack(s), first draw ${ms} ms`);
    await plotRecords(true);
    await plotEntries(map, open);
    applyFilters();
  });
  map.on('click', 'records', (e) => {              // records at one spot are all listed
    const seen = new Set();
    const fs = (e.features || []).filter((f) => !seen.has(f.properties.record_uuid) && seen.add(f.properties.record_uuid));
    if (!fs.length) return;
    const popup = new maplibregl.Popup({ closeButton: true, anchor: 'bottom', offset: 14, maxWidth: '300px' }).setLngLat(fs[0].geometry.coordinates)
      .setHTML(`<div class="pop-list">${fs.map((f) => `<div><b>${esc(f.properties.ref)}</b> <i>${esc(f.properties.species)}</i>
        <a href="#" data-rec="${esc(f.properties.record_uuid)}">Open record</a></div>`).join('')}</div>`).addTo(map);
    popup.getElement().querySelectorAll('[data-rec]').forEach((a) => {
      a.onclick = (ev) => { ev.preventDefault(); popup.remove(); open?.record(a.dataset.rec); };
    });
  });
  return map;
}

// ---------------------------------------------------------------- filters (all on to start)
export const FILTERS = [['rec', 'Records', ''], ['unid', 'Unidentified', 'amber'], ['pts', 'Sample points', 'blue'],
  ['set', 'Traps set', 'brown'], ['out', 'Traps still out', 'brown'], ['emp', 'Emptyings', 'brown']];
export const filters = Object.fromEntries(FILTERS.map(([k]) => [k, true]));

export function applyFilters() {
  if (map?.getSource('records')) {
    const want = ['any', ...(filters.rec ? [['!', ['get', 'unid']]] : []), ...(filters.unid ? [['get', 'unid']] : [])];
    const filter = want.length > 1 ? want : ['==', ['literal', 1], 0];
    map.setFilter('records', filter);
    map.setFilter('records-label', ['all', ['get', 'open'], filter]);
  }
  showEntries(filters);
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// All records on the phone; the open visit's records are drawn larger and darker.
export async function plotRecords(fit = false) {
  if (!map) return;
  const open = await getKV('open_visit');
  const recs = (await db.records.toArray()).filter((r) => r.lat !== '' && r.lat != null);
  const data = { type: 'FeatureCollection', features: recs.map((r) => ({ type: 'Feature',
    geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
    properties: { record_uuid: r.record_uuid, ref: r.record_ref, species: r.species_name || 'unidentified', unid: !!r.unidentified,
      label: `${r.record_ref} ${r.species_name || 'unidentified'}`, open: r.visit_uuid === open } })) };
  if (map.getSource('records')) {
    map.getSource('records').setData(data);
  } else {
    map.addSource('records', { type: 'geojson', data });
    map.addLayer({ id: 'records', type: 'circle', source: 'records',
      paint: { 'circle-radius': ['case', ['get', 'open'], 9, 6], 'circle-color': ['case', ['get', 'open'], css('--green-dark'), css('--muted')],
        'circle-stroke-color': css('--paper'), 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'records-label', type: 'symbol', source: 'records', filter: ['get', 'open'],
      layout: { 'text-field': ['get', 'label'], 'text-font': ['Source Sans Pro SemiBold'], 'text-size': 13,
        'text-offset': [0, 1.2], 'text-anchor': 'top' },
      paint: { 'text-color': css('--green-dark'), 'text-halo-color': css('--paper'), 'text-halo-width': 1.5 } });
  }
  const mine = data.features.filter((f) => f.properties.open);
  if (fit && mine.length) {                           // show the open visit's records
    const b = mine.reduce((bb, f) => bb.extend(f.geometry.coordinates), new maplibregl.LngLatBounds(mine[0].geometry.coordinates, mine[0].geometry.coordinates));
    map.fitBounds(b, { padding: 60, maxZoom: Math.min(16, Math.max(...packs.map((p) => p.maxZoom))), animate: false });
  }
}

export function current() {
  return map;
}
