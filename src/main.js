// Stage-1 test app: start-up, navigation, the "last exported" banner, the Status screen and
// safe updates (a new version applies only from the Status screen, never mid-record).
import { registerSW } from 'virtual:pwa-register';
import { db, getKV, setKV, recordResult, opfsDir } from './db.js';
import * as packs from './packs.js';
import * as gps from './gps.js';
import * as screens from './screens.js';
import * as mapView from './map.js';

const $ = (sel) => document.querySelector(sel);
let current = 'status';
let updateReady = null;

// ---------------------------------------------------------------- updates (never mid-record)
const updateSW = registerSW({
  onNeedRefresh() { updateReady = () => updateSW(true); if (current === 'status') renderStatus(); },
  onOfflineReady() { recordResult('app stored for offline use', true, 'service worker ready'); },
});

// ---------------------------------------------------------------- navigation
async function go(screen) {
  if (current === 'record' && screen !== 'record') gps.stop();
  current = screen;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.screen === screen));
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== `screen-${screen}`; });
  await setKV('last_screen', screen);
  if (screen === 'status') await renderStatus();
  if (screen === 'packs') await screens.renderPacks($('#screen-packs'));
  if (screen === 'record') await screens.renderRecord($('#screen-record'));
  if (screen === 'export') await screens.renderExport($('#screen-export'));
  if (screen === 'map') await mapView.show($('#map'), (t) => { $('#map-status').textContent = t; });
  await banner();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => go(b.dataset.screen)));

// ---------------------------------------------------------------- last-exported banner
async function banner() {
  const el = $('#banner');
  const n = await db.records.count();
  const last = await getKV('last_exported');
  el.className = 'banner';
  if (!n) return;
  const hours = last ? (Date.now() - Date.parse(last)) / 3.6e6 : Infinity;
  if (hours > 72) {
    el.classList.add('show', 'red');
    el.textContent = last ? `Not exported for ${Math.round(hours / 24)} days – export today` : `${n} test record(s) never exported`;
  } else if (hours > 24) {
    el.classList.add('show', 'amber');
    el.textContent = `Last exported ${new Date(last).toLocaleString('en-GB')}`;
  }
  document.documentElement.style.setProperty('--banner-h', `${el.offsetHeight}px`);
}

// ---------------------------------------------------------------- Status screen
function mark(ok) {
  return ok === true ? '<span class="mark ok">✓</span>' : ok === false ? '<span class="mark bad">✗</span>'
    : '<span class="mark warn">?</span>';
}

async function renderStatus() {
  const el = $('#screen-status');
  const installed = matchMedia('(display-mode: standalone)').matches;
  const persisted = await navigator.storage?.persisted?.();
  const est = await navigator.storage?.estimate?.();
  const opfs = !!(await opfsDir().catch(() => null));
  const sw = !!navigator.serviceWorker?.controller;
  const shareOk = !!navigator.canShare?.({ files: [new File(['a,b'], 't.csv', { type: 'text/csv' })] });
  const gridTests = gps.selfTest();
  const manifest = await getKV('pack_manifest');
  const device = await getKV('device', 'W');
  const results = await db.results.toArray();
  const usedMB = est ? (est.usage / 1e6).toFixed(1) : '?';
  const quotaGB = est ? (est.quota / 1e9).toFixed(1) : '?';
  el.innerHTML = `
    <h2>Stage 1 phone test</h2>
    ${updateReady ? '<p><button class="primary" id="do-update">Update ready – tap to update now</button></p>' : ''}
    <ul class="checks">
      <li>${mark(installed)}<div>Installed as an app${installed ? '' : ' – <b>Chrome menu ⋮ → Add to Home screen → Install</b>, then open it from the icon'}</div></li>
      <li>${mark(persisted)}<div>Storage kept permanently${persisted ? '' : ' – <button id="ask-persist">Ask again</button>'}</div></li>
      <li>${mark(sw)}<div>Works offline (app stored on the phone)${sw ? '' : ' – reload once with signal'}</div></li>
      <li>${mark(opfs)}<div>Private file space for map packs</div></li>
      <li>${mark(!!window.showSaveFilePicker)}<div>Save straight into a folder (export route A)</div></li>
      <li>${mark(shareOk)}<div>Share files (export route B)</div></li>
      <li>${mark(gridTests.every((t) => t.ok))}<div>Grid ref sums (${gridTests.map((t) => t.got).join(', ')})</div></li>
      <li>${mark(!!manifest)}<div>Phone pack ${manifest ? `loaded (${manifest.counts.taxa} taxa, UKSI ${manifest.uksi_db_date})` : 'not opened yet – Packs screen'}</div></li>
      <li>${mark(null)}<div>Storage used ${usedMB} MB of about ${quotaGB} GB allowed</div></li>
    </ul>
    <h3>This phone</h3>
    <p>Device letter: <select id="device"><option>W</option><option>K</option></select>
      <span class="note">W = Wil, K = Katy (goes in every reference and export name)</span></p>
    <h3>Test results so far</h3>
    <table class="results">${results.map((r) => `<tr><td>${mark(r.ok)}</td><td>${r.test}<br><span class="note">${r.detail}</span></td></tr>`).join('') || '<tr><td class="note">None yet</td></tr>'}</table>
    <p><button id="clear-results">Clear results</button></p>
    <p class="note">App version ${__APP_VERSION__} · ${navigator.onLine ? 'online' : 'offline'} · ${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || ''}</p>`;
  el.querySelector('#device').value = device;
  el.querySelector('#device').onchange = (e) => setKV('device', e.target.value);
  el.querySelector('#ask-persist')?.addEventListener('click', async () => {
    const ok = await navigator.storage.persist();
    await recordResult('storage kept permanently', ok, ok ? 'granted' : 'refused');
    renderStatus();
  });
  el.querySelector('#do-update')?.addEventListener('click', () => updateReady?.());
  el.querySelector('#clear-results').onclick = async () => { await db.results.clear(); renderStatus(); };
  await recordResult('installed as an app', installed, installed ? 'standalone' : 'opened in a browser tab');
  if (persisted !== undefined) await recordResult('storage kept permanently', !!persisted, persisted ? 'granted' : 'not granted');
  await recordResult('grid ref sums', gridTests.every((t) => t.ok), gridTests.map((t) => `${t.got} (want ${t.want})`).join('; '));
}
document.addEventListener('results-changed', () => {});

// ---------------------------------------------------------------- start-up
(async function start() {
  if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
    await navigator.storage.persist();
  }
  await packs.restore().catch((e) => console.warn('species index', e));
  const back = await screens.afterCameraReload();
  await go(back ? 'record' : 'status');
})();
