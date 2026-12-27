// After an export: "have the files arrived?", then clear exported visits from the phone (tidying, not
// deleting). Visits with traps still out are kept.
import * as nav from './nav.js';
import * as store from './store.js';
import { header } from './ui.js';
import { esc, fmtDate, fmtWhen, plural } from './util.js';

const what = (c) => [plural(c.records, 'record'), plural(c.samples, 'sample'), plural(c.emptyings, 'emptying'), plural(c.photos, 'photo')].join(', ');
const name = (c) => `${fmtDate(c.visit.date)} · ${esc(c.visit.site_name || 'No site name yet')}`;

export async function renderCleared(el, { done, msg } = {}) {
  const { offer, kept } = await store.clearableVisits();
  el.innerHTML = `
    ${header({ title: 'Exported', back: 'Export' })}
    <div class="body">
      ${done ? `<div class="card" id="done-note">${done.route === 'B' ? 'Shared' : 'Downloaded'} ${done.route === 'B' ? plural(done.files, 'file') : esc(done.name)} at ${fmtWhen(done.at)}.
        ${done.route === 'B' ? 'Check they are in OneDrive → Excursio → Exports.' : 'Upload it from Downloads in the OneDrive app, into OneDrive → Excursio → Exports.'}</div>` : ''}
      <div class="card"><b>Have the files arrived in OneDrive?</b>
        <div class="btnrow"><button type="button" id="arrived">Yes</button><button type="button" class="cancel" id="not-yet">Not yet</button></div></div>
      <div class="caps">Clear from this phone (they stay in Observatum)</div>
      <div id="clear-list">${offer.length ? `<div class="list">${offer.map((c) => `<label class="check kv"><input type="checkbox" data-id="${esc(c.visit.visit_uuid)}" checked> <span>${name(c)}<small>${what(c)}</small></span></label>`).join('')}</div>`
        : '<div class="card note">No exported visits to clear.</div>'}</div>
      <div class="caps">Kept on the phone</div>
      <div class="card" id="kept-list">${kept.map((c) => `<div>${name(c)}: <b>keeps traps still out</b></div>`).join('') || 'Nothing kept back.'}</div>
      <button type="button" class="primary wide" id="clear-go" disabled>Clear selected visits</button>
      <div class="hint">This is tidying, not deleting: nothing goes in the next export as a deletion.</div>
      <div class="log" id="clear-log" ${msg ? '' : 'hidden'}>${esc(msg || '')}</div>
    </div>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go('export');
  let arrived = false;
  const picked = () => [...el.querySelectorAll('[data-id]:checked')].map((x) => x.dataset.id);
  const paint = () => {
    $('#clear-go').disabled = !arrived || !picked().length;
    $('#arrived').classList.toggle('primary', arrived);
  };
  $('#arrived').onclick = () => { arrived = true; paint(); };
  $('#not-yet').onclick = () => nav.go('export');
  el.querySelectorAll('[data-id]').forEach((x) => { x.onchange = paint; });
  $('#clear-go').onclick = async () => {
    const ids = picked();
    if (!window.confirm(`Remove ${plural(ids.length, 'visit')} from this phone? This is not a deletion: they stay in OneDrive and Observatum.`)) return;
    await store.clearExported(ids);
    await renderCleared(el, { msg: `Cleared ${plural(ids.length, 'visit')} from this phone.` });
    nav.state.banner?.();
  };
}
