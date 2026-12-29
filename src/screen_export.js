// Export: what is waiting to go, the no-grid-ref warning, share / download, re-export a whole visit.
import { db, getKV } from './db.js';
import * as nav from './nav.js';
import * as exporter from './exporter.js';
import * as locate from './locate.js';
import * as E from './entries.js';
import * as store from './store.js';
import { header } from './ui.js';
import { esc, fmtDate, fmtWhen, plural } from './util.js';

export async function runExport(route, scope, log) {
  const b = await exporter.buildFiles(scope);
  const ok = await (route === 'B' ? exporter.routeB(b, log) : exporter.routeC(b, log));
  if (!ok) return;
  await nav.go('cleared', { done: { name: b.name, files: Object.keys(b.files).length, at: b.builtAt, route } });
}

export async function renderExport(el) {
  await store.dropEmptyVisits();
  await locate.settlePending(true);
  const sel = await exporter.select();
  const visits = await db.visits.orderBy('created_at').reverse().toArray();
  const last = await getKV('last_exported');
  const noRef = sel.recs.filter((r) => !r.grid_ref);
  const count = (f) => sel.ents.filter((e) => e.form_id === f).length;
  const rows = [['w-visits', 'Visits', sel.visits.length], ['w-records', 'Records', sel.recs.length],
    ['w-points', 'Sample points · samples', `${count(E.POINT)} · ${sel.rows.length}`], ['w-traps', 'Traps set · emptyings', `${count(E.TRAP)} · ${count(E.EMPTYING)}`],
    ['w-photos', 'Photos', sel.photos.length], ['w-deletions', 'Deletions', sel.deletions.length]];
  const none = exporter.isEmpty(sel) ? 'disabled' : '';

  el.innerHTML = `
    ${header({ title: 'Export' })}
    <div class="body">
      <div class="caps">Waiting to go</div>
      <div class="list" id="waiting">${rows.map(([id, name, n]) => `<div class="kv"><span>${name}</span><b id="${id}">${n}</b></div>`).join('')}</div>
      ${noRef.length ? `<div class="card warnbox" id="no-ref"><b>${plural(noRef.length, 'record')} ${noRef.length === 1 ? 'has' : 'have'} no grid ref.</b>
        They export, but Data Entry holds them back until a grid ref is added. <button type="button" class="linkbtn" id="show-noref">Show them</button></div>` : ''}
      <button type="button" class="primary wide" id="rb" ${none}>Share to OneDrive</button>
      <div class="hint">Pick OneDrive → Excursio → Exports. Files arrive as Excursio_W_yyyymmdd-hhmmss__records.csv etc.</div>
      <button type="button" class="wide" id="rc" ${none}>Download as one zip (fall-back)</button>
      <div class="log" id="ex-log" hidden></div>
      <div class="caps">Re-export a whole visit</div>
      ${visits.length ? `<div class="list">${visits.map((v) => `<div class="kv" data-re="${esc(v.visit_ref)}"><span>${fmtDate(v.date)} · ${esc(v.site_name || 'No site name yet')}</span>
        <span class="btnrow"><button type="button" class="small" data-share="${esc(v.visit_uuid)}">Share</button><button type="button" class="small" data-down="${esc(v.visit_uuid)}">Download</button></span></div>`).join('')}</div>`
        : '<div class="card note">No visits to re-export yet.</div>'}
      <div class="hint">${last ? `Last exported: ${fmtWhen(Date.parse(last))}.` : 'Nothing exported yet.'}</div>
      ${last ? '<button type="button" id="to-clear">Clear exported visits</button>' : ''}
    </div>`;
  const $ = (s) => el.querySelector(s);
  const log = (t) => { $('#ex-log').hidden = false; $('#ex-log').textContent = t; };
  $('#rb').onclick = () => runExport('B', null, log);
  $('#rc').onclick = () => runExport('C', null, log);
  el.querySelectorAll('[data-share]').forEach((b) => { b.onclick = () => runExport('B', { visit: b.dataset.share }, log); });
  el.querySelectorAll('[data-down]').forEach((b) => { b.onclick = () => runExport('C', { visit: b.dataset.down }, log); });
  $('#show-noref')?.addEventListener('click', () => nav.go('visit', { uuid: noRef[0].visit_uuid }));
  $('#to-clear')?.addEventListener('click', () => nav.go('cleared'));
  await nav.state.banner?.();
}
