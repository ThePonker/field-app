// Start-up, navigation between the screens, the "not exported" banner, the left-open-visit question and
// app updates (applied when the app is opened, never once you have started using it).
import { registerSW } from 'virtual:pwa-register';
import { getKV, setKV, recordResult } from './db.js';
import * as packs from './packs.js';
import { trapsOut } from './entries.js';
import * as locate from './locate.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as camera from './camera.js';
import * as mapView from './map.js';
import { sheet, closeSheet, header } from './ui.js';
import { $, esc, todayISO, fmtDate } from './util.js';
import { renderVisits } from './screen_visits.js';
import { renderNewVisit } from './screen_newvisit.js';
import { renderVisit, goRecord } from './screen_visit.js';
import { renderDetails } from './screen_details.js';
import { renderPoint } from './screen_point.js';
import { renderTrapForm } from './screen_trap.js';
import { renderEmptying } from './screen_empty.js';
import { renderExport } from './screen_export.js';
import { renderCleared } from './screen_clear.js';
import { renderMore } from './screen_more.js';

let current = 'visits';
let touched = false;
addEventListener('pointerdown', () => { touched = true; }, { once: true, capture: true });
const updateSW = registerSW({
  onNeedRefresh() { if (!touched) updateSW(true); },        // otherwise it is taken the next time the app opens
  onOfflineReady() { recordResult('app stored for offline use', true, 'service worker ready'); },
});

// ---------------------------------------------------------------- the map tab
async function empty(trapId) {
  const open = await store.openVisit();
  if (open && store.takesRecords(open) && (await trapsOut(open)).some((t) => t.entry_uuid === trapId)) {
    return nav.go('empty', { trap_uuid: trapId, visit_uuid: open.visit_uuid });
  }
  const s = sheet(`<b class="big">Start a visit on this job first</b><p>A trap is emptied in today's open visit on its job (Personal: its site).</p>
    <button type="button" class="primary wide" id="ok">OK</button>`);
  s.querySelector('#ok').onclick = closeSheet;
  return null;
}
const fromMap = {
  record: (id) => nav.go('details', { record_uuid: id }),
  point: (id) => nav.go('point', { entry_uuid: id }),
  trap: (id) => nav.go('trapform', { trap_uuid: id }),
  emptying: (id) => nav.go('empty', { entry_uuid: id }),
  empty,
};
function showMap() {
  const box = $('#map-filters');
  const paint = () => {
    box.innerHTML = mapView.FILTERS.map(([k, t, tone]) => `<button type="button" class="chip ${tone} ${mapView.filters[k] ? 'on' : ''}" data-f="${k}">${mapView.filters[k] ? '✓ ' : ''}${t}</button>`).join('');
    box.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { mapView.filters[b.dataset.f] = !mapView.filters[b.dataset.f]; mapView.applyFilters(); paint(); }; });
  };
  $('#map-head').innerHTML = header({ title: 'Map', sub: 'OS Zoomstack' });
  paint();
  return mapView.show($('#map'), (t) => { $('#map-status').textContent = t; }, fromMap);
}

// ---------------------------------------------------------------- views, each on one of the five tabs
const VIEWS = {
  visits: ['visits', 'visits', (p) => renderVisits($('#screen-visits'), p)],
  newvisit: ['visits', 'visits', (p) => renderNewVisit($('#screen-visits'), p)],
  visit: ['visits', 'visits', (p) => renderVisit($('#screen-visits'), p)],
  point: ['visits', 'visits', (p) => renderPoint($('#screen-visits'), p)],
  trapform: ['visits', 'visits', (p) => renderTrapForm($('#screen-visits'), p)],
  empty: ['visits', 'visits', (p) => renderEmptying($('#screen-visits'), p)],
  details: ['record', 'record', (p) => renderDetails($('#screen-record'), p)],
  record: ['record', 'record', () => goRecord()],
  map: ['map', 'map', showMap],
  export: ['export', 'export', () => renderExport($('#screen-export'))],
  cleared: ['export', 'export', (p) => renderCleared($('#screen-export'), p)],
  more: ['more', 'more', (p) => renderMore($('#screen-more'), p)],
};

for (const [name, [tab, screen, run]] of Object.entries(VIEWS)) {
  nav.register(name, async (params = {}) => {
    if (name === 'record') return run(params);        // it goes on to the visit page
    locate.stop();
    closeSheet();
    current = tab;
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.screen === tab));
    document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== `screen-${screen}`; });
    // empty the other screens, so no stale form is ever shown or matched while the next one loads
    document.querySelectorAll('.screen:not(.screen-map)').forEach((s) => { s.innerHTML = ''; });
    $('main').scrollTop = 0;
    await banner();
    await setKV('last_screen', current);
    await run(params);
    return banner();
  });
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => nav.go(b.dataset.screen)));

// ---------------------------------------------------------------- "not yet exported" banner
async function banner() {
  const el = $('#banner');
  const p = await store.pending();
  const last = await getKV('last_exported');
  el.className = 'banner';
  if (!(p.records || p.photos || p.deletions || p.entries || p.rows)) { el.textContent = ''; return; }
  const hours = last ? (Date.now() - Date.parse(last)) / 3.6e6 : Infinity;
  el.classList.add('show', hours > 72 ? 'red' : hours > 24 ? 'amber' : 'blue');
  const parts = [`${p.records} record${p.records === 1 ? '' : 's'}`, `${p.photos} photo${p.photos === 1 ? '' : 's'}`];
  if (p.entries || p.rows) parts.push(`${p.entries} point/trap entr${p.entries === 1 ? 'y' : 'ies'}`, `${p.rows} sample${p.rows === 1 ? '' : 's'}`);
  if (p.deletions) parts.push(`${p.deletions} deletion${p.deletions === 1 ? '' : 's'}`);
  el.textContent = `Not yet exported: ${parts.join(', ')}`;
}
nav.state.banner = banner;

// A visit left open from an earlier day asks to be ended
async function askLeftOpen() {
  const v = await store.openVisit();
  if (!v || store.takesRecords(v)) return;
  const yesterday = todayISO(new Date(Date.now() - 864e5));
  const s = sheet(`<b class="big">${v.date === yesterday ? "Yesterday's visit" : `The visit of ${fmtDate(v.date)}`} at ${esc(v.site_name || 'no site name')} is still open: End it now?</b>
    <p class="note">Records made today never join an earlier visit.</p>
    <button type="button" class="primary wide" id="end-now">End it now</button><button type="button" class="cancel wide" id="not-now">Not now</button>`);
  s.querySelector('#end-now').onclick = () => nav.go('visit', { uuid: v.visit_uuid, end: true });
  s.querySelector('#not-now').onclick = closeSheet;
}

// ---------------------------------------------------------------- start-up
(async function start() {
  if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
    await navigator.storage.persist();
  }
  await packs.restore().catch((e) => console.warn('species index', e));
  await locate.settlePending(true);
  await store.dropEmptyVisits();
  camera.listen();
  const pending = await camera.cameBackAfterReload();     // Android closed the app while the camera was open
  if (pending) {
    await recordResult('app reopened after camera', true, 'the record was kept');
    await nav.go(pending.screen, pending.params);
  } else {
    await nav.go('visits');
  }
  await askLeftOpen();
})();
