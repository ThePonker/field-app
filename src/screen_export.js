// Export screen: what is waiting, share / download, re-export one visit, and the
// "have the files arrived?" question that leads to clearing exported visits from the phone.
import { db, getKV, setKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as exporter from './exporter.js';
import { esc, fmtDate, fmtWhen } from './util.js';

// "point/trap entries" and samples, only when there are some
const extras = (ents, rows) => `${ents ? `, ${ents} point/trap entr(ies)` : ''}${rows ? `, ${rows} sample(s)` : ''}`;

export async function renderExport(el, params = {}) {
  const sel = await exporter.select();
  const visits = await db.visits.orderBy('created_at').reverse().toArray();
  const last = await getKV('last_exported');
  const offer = await getKV('clear_offer');
  const pick = params.visit || (await getKV('open_visit')) || visits[0]?.visit_uuid;
  const waiting = `${sel.visits.length} visit(s), ${sel.recs.length} record(s), ${sel.photos.length} photo(s), ${sel.deletions.length} deletion(s)${extras(sel.ents.length, sel.rows.length)}`;
  el.innerHTML = `
    <h2>Export</h2>
    <p>New or changed since the last export: <b id="waiting">${waiting}</b>.<br>
       Last exported: ${last ? fmtWhen(Date.parse(last)) : 'never'}.</p>
    <p><button class="primary" id="rb" ${exporter.isEmpty(sel) ? 'disabled' : ''}>Share to OneDrive</button><br>
       <span class="note">Pick OneDrive in the share sheet, then the Field visits folder.</span></p>
    <p><button id="rc" ${exporter.isEmpty(sel) ? 'disabled' : ''}>Download zip instead</button><br>
       <span class="note">Saves to Downloads; then upload it from the OneDrive app.</span></p>
    <h3>Re-export a visit</h3>
    <select id="re-visit">${visits.map((v) => `<option value="${esc(v.visit_uuid)}" ${v.visit_uuid === pick ? 'selected' : ''}>${esc(v.visit_ref)} · ${fmtDate(v.date)} · ${esc(v.site_name)}</option>`).join('')}</select>
    <p><button id="re-b" ${visits.length ? '' : 'disabled'}>Re-export this visit: share</button>
       <button id="re-c" ${visits.length ? '' : 'disabled'}>Re-export this visit: download</button></p>
    <div class="log" id="ex-log"></div>
    <div id="clear-box"></div>`;
  const log = (t) => { el.querySelector('#ex-log').textContent = t; };
  const run = async (route, scope) => {
    const b = await exporter.buildFiles(scope);
    const ok = await (route === 'B' ? exporter.routeB(b, log) : exporter.routeC(b, log));
    if (ok) await renderExport(el, { visit: scope?.visit || pick, done: b });
  };
  el.querySelector('#rb').onclick = () => run('B', null);
  el.querySelector('#rc').onclick = () => run('C', null);
  const reScope = () => ({ visit: el.querySelector('#re-visit').value });
  el.querySelector('#re-b').onclick = () => run('B', reScope());
  el.querySelector('#re-c').onclick = () => run('C', reScope());
  if (params.done) log(`Exported ${params.done.name}: ${params.done.counts.visits} visit(s), ${params.done.counts.records} record(s), ${params.done.counts.photos} photo(s), ${params.done.counts.deletions} deletion(s)${extras(params.done.counts.form_entries, params.done.counts.repeat_rows)}.`);
  if (offer) await renderOffer(el.querySelector('#clear-box'), el);
  await nav.state.banner?.();
}

// "Have the files arrived in OneDrive?" -> clear the exported visits from the phone
async function renderOffer(box, el) {
  box.innerHTML = `<h3>Tidy the phone</h3>
    <p><b>Have the files arrived in OneDrive?</b></p>
    <p><button id="arrived">Yes, they have arrived</button><button id="not-yet">Not yet</button></p><div id="clear-list"></div>`;
  box.querySelector('#not-yet').onclick = () => { box.innerHTML = '<p class="note">Fine. The question stays here on the Export screen.</p>'; };
  box.querySelector('#arrived').onclick = async () => {
    const { offer: cand, kept } = await store.clearableVisits();
    const list = box.querySelector('#clear-list');
    const keptHtml = kept.length ? `<p>Kept on the phone:</p><ul id="kept-list">${kept.map((c) => `<li>${esc(c.visit.visit_ref)} · ${fmtDate(c.visit.date)} · ${esc(c.visit.site_name)}: <b>keeps traps still out</b></li>`).join('')}</ul>` : '';
    if (!cand.length) { list.innerHTML = `<p class="note">Nothing to clear: every visit is open, still has traps out, or changed since it was exported.</p>${keptHtml}`; return; }
    const what = (c) => `${c.records} record(s), ${c.photos} photo(s)${extras(c.entries, c.samples)}`;
    list.innerHTML = `<p>These visits are fully exported and unchanged since. Clearing removes them from this phone only; they stay in Observatum.</p>
      <ul>${cand.map((c) => `<li>${esc(c.visit.visit_ref)} · ${fmtDate(c.visit.date)} · ${esc(c.visit.site_name)}: ${what(c)}</li>`).join('')}</ul>${keptHtml}
      <p><button class="danger" id="clear-go">Clear exported visits from this phone</button></p>`;
    list.querySelector('#clear-go').onclick = async () => {
      const recs = cand.reduce((a, c) => a + c.records, 0), ph = cand.reduce((a, c) => a + c.photos, 0);
      if (!confirm(`Remove ${cand.length} visit(s), ${recs} record(s) and ${ph} photo(s) from this phone? This is not a deletion: they stay in OneDrive and Observatum.`)) return;
      await store.clearExported(cand.map((c) => c.visit.visit_uuid));
      await setKV('clear_offer', false);
      await renderExport(el, {});
      el.querySelector('#ex-log').textContent = `Cleared ${cand.length} visit(s) from this phone.`;
    };
  };
}
