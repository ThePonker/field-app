// More: settings, packs, phone check, storage and tidying, app version and updates.
import { db, getKV, setKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import { renderPacks } from './screen_packs.js';
import { renderCheck } from './screen_check.js';
import { esc, options } from './util.js';

export async function renderMore(el, { view = 'menu' } = {}) {
  const back = () => renderMore(el, {});
  if (view === 'packs') return renderPacks(el, back);
  if (view === 'check') return renderCheck(el, back);
  if (view === 'storage') return renderStorage(el, back);
  const device = await getKV('device', 'W');
  const people = JSON.parse((await getKV('pack_people.json')) || '{"recorders":[]}');
  const lists = JSON.parse((await getKV('pack_lists.json')) || '{"method":[]}');
  const usual = await getKV('usual_methods', []);
  const defRec = await getKV('default_recorder', '');
  const wait8 = !!(await getKV('wait_for_8', false));
  el.innerHTML = `
    <h2>More</h2>
    ${nav.state.update ? '<p><button class="primary" id="do-update">Update ready – tap to update now</button></p>' : ''}
    <h3>This phone</h3>
    <label>Device letter <span class="note">W = Wil, K = Katy (goes in every reference and export name)</span></label>
    <select id="device">${options(['W', 'K'], device)}</select>
    <label>Default recorder</label>
    <input type="text" id="def-rec" list="people" value="${esc(defRec)}" autocomplete="off">
    <datalist id="people">${(people.recorders || []).map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
    <h3>Recording</h3>
    <label class="check"><input type="checkbox" id="wait8" ${wait8 ? 'checked' : ''}> Wait for 8 figures</label>
    <p class="note">When on, a new record waits for a GPS fix of ±10 m or better before Save is allowed (or you can save at the figures you have).</p>
    <h3>Usual methods <span class="note">(shown first, in this order)</span></h3>
    <div id="usual">${usual.map((m, i) => `<div class="row"><span>${esc(m)}</span>
      <button data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button data-rm="${i}">Remove</button></div>`).join('') || '<p class="note">None chosen.</p>'}</div>
    <select id="add-method">${options(lists.method.filter((m) => !usual.includes(m)), '', 'Add a method…')}</select>
    <h3>More</h3>
    <p><button id="go-packs">Packs</button><button id="go-check">Phone check</button><button id="go-storage">Storage and tidying</button></p>
    <p class="note">App version ${__APP_VERSION__} · ${navigator.onLine ? 'online' : 'offline'}</p>`;
  const $ = (s) => el.querySelector(s);
  $('#device').onchange = (e) => setKV('device', e.target.value);
  $('#wait8').onchange = (e) => setKV('wait_for_8', e.target.checked);
  $('#def-rec').onchange = (e) => setKV('default_recorder', e.target.value.trim());
  $('#add-method').onchange = async (e) => { if (e.target.value) { await setKV('usual_methods', [...usual, e.target.value]); renderMore(el, {}); } };
  el.querySelectorAll('[data-rm]').forEach((b) => { b.onclick = async () => { await setKV('usual_methods', usual.filter((_, i) => i !== +b.dataset.rm)); renderMore(el, {}); }; });
  el.querySelectorAll('[data-up]').forEach((b) => {
    b.onclick = async () => {
      const i = +b.dataset.up, u = [...usual];
      [u[i - 1], u[i]] = [u[i], u[i - 1]];
      await setKV('usual_methods', u);
      renderMore(el, {});
    };
  });
  $('#go-packs').onclick = () => renderMore(el, { view: 'packs' });
  $('#go-check').onclick = () => renderMore(el, { view: 'check' });
  $('#go-storage').onclick = () => renderMore(el, { view: 'storage' });
  $('#do-update')?.addEventListener('click', () => nav.state.update?.());
}

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

async function renderStorage(el, back) {
  const s = await store.storageBreakdown();
  const test = await store.testVisit();
  const tc = test ? await store.visitCounts(test.visit_uuid) : { records: 0, photos: 0 };
  const results = await db.results.count();
  el.innerHTML = `
    <p><button id="back">‹ More</button></p>
    <h2>Storage and tidying</h2>
    <ul class="checks">
      <li><div>Records: ${s.records} in ${s.visits} visit(s), about ${mb(s.recordBytes)}</div></li>
      <li><div>Photos: ${s.photos}, ${mb(s.photoBytes)}</div></li>
      <li><div>Map packs: ${s.mapCount}, ${mb(s.mapBytes)}</div></li>
      <li><div>Phone pack (species list): about ${mb(s.packBytes)}</div></li>
    </ul>
    <h3>Test data</h3>
    <p class="note">${test ? `Stage 1 test visit with ${tc.records} record(s) and ${tc.photos} photo(s)` : 'No stage 1 test visit.'}; ${results} phone-check result(s).</p>
    <p><button class="danger" id="clear-test" ${test || results ? '' : 'disabled'}>Clear test data</button></p>
    <p class="note">Visits you have exported are cleared from the Export screen, after you confirm the files arrived in OneDrive.</p>
    <div class="log" id="st-log"></div>`;
  el.querySelector('#back').onclick = back;
  el.querySelector('#clear-test').onclick = async () => {
    if (!confirm(`Remove the test visit (${tc.records} record(s), ${tc.photos} photo(s)) and the phone-check results? Real visits, packs and settings are not touched.`)) return;
    await store.clearTestData();
    await renderStorage(el, back);
    el.querySelector('#st-log').textContent = 'Test data cleared.';
  };
}
