// Add or edit a record: species (or unidentified), count, sex, stage, method, place, people, photos.
import { db, getKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as species from './species.js';
import * as camera from './camera.js';
import { placeHtml, initPlace } from './placepicker.js';
import { getFieldLocks, setFieldLocks, PADS, padLabel } from './fieldlocks.js';
import { esc, datalist, options } from './util.js';

const FALLBACK = { sex: ['Female', 'Male', 'Mixed', 'Not recorded'], stage: ['Adult'], method: ['Field Observation'], certainty: ['Certain', 'Likely', 'Uncertain'] };

async function lists() {
  const t = await getKV('pack_lists.json');
  return { ...FALLBACK, ...(t ? JSON.parse(t) : {}) };
}

// Values used earlier in this visit (or this job) for the free-text fields
async function earlierValues(visit, field) {
  const visits = visit.job_name ? await db.visits.filter((v) => v.job_name === visit.job_name).toArray() : [visit];
  const out = [];
  for (const v of visits) for (const r of await db.records.where('visit_uuid').equals(v.visit_uuid).toArray()) out.push(r[field]);
  return out;
}

const otherSex = (s) => (s === 'Male' ? 'Female' : s === 'Female' ? 'Male' : '');

// params: { record_uuid } to edit; { visit_uuid, prefill } for a new record; {} = new record in the open visit
export async function renderRecord(el, params = {}) {
  let rec = params.record_uuid ? await db.records.get(params.record_uuid) : null;
  const visit = rec ? await db.visits.get(rec.visit_uuid) : (params.visit_uuid ? await db.visits.get(params.visit_uuid) : await store.openVisit());
  if (!visit) {
    el.innerHTML = `<h2>Record</h2><p>No visit is open. Start a visit first, then add records to it.</p>
      <p><button class="primary" id="start">Start a visit</button><button id="to-visits">Visits</button></p>`;
    el.querySelector('#start').onclick = () => nav.go('visitform');
    el.querySelector('#to-visits').onclick = () => nav.go('visits');
    return;
  }
  const L = await lists();
  const usual = (await getKV('usual_methods', [])).filter((m) => L.method.includes(m));
  const pre = params.prefill || {};
  const people = (await getKV('pack_people.json')) ? JSON.parse(await getKV('pack_people.json')) : { recorders: [], determiners: [] };
  // A new record starts each field from: the carried record (Save + other sex), else its padlock, else the usual default.
  const locks = rec ? {} : await getFieldLocks(visit.visit_uuid);
  const init = (f, dflt) => (rec ? rec[f] : pre[f] !== undefined ? pre[f] : f in locks ? locks[f] : dflt) ?? dflt;
  const defStage = init('stage', (await getKV('last_stage')) ?? 'Adult');
  const defMethod = init('method', (await getKV('last_method')) ?? 'Field Observation');
  const wait8 = !!(await getKV('wait_for_8', false));
  const st = {
    picked: rec ? (rec.species_tvk ? { name: rec.species_name, tvk: rec.species_tvk, common: rec.common_name, order: rec.order_name,
      family: rec.family, rank: rec.taxon_rank, label: rec.species_name } : null) : pre.picked || null,
    unident: rec ? !!rec.unidentified : false,
  };
  const fixed0 = rec ? { gridref: rec.grid_ref, precision: rec.gridref_precision_m, source: rec.gridref_source, lat: rec.lat, lon: rec.lon, acc: rec.gps_accuracy_m }
    : pre.fixed || null;
  const photos = rec ? await store.recordPhotos(rec.record_uuid) : [];
  const trapOpts = await earlierValues(visit, 'sub_location');
  const methodList = [...usual, ...L.method.filter((m) => !usual.includes(m))];
  el.innerHTML = `
    <p><button id="back">‹ ${esc(visit.visit_ref)}</button></p>
    <h2>${rec ? `Edit ${esc(rec.record_ref)}` : 'New record'} <span class="note">${esc(visit.site_name)}</span></h2>
    <h3>Species</h3>
    ${species.loaded() ? '' : '<p class="bad">Open the phone pack first (More → Packs).</p>'}
    <label class="check"><input type="checkbox" id="unident"> Unidentified</label>
    <div id="sp-box">
      <input type="search" id="sp-q" placeholder="Type, e.g. pter mad" autocomplete="off" ${species.loaded() ? '' : 'disabled'}>
      <p class="note" id="sp-time"></p>
      <div id="sp-hits"></div>
    </div>
    <div id="un-box" hidden><label>Note (what you can tell)</label><input type="text" id="un-note" value="${esc(rec?.unidentified_note || '')}"></div>
    <p id="sp-picked"></p>
    <div class="grid2">
      <div><label>No. (blank = present)</label><input type="number" id="qty" min="1" step="1" inputmode="numeric" value="${esc(rec ? rec.quantity : '')}"></div>
      <div>${padLabel('Sex', 'sex', 'sex', !rec)}<select id="sex">${options(L.sex, init('sex', '') || '', '–')}</select></div>
      <div>${padLabel('Stage', 'stage', 'stage', !rec)}<select id="stage">${options(L.stage, defStage)}</select></div>
      <div>${padLabel('Certainty', 'certainty', 'certainty', !rec)}<select id="certainty">${options(L.certainty, init('certainty', 'Certain') || 'Certain')}</select></div>
    </div>
    ${padLabel('Method', 'method', 'method', !rec)}
    <select id="method">${options(methodList, defMethod)}</select>
    ${padLabel('Sub-location', 'sub_location', 'subloc', !rec)}
    <input type="text" id="subloc" list="subloc-list" autocomplete="off" value="${esc(init('sub_location', ''))}">
    ${datalist('subloc-list', trapOpts)}
    <h3>Where</h3>
    ${placeHtml()}
    ${padLabel('Determiner', 'determiner', 'determiner', !rec)}
    <input type="text" id="determiner" list="det-list" autocomplete="off" value="${esc(init('determiner', visit.recorder ?? ''))}">
    ${datalist('det-list', [...(people.determiners || []), ...(people.recorders || [])])}
    ${padLabel('Comment', 'comment', 'comment', !rec)}
    <textarea id="comment" rows="3">${esc(init('comment', '') || '')}</textarea>
    <h3>Photos</h3>
    <div class="photos" id="photos">${photos.map((p) => `<figure><img src="${URL.createObjectURL(p.blob)}" alt="${esc(p.file_name)}">
      <button data-del-photo="${esc(p.uuid)}">Remove</button></figure>`).join('')}</div>
    <p><button id="photo">Add photo</button><br><span class="note">Taking a photo saves the record first.</span></p>
    <p class="bad" id="msg"></p>
    <p><button class="primary" id="save">Save</button>
       ${rec ? '' : '<button id="save-other" class="primary">Save + other sex</button>'}</p>
    <p><button id="save-low" class="small" hidden></button></p>
    ${rec ? '<p><button class="danger" id="del-rec">Delete record</button></p>' : ''}
    <div class="log" id="rec-log"></div>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go('visit', { uuid: visit.visit_uuid });

  // ---- species
  const showPicked = () => {
    $('#unident').checked = st.unident;
    $('#sp-box').hidden = st.unident;
    $('#un-box').hidden = !st.unident;
    $('#sp-picked').innerHTML = st.unident ? '' : st.picked ? `Picked: <i>${esc(st.picked.label || st.picked.name)}</i> ${esc(st.picked.common)}` : '';
  };
  showPicked();
  $('#unident').onchange = () => { st.unident = $('#unident').checked; showPicked(); };
  $('#sp-q').oninput = async () => {
    const q = $('#sp-q').value;
    const { hits, ms, candidates } = await species.search(q);
    $('#sp-time').textContent = q ? `${hits.length} shown of ${candidates} matches in ${ms} ms` : '';
    $('#sp-hits').innerHTML = hits.map((h, i) => `<button class="hit" data-i="${i}"><i>${esc(h.label)}</i> ${esc(h.common)}
      <small>${esc(h.rank)} · ${esc(h.order)} · ${esc(h.family)}${h.kind !== 'name' ? ` · matched ${h.kind} “${esc(h.matched)}”` : ''}</small></button>`).join('');
    el.querySelectorAll('.hit').forEach((b) => {
      b.onclick = async () => {
        st.picked = hits[+b.dataset.i];
        await species.remember(st.picked.tvk);
        $('#sp-hits').innerHTML = '';
        $('#sp-q').value = '';
        showPicked();
      };
    });
  };

  // ---- place (shared with sample points and traps: placepicker.js)
  // "Wait for 8 figures" (More): a new, unlocked record with no typed ref waits for a ±10 m fix, or is saved at the current figures
  let place = null;
  const waiting = () => wait8 && !rec && !place.st.lock && !place.st.fixed && !$('#typed').value.trim() && !!place.st.best?.gridref && place.st.best.acc > 10;
  const showSave = () => {
    if (!place) return;
    const w = waiting();
    $('#save').textContent = w ? `Waiting for 8 figures (±${place.st.best.acc} m)…` : 'Save';
    $('#save').disabled = w;
    if ($('#save-other')) $('#save-other').disabled = w;
    $('#save-low').hidden = !w;
    if (w) $('#save-low').textContent = `Save at ${place.st.best.precision === 100 ? 6 : 4} figures`;
  };
  place = await initPlace(el, { visit, fixed: fixed0, fromRef: pre.fromRef || '', useLock: !rec, onChange: showSave });
  place.refresh();
  place.start();

  // ---- field padlocks (new records only)
  const showPad = (f) => {
    const b = $(`#pad-${f}`), on = f in locks;
    b.textContent = on ? '🔒' : '🔓';
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  };
  for (const f of Object.keys(PADS)) {
    const b = $(`#pad-${f}`);
    if (!b) continue;
    showPad(f);
    b.onclick = async () => {
      if (f in locks) delete locks[f]; else locks[f] = $(PADS[f]).value.trim();
      await setFieldLocks(visit.visit_uuid, locks);
      showPad(f);
    };
  }

  // ---- save
  async function persist() {
    const msg = (t) => { $('#msg').textContent = t; return null; };
    place.clearMsg();
    if (!st.unident && !st.picked) return msg('Pick a species, or tick Unidentified.');
    const q = $('#qty').value.trim();
    if (q && !(/^\d+$/.test(q) && +q >= 1)) return msg('No. must be a whole number, or blank for present.');
    const res = place.resolve();
    if (res.error) return msg(res.error);
    const loc = res.loc;
    const p = st.picked;
    const isNew = !rec;
    const r = rec || { ...(await store.newRecordBase(visit)) };
    Object.assign(r, {
      species_name: st.unident ? '' : p.name, species_tvk: st.unident ? '' : p.tvk, common_name: st.unident ? '' : p.common || '',
      order_name: st.unident ? '' : p.order || '', family: st.unident ? '' : p.family || '', taxon_rank: st.unident ? '' : p.rank || '',
      unidentified: st.unident ? 'yes' : '', unidentified_note: st.unident ? $('#un-note').value.trim() : '',
      quantity: q, sex: $('#sex').value, stage: $('#stage').value, method: $('#method').value, certainty: $('#certainty').value,
      sub_location: $('#subloc').value.trim(),
      grid_ref: loc.gridref, gridref_precision_m: loc.precision, gridref_source: loc.source, lat: loc.lat, lon: loc.lon, gps_accuracy_m: loc.acc ?? '',
      recorder: visit.recorder || '', determiner: $('#determiner').value.trim(), comment: $('#comment').value.trim(),
    });
    await store.saveRecord(r);
    if (isNew && Object.keys(locks).length) {          // a padlocked field now holds what was just saved
      for (const f of Object.keys(locks)) locks[f] = r[f];
      await setFieldLocks(visit.visit_uuid, locks);
    }
    rec = r;
    return r;
  }

  const saveAndLeave = async () => { if (await persist()) nav.go('visit', { uuid: visit.visit_uuid }); };
  $('#save').onclick = saveAndLeave;
  $('#save-low').onclick = saveAndLeave;
  $('#save-other')?.addEventListener('click', async () => {
    const sex = otherSex($('#sex').value);
    if (!sex) return ($('#msg').textContent = 'Pick Male or Female first.');
    const r = await persist();
    if (!r) return;
    nav.go('record', { visit_uuid: visit.visit_uuid, prefill: { picked: st.picked, sex, stage: r.stage, method: r.method, certainty: r.certainty,
      sub_location: r.sub_location, determiner: r.determiner, fromRef: r.record_ref,
      fixed: { gridref: r.grid_ref, precision: r.gridref_precision_m, source: r.gridref_source, lat: r.lat, lon: r.lon, acc: r.gps_accuracy_m } } });
  });
  $('#del-rec')?.addEventListener('click', async () => {
    const n = photos.length;
    const note = rec.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
    if (!confirm(`Delete ${rec.record_ref} and its ${n} photo${n === 1 ? '' : 's'}?${note}`)) return;
    await store.deleteRecord(rec.record_uuid);
    nav.go('visit', { uuid: visit.visit_uuid });
  });

  // ---- photos (the record is saved before the camera opens)
  const input = document.querySelector('#camera-input');
  $('#photo').onclick = async () => {
    const r = await persist();
    if (r) await camera.openCamera(r.record_uuid, input);
  };
  input.onchange = async () => {
    try {
      const p = await camera.takePhotoFrom(input);
      if (p) await nav.go('record', { record_uuid: p.owner_uuid, note: `Photo saved: ${p.w}×${p.h}, ${(p.bytes / 1e6).toFixed(2)} MB (from ${(p.original_bytes / 1e6).toFixed(1)} MB)` });
    } catch (e) {
      $('#rec-log').textContent = `Photo failed: ${e.message}`;
    }
  };
  el.querySelectorAll('[data-del-photo]').forEach((b) => {
    b.onclick = async () => {
      const p = photos.find((x) => x.uuid === b.dataset.delPhoto);
      const note = p.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
      if (!confirm(`Remove photo ${p.file_name}?${note}`)) return;
      await store.deletePhoto(p.uuid);
      nav.go('record', { record_uuid: rec.record_uuid });
    };
  });
  if (params.note) $('#rec-log').textContent = params.note;
}
