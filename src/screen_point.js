// Sample points: the form (new / edit) and the point's page with its samples.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import { placeHtml, initPlace } from './placepicker.js';
import { photosHtml, wirePhotos } from './photoblock.js';
import { esc, fmtDate } from './util.js';

const word = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// params: { point_uuid } to edit; { visit_uuid } for a new point
export async function renderPointForm(el, params = {}) {
  let pt = params.point_uuid ? await db.entries.get(params.point_uuid) : null;
  const visit = await db.visits.get(pt ? pt.visit_uuid : params.visit_uuid);
  if (!visit) return nav.go('visits');
  const photos = pt ? await store.recordPhotos(pt.entry_uuid) : [];
  el.innerHTML = `
    <p><button id="back">‹ ${esc(pt ? `Point ${pt.point_number}` : visit.visit_ref)}</button></p>
    <h2>${pt ? `Edit Point ${pt.point_number}` : 'New sample point'} <span class="note">${esc(visit.site_name)}</span></h2>
    <h3>Where</h3>
    ${placeHtml()}
    <label for="subloc">Sub-location</label>
    <input type="text" id="subloc" autocomplete="off" value="${esc(pt?.sub_location || '')}">
    ${photosHtml(photos)}
    <label for="notes">Notes</label>
    <textarea id="notes" rows="3">${esc(pt?.notes || '')}</textarea>
    <p class="bad" id="msg"></p>
    <p><button class="primary" id="save">Save</button></p>
    ${pt ? '<p><button class="danger" id="del-point">Delete point</button></p>' : ''}
    <div class="log" id="item-log">${esc(params.note || '')}</div>`;
  const $ = (s) => el.querySelector(s);
  const goBack = () => nav.go(pt ? 'point' : 'visit', pt ? { point_uuid: pt.entry_uuid } : { uuid: visit.visit_uuid });
  $('#back').onclick = goBack;
  const place = await initPlace(el, { visit, fixed: pt ? E.placeOf(pt) : null, useLock: !pt });
  place.refresh();
  place.start();

  async function persist() {
    const res = place.resolve();
    if (res.error) { $('#msg').textContent = res.error; return null; }
    const e = pt || { ...(await E.entryBase(visit, E.POINT)), point_number: await E.nextPointNumber(visit.visit_uuid) };
    E.applyLoc(e, res.loc);
    Object.assign(e, { sub_location: $('#subloc').value.trim(), notes: $('#notes').value.trim() });
    await E.saveEntry(e);
    pt = e;
    return e;
  }
  $('#save').onclick = async () => {
    const e = await persist();
    if (e) nav.go('point', { point_uuid: e.entry_uuid });
  };
  wirePhotos(el, { photos, persist: async () => (await persist())?.entry_uuid, back: (id) => ({ screen: 'pointform', params: { point_uuid: id } }) });
  $('#del-point')?.addEventListener('click', () => deletePoint(pt, visit.visit_uuid));
}

async function deletePoint(pt, visitUuid) {
  const { samples } = await E.pointCounts(pt.entry_uuid);
  const note = pt.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
  if (!confirm(`Delete Point ${pt.point_number} with ${word(samples, 'sample')}?${note}`)) return;
  await E.deleteEntry(pt.entry_uuid);
  nav.go('visit', { uuid: visitUuid });
}

export async function renderPoint(el, { point_uuid }) {
  const pt = await db.entries.get(point_uuid);
  if (!pt) return nav.go('visits');
  const visit = await db.visits.get(pt.visit_uuid);
  const samples = await E.samplesOf(point_uuid);
  const photoCount = (uuid) => db.photos.where('owner_uuid').equals(uuid).count();
  const lines = await Promise.all(samples.map(async (r) => {
    const n = await photoCount(r.row_uuid);
    return `<button class="item" data-sample="${esc(r.row_uuid)}"><b>${esc(r.label)}</b> <span class="note">${esc(r.method)}</span>
      <small>${esc(r.time)}${r.notes ? ` · ${esc(r.notes)}` : ''}${n ? ` · ${word(n, 'photo')}` : ''}</small></button>`;
  }));
  const np = await photoCount(point_uuid);
  el.innerHTML = `
    <p><button id="back">‹ ${esc(visit.visit_ref)}</button></p>
    <h2>Point ${pt.point_number} <span class="note">${esc(visit.site_name)}</span></h2>
    <div class="card">
      ${esc(pt.grid_ref)} · ${esc(pt.gridref_source)} · ${pt.gridref_precision_m} m square · ${fmtDate(visit.date)}
      ${pt.sub_location ? `<br>Sub-location: ${esc(pt.sub_location)}` : ''}${np ? `<br>${word(np, 'photo')}` : ''}
      ${pt.notes ? `<br><span class="note">${esc(pt.notes)}</span>` : ''}
      <p><button id="edit-point">Edit point</button></p>
    </div>
    <p><button class="primary" id="add-sample">Add sample</button></p>
    <h3>${word(samples.length, 'sample')}</h3>
    ${lines.join('') || '<p class="note">No samples yet.</p>'}`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go('visit', { uuid: visit.visit_uuid });
  $('#edit-point').onclick = () => nav.go('pointform', { point_uuid });
  $('#add-sample').onclick = () => nav.go('sample', { point_uuid });
  el.querySelectorAll('[data-sample]').forEach((b) => { b.onclick = () => nav.go('sample', { row_uuid: b.dataset.sample }); });
}
