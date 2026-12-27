// Record details: species, where, No., sex, stage, method, sub-location, comment, determiner, photos.
// Changes this record only (locks live on the visit page). One Save.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as species from './species.js';
import * as locate from './locate.js';
import * as P from './pack.js';
import { openCamera, openGallery } from './camera.js';
import { whereHtml, initWhere } from './placepicker.js';
import { thumbsHtml, wireThumbs } from './photoblock.js';
import { header, datalist, groupedSelect } from './ui.js';
import { esc } from './util.js';

export async function renderDetails(el, params = {}) {
  await locate.settlePending();
  const rec = await db.records.get(params.record_uuid);
  if (!rec) return nav.go('visits');
  const visit = await db.visits.get(rec.visit_uuid);
  const L = await P.lists();
  const people = await P.packJSON('people', { recorders: [], determiners: [] });
  const subs = await P.subLocations(visit);
  const photos = await store.recordPhotos(rec.record_uuid);
  const st = { picked: rec.species_tvk ? { name: rec.species_name, tvk: rec.species_tvk, common: rec.common_name, order: rec.order_name, family: rec.family, rank: rec.taxon_rank } : null };
  const was = rec.grid_ref ? { gridref: rec.grid_ref, precision: rec.gridref_precision_m, source: rec.gridref_source, lat: rec.lat, lon: rec.lon, acc: rec.gps_accuracy_m } : null;

  el.innerHTML = `
    ${header({ title: 'Record details', sub: `${visit.site_name || 'No site name yet'} · ${rec.record_ref}`, back: 'Visit' })}
    <div class="body">
      <label for="sp-q">Species</label>
      <input type="search" id="sp-q" autocomplete="off" placeholder="Type part of a name, e.g. pter mad" value="${esc(rec.species_name)}">
      <div id="sp-hits"></div>
      <label class="check"><input type="checkbox" id="unident" ${rec.unidentified ? 'checked' : ''}> Unidentified (add a note)</label>
      <div id="un-box" ${rec.unidentified ? '' : 'hidden'}><label for="un-note">Note (what you can tell)</label><input type="text" id="un-note" value="${esc(rec.unidentified_note)}"></div>
      ${whereHtml({ lockable: false, extra: '<div class="hint">To correct this record only. Lock is on the Visit screen.</div>' })}
      <div class="grid3">
        <div><label for="qty">No.</label><input type="number" id="qty" min="1" step="1" inputmode="numeric" placeholder="1" value="${esc(rec.quantity)}"></div>
        <div><label for="sex">Sex</label>${groupedSelect('sex', L.sex, P.mostUsed(L, 'sex'), rec.sex, L.sex.length ? null : '–')}</div>
        <div><label for="stage">Stage</label>${groupedSelect('stage', L.stage, P.mostUsed(L, 'stage'), rec.stage, '(not set)')}</div>
      </div>
      <label for="method">Method</label>${groupedSelect('method', L.method, P.mostUsed(L, 'method'), rec.method, rec.method ? null : '–')}
      <label for="subloc">Sub-location</label><input type="text" id="subloc" list="subs" autocomplete="off" placeholder="Pick or type new" value="${esc(rec.sub_location)}">
      ${datalist('subs', subs)}
      <label for="comment">Comment</label><textarea id="comment" rows="2">${esc(rec.comment)}</textarea>
      <label for="det">Determiner</label><input type="text" id="det" list="det-list" autocomplete="off" value="${esc(rec.determiner)}">
      ${datalist('det-list', [...(people.determiners || []), ...(people.recorders || [])])}
      <div class="btnrow"><button type="button" id="take-photo">📷 Take photo</button><button type="button" id="gallery">Choose from gallery</button></div>
      <div class="hint">Photos: ${photos.length} · tap one to view or remove. Gallery: pick one or more pictures already on the phone.</div>
      ${thumbsHtml(photos)}
      <p class="bad" id="msg"></p>
      <div class="log" id="item-log" ${params.note ? '' : 'hidden'}>${esc(params.note || '')}</div>
      <button type="button" class="primary wide" id="save">Save</button>
      <div class="hint centre">Changes this record only. Locks for new records are on the Visit screen.</div>
    </div>`;
  const $ = (s) => el.querySelector(s);
  const toVisit = () => nav.go('visit', { uuid: visit.visit_uuid });
  $('#back').onclick = toVisit;
  const where = initWhere(el, { loc: was, follow: false });
  wireThumbs(el, photos, () => nav.go('details', { record_uuid: rec.record_uuid }));

  $('#unident').onchange = () => { $('#un-box').hidden = !$('#unident').checked; };
  let turn = 0;
  $('#sp-q').oninput = async () => {
    const mine = ++turn, text = $('#sp-q').value.trim();
    st.picked = null;
    const { hits } = text.length < 2 ? { hits: [] } : await species.search(text, 8);
    if (mine !== turn) return;
    $('#sp-hits').innerHTML = hits.map((h, i) => `<div class="hitrow"><button type="button" class="hit" data-i="${i}"><span><i>${esc(h.label)}</i></span><small>${esc(h.common)}</small></button></div>`).join('');
    el.querySelectorAll('[data-i]').forEach((b) => {
      b.onclick = async () => {
        st.picked = hits[+b.dataset.i];
        await species.remember(st.picked.tvk);
        $('#sp-q').value = st.picked.name;
        $('#sp-hits').innerHTML = '';
        $('#unident').checked = false;
        $('#un-box').hidden = true;
      };
    });
  };

  async function persist() {
    const fail = (t) => { $('#msg').textContent = t; return false; };
    const unident = $('#unident').checked;
    if (!unident && !st.picked) return fail('Pick a species from the list, or tick Unidentified.');
    const q = $('#qty').value.trim();
    if (q && !(/^\d+$/.test(q) && +q >= 1)) return fail('No. must be 1 or more.');
    const sub = await P.confirmSub(visit, $('#subloc').value);
    if (sub === null) return fail('Pick a sub-location from the list, or confirm the new one.');
    const p = unident ? null : st.picked;
    const r = await db.records.get(rec.record_uuid);
    Object.assign(r, {
      species_name: p?.name || '', species_tvk: p?.tvk || '', common_name: p?.common || '', order_name: p?.order || '', family: p?.family || '', taxon_rank: p?.rank || '',
      unidentified: unident ? 'yes' : '', unidentified_note: unident ? $('#un-note').value.trim() : '',
      quantity: q, sex: $('#sex').value, stage: $('#stage').value, method: $('#method').value, sub_location: sub,
      determiner: $('#det').value.trim(), comment: $('#comment').value.trim(),
    });
    if (where.st.loc !== was) Object.assign(r, locate.recordLoc(where.st.loc), { locating_until: 0 });
    await store.saveRecord(r);
    return true;
  }
  $('#save').onclick = async () => { if (await persist()) toVisit(); };
  const back = { screen: 'details', params: { record_uuid: rec.record_uuid } };      // photos save the record first
  $('#take-photo').onclick = async () => { if (await persist()) await openCamera(rec.record_uuid, back); };
  $('#gallery').onclick = async () => { if (await persist()) openGallery(rec.record_uuid, back); };
}
