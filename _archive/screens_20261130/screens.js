// The Packs, Record and Export screens of the stage-1 test app.
import { db, getKV, setKV, nextRef, uuid, recordResult, listMapPacks, removeMapPack } from './db.js';
import * as packs from './packs.js';
import * as species from './species.js';
import * as gps from './gps.js';
import * as camera from './camera.js';
import * as exporter from './exporter.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let picked = null;          // species chosen for the next test record
let lastFix = null;
let lastRecord = null;      // the record photos are added to

// ---------------------------------------------------------------- Packs
export async function renderPacks(el) {
  const manifest = await getKV('pack_manifest');
  const maps = await listMapPacks();
  el.innerHTML = `
    <h2>Packs</h2>
    <p>Open the phone pack (<b>phone_pack_….zip</b>) and the map packs (<b>Zoomstack_….pmtiles</b>)
       from OneDrive or Downloads. They are copied into the app, so they work with no signal.</p>
    <p><button class="primary" id="open-packs">Open pack files…</button></p>
    <div class="log" id="pack-log"></div>
    <h3>Phone pack</h3>
    <p>${manifest ? `Made ${esc(manifest.made)} · ${manifest.counts.taxa} taxa · ${manifest.counts.jobs} open jobs · ${manifest.counts.sites} sites`
      : '<span class="note">None yet.</span>'}</p>
    <h3>Map packs</h3>
    ${maps.length ? maps.map((m) => `<p>${esc(m.name)} – ${(m.size / 1e6).toFixed(1)} MB
       <button data-del="${esc(m.name)}">Remove</button></p>`).join('') : '<p class="note">None yet.</p>'}`;
  const log = (t) => { el.querySelector('#pack-log').textContent = t; };
  const input = document.querySelector('#pack-input');
  el.querySelector('#open-packs').onclick = () => {
    input.value = '';
    input.onchange = async () => {
      try {
        await packs.openFiles([...input.files], log);
      } catch (e) {
        log(`Could not open: ${e.message}`);
        await recordResult('pack opened', false, e.message);
      }
      renderPacks(el);
    };
    input.click();
  };
  el.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (confirm(`Remove map pack ${b.dataset.del} from this phone?`)) {
        await removeMapPack(b.dataset.del);
        renderPacks(el);
      }
    };
  });
}

// ---------------------------------------------------------------- Record (species, GPS, camera)
export async function renderRecord(el) {
  const recs = await db.records.orderBy('created_at').reverse().limit(10).toArray();
  if (!lastRecord && recs.length) lastRecord = recs[0];   // after a reopen, photos go to the latest record
  el.innerHTML = `
    <h2>Test record</h2>
    <h3>1. Species</h3>
    ${species.loaded() ? '' : '<p class="bad">Open the phone pack first (Packs screen).</p>'}
    <input type="search" id="sp-q" placeholder="Type, e.g. pter mad" autocomplete="off" ${species.loaded() ? '' : 'disabled'}>
    <p class="note" id="sp-time"></p>
    <div id="sp-hits"></div>
    <p id="sp-picked">${picked ? `Picked: <i>${esc(picked.label)}</i> ${esc(picked.common)}` : ''}</p>
    <h3>2. Where</h3>
    <div class="fix" id="fix">–</div>
    <p class="note" id="fix-note">Waiting for GPS…</p>
    <p><button class="primary" id="save" disabled>Save test record</button></p>
    <h3>3. Photo</h3>
    <p><button id="photo" ${lastRecord ? '' : 'disabled'}>Take photo for ${esc(lastRecord?.record_ref || '…')}</button></p>
    <div class="photos" id="photos"></div>
    <div class="log" id="rec-log"></div>
    <h3>Saved test records</h3>
    ${recs.map((r) => `<p>${esc(r.record_ref)} <i>${esc(r.species_name || 'unidentified')}</i> ${esc(r.grid_ref)} (±${r.gps_accuracy_m} m)</p>`).join('') || '<p class="note">None yet.</p>'}`;
  const log = (t) => { el.querySelector('#rec-log').textContent = t; };

  const q = el.querySelector('#sp-q');
  q.oninput = async () => {
    const { hits, ms, candidates } = await species.search(q.value);
    el.querySelector('#sp-time').textContent = q.value ? `${hits.length} shown of ${candidates} matches in ${ms} ms` : '';
    if (q.value.length >= 3) await recordResult('species search speed', ms < 150, `"${q.value}": ${ms} ms over ${species.taxonCount()} taxa (index built in ${species.buildMs} ms)`);
    el.querySelector('#sp-hits').innerHTML = hits.map((h, i) => `<button class="hit" data-i="${i}"><i>${esc(h.label)}</i>
      ${esc(h.common)}<small>${esc(h.rank)} · ${esc(h.order)} · ${esc(h.family)}${h.kind !== 'name' ? ` · matched ${h.kind} “${esc(h.matched)}”` : ''}</small></button>`).join('');
    el.querySelectorAll('.hit').forEach((b) => {
      b.onclick = async () => {
        picked = hits[+b.dataset.i];
        await species.remember(picked.tvk);
        el.querySelector('#sp-picked').innerHTML = `Picked: <i>${esc(picked.label)}</i> ${esc(picked.common)}`;
        el.querySelector('#sp-hits').innerHTML = '';
        q.value = '';
        el.querySelector('#save').disabled = !lastFix;
      };
    });
  };

  gps.start((fix) => {
    lastFix = fix;
    el.querySelector('#fix').textContent = fix.gridref || 'no grid ref';
    el.querySelector('#fix-note').textContent = `±${fix.acc} m · ${fix.precision} m square · ${fix.lat}, ${fix.lon}`;
    el.querySelector('#save').disabled = !fix.gridref;
  }, (err) => {
    el.querySelector('#fix-note').textContent = `GPS: ${err.message}`;
    recordResult('GPS fix', false, err.message);
  }, async (fix) => {
    el.querySelector('#fix-note').innerHTML = `<b class="bad">Location is set to Approximate (±${fix.acc} m).</b>
      Grid refs are refused. Long-press the app icon → App info → Permissions → Location → turn on “Use precise location”.`;
    await recordResult('precise location', false, `accuracy stuck at ${fix.acc} m`);
  });

  el.querySelector('#save').onclick = async () => {
    const f = lastFix;
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    let visit_uuid = await getKV('test_visit');
    if (!visit_uuid) { visit_uuid = uuid(); await setKV('test_visit', visit_uuid); }
    const rec = { record_uuid: uuid(), record_ref: await nextRef('record'), visit_uuid, device: await getKV('device', 'W'),
      mode: 'Personal', site_name: 'Stage 1 test', date, time: now.toTimeString().slice(0, 5),
      species_name: picked?.name || '', species_tvk: picked?.tvk || '', common_name: picked?.common || '',
      order_name: picked?.order || '', family: picked?.family || '', taxon_rank: picked?.rank || '',
      unidentified: picked ? '' : 'yes', unidentified_note: picked ? '' : 'stage 1 test', quantity: '', sex: '',
      stage: 'Adult', method: 'Field Observation', certainty: picked ? 'Certain' : '',
      grid_ref: f.gridref, gridref_precision_m: f.precision, gridref_source: 'GPS', lat: f.lat, lon: f.lon,
      gps_accuracy_m: f.acc, recorder: '', determiner: '', comment: 'stage 1 test record', keep_flag: '',
      photo_files: '', created_at: now.toISOString().slice(0, 19), updated_at: now.toISOString().slice(0, 19) };
    rec._visit = { visit_uuid, visit_ref: 'TEST', device: rec.device, mode: 'Personal', site_name: 'Stage 1 test', date,
      created_at: rec.created_at, updated_at: rec.updated_at };
    await db.records.put(rec);
    lastRecord = rec;
    await recordResult('GPS fix', true, `${f.gridref} at ±${f.acc} m`);
    await recordResult('record saved', true, rec.record_ref);
    await renderRecord(el);
    el.querySelector('#rec-log').textContent = `Saved ${rec.record_ref} at ${f.gridref}. Now take a photo, or reload the app to check it is still there.`;
  };

  const input = document.querySelector('#camera-input');
  el.querySelector('#photo').onclick = () => camera.openCamera(lastRecord.record_uuid, input);
  input.onchange = async () => {
    try {
      const p = await camera.takePhotoFrom(input);
      if (p) {
        log(`Photo saved: ${p.w}×${p.h}, ${(p.bytes / 1e6).toFixed(2)} MB (from ${(p.original_bytes / 1e6).toFixed(1)} MB)`);
        await recordResult('camera photo', true, `${p.w}×${p.h}, ${(p.bytes / 1e6).toFixed(2)} MB`);
        showPhotos(el);
      }
    } catch (e) {
      log(`Photo failed: ${e.message}`);
      await recordResult('camera photo', false, e.message);
    }
  };
  showPhotos(el);
}

async function showPhotos(el) {
  if (!lastRecord) return;
  const ps = await db.photos.where('owner_uuid').equals(lastRecord.record_uuid).toArray();
  el.querySelector('#photos').innerHTML = ps.map((p) => `<img src="${URL.createObjectURL(p.blob)}" alt="">`).join('');
}

// If Android closed the app while the camera was open, come back to the Record screen.
export async function afterCameraReload() {
  const pending = await camera.cameBackAfterReload();
  if (!pending) return false;
  lastRecord = await db.records.get(pending.owner);
  await recordResult('app reopened after camera', true, 'the record was kept');
  return true;
}

// ---------------------------------------------------------------- Export
export async function renderExport(el) {
  const n = await db.records.count();
  const p = await db.photos.count();
  const last = await getKV('last_exported');
  el.innerHTML = `
    <h2>Export test</h2>
    <p>${n} test record(s), ${p} photo(s). Last exported: ${last ? new Date(last).toLocaleString('en-GB') : 'never'}.</p>
    <p>Try each route and check on the PC that the files arrived in OneDrive <b>Field visits</b>.</p>
    <p><button class="primary" id="ra">A · Save into a folder</button><br><span class="note">Pick OneDrive → Field visits in the file picker.</span></p>
    <p><button class="primary" id="rb">B · Share the files</button><br><span class="note">Pick OneDrive in the share sheet, then the Field visits folder.</span></p>
    <p><button class="primary" id="rc">C · Save zip to Downloads</button><br><span class="note">Then upload it from Downloads in the OneDrive app.</span></p>
    <div class="log" id="ex-log"></div>`;
  const log = (t) => { el.querySelector('#ex-log').textContent = t; };
  el.querySelector('#ra').onclick = () => exporter.routeA(log);
  el.querySelector('#rb').onclick = () => exporter.routeB(log);
  el.querySelector('#rc').onclick = () => exporter.routeC(log);
}
