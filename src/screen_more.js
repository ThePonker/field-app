// More: this phone (device letter, default recorder), packs, storage, Clear test data, phone check, version.
import { db, getKV, setKV } from './db.js';
import * as store from './store.js';
import * as P from './pack.js';
import { renderPacks } from './screen_packs.js';
import { renderCheck } from './screen_check.js';
import { confirmClearOld } from './screen_visits.js';
import { header } from './ui.js';
import { esc } from './util.js';

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

export async function renderMore(el, { view = 'menu' } = {}) {
  const back = () => renderMore(el, {});
  if (view === 'packs') return renderPacks(el, back);
  if (view === 'check') return renderCheck(el, back);
  const device = await getKV('device', 'W');
  const people = await P.packJSON('people', { recorders: [] });
  const defRec = await getKV('default_recorder', '');
  const recorders = [...new Set([...(people.recorders || []), ...(defRec ? [defRec] : [])])];
  const s = await store.storageBreakdown();
  const est = await navigator.storage?.estimate?.();
  const old = await store.oldData();
  const hasOld = old.visits || old.results || old.deletions;
  const results = await db.results.toArray();
  const failed = results.filter((r) => r.ok === false).length;

  el.innerHTML = `
    ${header({ title: 'More' })}
    <div class="body">
      <div class="caps">This phone</div>
      <div class="list">
        <div class="kv"><span>Device letter<small>Asked once, when the first phone pack is opened. Changing it after the first visit warns.</small></span>
          <select id="device" aria-label="Device letter"><option value="W" ${device === 'W' ? 'selected' : ''}>W (Wil)</option><option value="K" ${device === 'K' ? 'selected' : ''}>K (Katy)</option></select></div>
        <div class="kv"><span>Default recorder</span><select id="def-rec" aria-label="Default recorder"><option value="">Not set</option>${recorders.map((r) => `<option ${r === defRec ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></div>
      </div>
      <div class="caps">Data on the phone</div>
      <div class="list">
        <button type="button" class="kv" id="go-packs"><span>Packs (species, jobs, maps)</span><span>›</span></button>
        <div class="kv" id="storage"><span>Storage: maps ${mb(s.mapBytes)} · records ${mb(s.recordBytes)} · photos ${mb(s.photoBytes)}${est ? ` · of about ${(est.quota / 1e9).toFixed(1)} GB` : ''}</span></div>
        <div class="kv"><span>Clear test data<small>${hasOld ? 'What was recorded before Excursio 0.4.0, and phone-check results.' : 'No test data on this phone.'}</small></span>
          <button type="button" class="small danger" id="clear-test" ${hasOld ? '' : 'disabled'}>Clear</button></div>
      </div>
      <div class="caps">App</div>
      <div class="list">
        <button type="button" class="kv" id="go-check"><span>Phone check</span><b>${!results.length ? 'Not run yet' : failed ? `${failed} to look at` : 'OK'}</b></button>
        <div class="kv"><span>Version ${__APP_VERSION__} (Excursio)</span><small>updates itself when opened with signal</small></div>
      </div>
    </div>`;
  const $ = (x) => el.querySelector(x);
  $('#device').onchange = async (e) => {
    const used = (await db.visits.count()) > 0 || (await getKV('counter_visit', 0)) > 0;
    if (used && !window.confirm(`Change this phone's letter from ${device} to ${e.target.value}? Visits have already been made on it. Two phones must never use the same letter.`)) {
      e.target.value = device;
      return;
    }
    await setKV('device', e.target.value);
    await setKV('device_asked', true);
    renderMore(el, {});
  };
  $('#def-rec').onchange = (e) => setKV('default_recorder', e.target.value);
  $('#go-packs').onclick = () => renderMore(el, { view: 'packs' });
  $('#go-check').onclick = () => renderMore(el, { view: 'check' });
  $('#clear-test').onclick = async () => { if (await confirmClearOld()) renderMore(el, {}); };
  return null;
}
