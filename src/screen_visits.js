// Visits screen: the list of visits, and one visit's page (header, its records, End / Export / Delete).
import { db, getKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import { renderSampling } from './visit_sampling.js';
import { esc, fmtDate } from './util.js';

const photoWord = (n) => `${n} photo${n === 1 ? '' : 's'}`;
const recordWord = (n) => `${n} record${n === 1 ? '' : 's'}`;
// ", 2 points, 4 samples, 1 trap, 1 emptying" – only what the visit has
const extraWords = (c) => [[c.points, 'point'], [c.samples, 'sample'], [c.traps, 'trap'], [c.emptyings, 'emptying']]
  .filter(([n]) => n).map(([n, w]) => `, ${n} ${w}${n === 1 ? '' : 's'}`).join('');

export async function renderVisits(el) {
  const visits = await db.visits.orderBy('created_at').reverse().toArray();
  const open = await store.openVisit();
  const rows = [];
  for (const v of visits) {
    const c = await store.visitCounts(v.visit_uuid);
    const done = await store.visitExported(v);
    rows.push(`<button class="item" data-visit="${esc(v.visit_uuid)}">
      <b>${esc(v.visit_ref)}</b> ${fmtDate(v.date)} · ${esc(v.site_name || v.job_name || 'no site')}
      <small>${recordWord(c.records)}, ${photoWord(c.photos)}${extraWords(c)} · <span class="${done ? 'ok' : 'warn'}">${done ? 'exported' : 'not exported'}</span>
      ${v.visit_uuid === open?.visit_uuid ? ' · <b>open</b>' : ''}</small></button>`);
  }
  el.innerHTML = `
    <h2>Visits</h2>
    <p><button class="primary" id="new-visit">New visit</button>
       ${open ? `<button id="carry-on">Carry on (${esc(open.visit_ref)})</button>` : ''}</p>
    ${rows.join('') || '<p class="note">No visits yet. Tap New visit to start recording.</p>'}`;
  el.querySelector('#new-visit').onclick = () => nav.go('visitform');
  el.querySelector('#carry-on')?.addEventListener('click', () => nav.go('visit', { uuid: open.visit_uuid }));
  el.querySelectorAll('[data-visit]').forEach((b) => { b.onclick = () => nav.go('visit', { uuid: b.dataset.visit }); });
}

export async function renderVisit(el, { uuid }) {
  const v = await db.visits.get(uuid);
  if (!v) return nav.go('visits');
  const recs = (await db.records.where('visit_uuid').equals(uuid).toArray()).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.record_ref.localeCompare(a.record_ref));
  const counts = await store.visitCounts(uuid);
  const open = (await getKV('open_visit')) === uuid;
  const lines = await Promise.all(recs.map(async (r) => {
    const n = await db.photos.where('owner_uuid').equals(r.record_uuid).count();
    return `<button class="item" data-rec="${esc(r.record_uuid)}"><b>${esc(r.record_ref)}</b>
      ${r.unidentified ? '<i>unidentified</i>' : `<i>${esc(r.species_name)}</i>`}
      <small>${r.quantity ? `No. ${esc(r.quantity)}` : 'present'}${r.sex ? ` · ${esc(r.sex)}` : ''}${r.stage ? ` · ${esc(r.stage)}` : ''}
      · ${esc(r.grid_ref)}${n ? ` · ${photoWord(n)}` : ''}</small></button>`;
  }));
  el.innerHTML = `
    <p><button id="back">‹ Visits</button></p>
    <h2>${esc(v.visit_ref)} · ${esc(v.site_name || v.job_name || 'no site')}</h2>
    <div class="card">
      ${fmtDate(v.date)} · ${esc(v.mode)}${v.job_name ? ` · ${esc(v.job_name)}` : ''}${v.client ? ` · ${esc(v.client)}` : ''}<br>
      Start ${esc(v.start_time || '–')} · End ${esc(v.end_time || (open ? 'still open' : '–'))}<br>
      Recorder: ${esc(v.recorder || '–')}${v.site_gridref ? ` · Site ${esc(v.site_gridref)}` : ''}
      ${v.embargo_until ? `<br>Embargo until ${fmtDate(v.embargo_until)}` : ''}
      ${v.notes ? `<br><span class="note">${esc(v.notes)}</span>` : ''}
      <p><button id="edit-visit">Edit</button></p>
    </div>
    <p><button class="primary" id="add-rec">Add record</button>
       ${v.end_time ? '' : '<button id="end-visit">End visit</button>'}
       <button id="export-visit">Export</button>
       <button class="danger" id="del-visit">Delete visit</button></p>
    <h3>${recordWord(counts.records)}, ${photoWord(counts.photos)}</h3>
    ${lines.join('') || '<p class="note">No records yet.</p>'}
    <div id="sampling"></div>`;
  el.querySelector('#back').onclick = () => nav.go('visits');
  el.querySelector('#edit-visit').onclick = () => nav.go('visitform', { uuid });
  el.querySelector('#add-rec').onclick = async () => { await store.setOpenVisit(uuid); nav.go('record', { visit_uuid: uuid }); };
  el.querySelector('#end-visit')?.addEventListener('click', async () => { await store.endVisit(uuid); renderVisit(el, { uuid }); });
  el.querySelector('#export-visit').onclick = () => nav.go('export', { visit: uuid });
  el.querySelector('#del-visit').onclick = async () => {
    const note = v.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
    if (!confirm(`Delete visit ${v.visit_ref} with ${recordWord(counts.records)}${extraWords(counts)} and ${photoWord(counts.photos)}?${note}`)) return;
    await store.deleteVisit(uuid);
    nav.go('visits');
  };
  el.querySelectorAll('[data-rec]').forEach((b) => { b.onclick = () => nav.go('record', { record_uuid: b.dataset.rec }); });
  await renderSampling(el.querySelector('#sampling'), v);
}
