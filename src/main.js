// Start-up, navigation between the five screens, the "not exported" banner and safe updates
// (a new version is applied only from the More screen, never mid-record).
import { registerSW } from 'virtual:pwa-register';
import { getKV, setKV, recordResult } from './db.js';
import * as packs from './packs.js';
import * as gps from './gps.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as camera from './camera.js';
import * as mapView from './map.js';
import { $ } from './util.js';
import { renderVisits, renderVisit } from './screen_visits.js';
import { renderVisitForm } from './screen_visitform.js';
import { renderRecord } from './screen_record.js';
import { renderPointForm, renderPoint } from './screen_point.js';
import { renderSample } from './screen_sample.js';
import { renderTrapForm, renderEmptying } from './screen_trap.js';
import { renderExport } from './screen_export.js';
import { renderMore } from './screen_more.js';

let current = 'visits';

// "Open" links in a map pop-up: a point, a sample, a trap or an emptying
const openEntry = (kind, id) => ({ point: () => nav.go('point', { point_uuid: id }), sample: () => nav.go('sample', { row_uuid: id }),
  trap: () => nav.go('trapform', { trap_uuid: id }), empty: () => nav.go('empty', { entry_uuid: id }) }[kind]());

const updateSW = registerSW({
  onNeedRefresh() { nav.state.update = () => updateSW(true); if (current === 'more') renderMore($('#screen-more'), {}); },
  onOfflineReady() { recordResult('app stored for offline use', true, 'service worker ready'); },
});

// Each view lives on one of the five tabs.
const VIEWS = {
  visits: { tab: 'visits', run: (p) => renderVisits($('#screen-visits'), p) },
  visit: { tab: 'visits', screen: 'visits', run: (p) => renderVisit($('#screen-visits'), p) },
  visitform: { tab: 'visits', screen: 'visits', run: (p) => renderVisitForm($('#screen-visits'), p) },
  pointform: { tab: 'visits', screen: 'visits', run: (p) => renderPointForm($('#screen-visits'), p) },
  point: { tab: 'visits', screen: 'visits', run: (p) => renderPoint($('#screen-visits'), p) },
  sample: { tab: 'visits', screen: 'visits', run: (p) => renderSample($('#screen-visits'), p) },
  trapform: { tab: 'visits', screen: 'visits', run: (p) => renderTrapForm($('#screen-visits'), p) },
  empty: { tab: 'visits', screen: 'visits', run: (p) => renderEmptying($('#screen-visits'), p) },
  record: { tab: 'record', run: (p) => renderRecord($('#screen-record'), p) },
  map: { tab: 'map', run: () => mapView.show($('#map'), (t) => { $('#map-status').textContent = t; }, (id) => nav.go('record', { record_uuid: id }), openEntry) },
  export: { tab: 'export', run: (p) => renderExport($('#screen-export'), p) },
  more: { tab: 'more', run: (p) => renderMore($('#screen-more'), p) },
};

for (const [name, v] of Object.entries(VIEWS)) {
  nav.register(name, async (params = {}) => {
    gps.stop();
    current = v.tab;
    const screen = v.screen || v.tab;
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.screen === v.tab));
    document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== `screen-${screen}`; });
    window.scrollTo(0, 0);
    $(`#screen-${screen}`).scrollTop = 0;
    // empty the other screens, so no stale form is ever shown or matched while the next one loads
    document.querySelectorAll('.screen:not(.screen-map)').forEach((s) => { s.innerHTML = ''; });
    await setKV('last_screen', v.tab);
    await v.run(params);
    await banner();
  });
}
nav.state.banner = banner;
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => nav.go(b.dataset.screen)));

// ---------------------------------------------------------------- "not yet exported" banner
async function banner() {
  const el = $('#banner');
  const p = await store.pending();
  const last = await getKV('last_exported');
  el.className = 'banner';
  if (!(p.records || p.photos || p.deletions || p.entries || p.rows)) { document.documentElement.style.setProperty('--banner-h', '0px'); return; }
  const hours = last ? (Date.now() - Date.parse(last)) / 3.6e6 : Infinity;
  el.classList.add('show', hours > 72 ? 'red' : hours > 24 ? 'amber' : 'blue');
  const parts = [`${p.records} record${p.records === 1 ? '' : 's'}`, `${p.photos} photo${p.photos === 1 ? '' : 's'}`];
  if (p.entries || p.rows) parts.push(`${p.entries} point/trap entr${p.entries === 1 ? 'y' : 'ies'}`, `${p.rows} sample${p.rows === 1 ? '' : 's'}`);
  if (p.deletions) parts.push(`${p.deletions} deletion${p.deletions === 1 ? '' : 's'}`);
  el.textContent = `Not yet exported: ${parts.join(', ')}`;
  document.documentElement.style.setProperty('--banner-h', `${el.offsetHeight}px`);
}

// ---------------------------------------------------------------- start-up
(async function start() {
  if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
    await navigator.storage.persist();
  }
  await packs.restore().catch((e) => console.warn('species index', e));
  const pending = await camera.cameBackAfterReload();     // Android closed the app while the camera was open
  if (pending) {
    await recordResult('app reopened after camera', true, 'the record was kept');
    await nav.go(pending.screen || 'record', pending.params || { record_uuid: pending.owner });
  } else {
    await nav.go('visits');
  }
})();
