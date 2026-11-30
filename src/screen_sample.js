// A sample at a point: method, notes, photos. A new sample shows its pot label large afterwards.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import * as S from './sampling.js';
import { methodList } from './lists.js';
import { photosHtml, wirePhotos } from './photoblock.js';
import { renderLabelView } from './labelview.js';
import { esc, options } from './util.js';

// params: { row_uuid } to edit; { point_uuid } for a new sample; fresh = this sample was just made (photo taken before Save)
export async function renderSample(el, params = {}) {
  let row = params.row_uuid ? await db.rows.get(params.row_uuid) : null;
  const point = await db.entries.get(row ? row.parent_uuid : params.point_uuid);
  if (!point) return nav.go('visits');
  const visit = await db.visits.get(point.visit_uuid);
  const methods = await methodList();
  const photos = row ? await store.recordPhotos(row.row_uuid) : [];
  const fresh = !!params.fresh;
  el.innerHTML = `
    <p><button id="back">‹ Point ${point.point_number}</button></p>
    <h2>${row ? `Edit ${esc(row.label)}` : 'Add sample'} <span class="note">Point ${point.point_number}</span></h2>
    <label for="method">Method</label>
    <select id="method">${options(methods, row?.method || methods[0])}</select>
    ${photosHtml(photos)}
    <label for="notes">Notes</label>
    <textarea id="notes" rows="3">${esc(row?.notes || '')}</textarea>
    <p class="bad" id="msg"></p>
    <p><button class="primary" id="save">Save</button></p>
    ${row ? '<p><button class="danger" id="del-sample">Delete sample</button></p>' : ''}
    <div class="log" id="item-log">${esc(params.note || '')}</div>`;
  const $ = (s) => el.querySelector(s);
  const toPoint = () => nav.go('point', { point_uuid: point.entry_uuid });
  $('#back').onclick = toPoint;

  async function persist() {
    const r = row || { ...(await E.rowBase(point)) };
    const method = $('#method').value;
    if (!row || row.method !== method) {          // a new sample, or another method: number and label follow the method
      const n = await E.nextSampleNumber(point.entry_uuid, method);
      Object.assign(r, { method, sample_number: n, label: S.sampleLabel(method, point.point_number, n) });
    }
    r.notes = $('#notes').value.trim();
    await E.saveRow(r);
    row = r;
    return r;
  }
  $('#save').onclick = async () => {
    const wasNew = !row;
    const r = await persist();
    if (wasNew || fresh) showLabel(r);
    else toPoint();
  };
  const showLabel = (r) => renderLabelView(el, { heading: 'Sample saved', label: S.potLabel(visit.date, r.label), site: visit.site_name,
    actions: [{ id: 'another', text: 'Add another sample', primary: true, run: () => nav.go('sample', { point_uuid: point.entry_uuid }) },
      { id: 'to-point', text: `Back to Point ${point.point_number}`, run: toPoint }] });
  wirePhotos(el, { photos, persist: async () => (await persist())?.row_uuid, back: (id) => ({ screen: 'sample', params: { row_uuid: id, fresh: fresh || !params.row_uuid } }) });
  $('#del-sample')?.addEventListener('click', async () => {
    const note = row.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
    if (!confirm(`Delete sample ${row.label}?${note}`)) return;
    await E.deleteSample(row.row_uuid);
    toPoint();
  });
}
