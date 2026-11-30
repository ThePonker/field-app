// Traps: set a trap (new / edit) and empty a trap (new / edit). A new emptying shows its pot label large afterwards.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import * as S from './sampling.js';
import { methodList } from './lists.js';
import { placeHtml, initPlace } from './placepicker.js';
import { photosHtml, wirePhotos } from './photoblock.js';
import { renderLabelView } from './labelview.js';
import { esc, fmtDate, options } from './util.js';

const word = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// params: { trap_uuid } to edit; { visit_uuid } for a new trap
export async function renderTrapForm(el, params = {}) {
  let trap = params.trap_uuid ? await db.entries.get(params.trap_uuid) : null;
  const visit = await db.visits.get(trap ? trap.visit_uuid : params.visit_uuid);
  if (!visit) return nav.go('visits');
  const types = (await methodList()).filter(S.isTrapMethod);
  const photos = trap ? await store.recordPhotos(trap.entry_uuid) : [];
  el.innerHTML = `
    <p><button id="back">‹ ${esc(visit.visit_ref)}</button></p>
    <h2>${trap ? `Edit ${esc(trap.trap_label)}` : 'Set trap'} <span class="note">${esc(visit.site_name)}</span></h2>
    <label for="type">Trap type</label>
    <select id="type" ${trap ? 'disabled' : ''}>${options(types, trap?.trap_type || types[0])}</select>
    <div class="biglabel small" id="trap-label">${esc(trap?.trap_label || '')}</div>
    <p class="note">Set ${fmtDate(trap?.set_date || visit.date)}</p>
    <h3>Where</h3>
    ${placeHtml()}
    <label for="subloc">Sub-location</label>
    <input type="text" id="subloc" autocomplete="off" value="${esc(trap?.sub_location || '')}">
    ${photosHtml(photos)}
    <label for="notes">Notes</label>
    <textarea id="notes" rows="3">${esc(trap?.notes || '')}</textarea>
    <p class="bad" id="msg">${types.length ? '' : 'No trap methods in the phone pack: open the pack first (More → Packs).'}</p>
    <p><button class="primary" id="save" ${types.length ? '' : 'disabled'}>Save</button></p>
    ${trap ? '<p><button class="danger" id="del-trap">Delete trap</button></p>' : ''}
    <div class="log" id="item-log">${esc(params.note || '')}</div>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go('visit', { uuid: visit.visit_uuid });
  const showLabel = async () => {
    if (trap || !types.length) return;
    const t = $('#type').value;
    $('#trap-label').textContent = S.trapLabel(t, await E.nextTrapNumber(visit, t));
  };
  $('#type').onchange = showLabel;
  showLabel();
  const place = await initPlace(el, { visit, fixed: trap ? E.placeOf(trap) : null, useLock: !trap });
  place.refresh();
  place.start();

  async function persist() {
    const res = place.resolve();
    if (res.error) { $('#msg').textContent = res.error; return null; }
    let t = trap;
    if (!t) {
      const type = $('#type').value, n = await E.nextTrapNumber(visit, type);
      t = { ...(await E.entryBase(visit, E.TRAP)), trap_type: type, trap_short: S.shortName(type), trap_number: n, trap_label: S.trapLabel(type, n),
        set_date: visit.date, last_emptied: '', closed: false };
    }
    E.applyLoc(t, res.loc);
    Object.assign(t, { sub_location: $('#subloc').value.trim(), notes: $('#notes').value.trim() });
    await E.saveEntry(t);
    trap = t;
    return t;
  }
  $('#save').onclick = async () => { if (await persist()) nav.go('visit', { uuid: visit.visit_uuid }); };
  wirePhotos(el, { photos, persist: async () => (await persist())?.entry_uuid, back: (id) => ({ screen: 'trapform', params: { trap_uuid: id } }) });
  $('#del-trap')?.addEventListener('click', async () => {
    const { emptyings } = await E.trapCounts(trap.entry_uuid);
    const note = trap.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
    if (!confirm(`Delete ${trap.trap_label} with ${word(emptyings, 'emptying')}?${note}`)) return;
    await E.deleteEntry(trap.entry_uuid);
    nav.go('visit', { uuid: visit.visit_uuid });
  });
}

// params: { trap_uuid, visit_uuid } for a new emptying; { entry_uuid } to edit one; fresh as for samples
export async function renderEmptying(el, params = {}) {
  let em = params.entry_uuid ? await db.entries.get(params.entry_uuid) : null;
  const trap = await db.entries.get(em ? em.trap_uuid : params.trap_uuid);
  const visit = await db.visits.get(em ? em.visit_uuid : params.visit_uuid);
  if (!visit) return nav.go('visits');
  const photos = em ? await store.recordPhotos(em.entry_uuid) : [];
  const fresh = !!params.fresh;
  const label = em?.trap_label || trap?.trap_label || '';
  const start = em ? em.period_start : trap?.last_emptied || trap?.set_date || '';
  const have = new Set((em?.condition || 'OK').split('; '));
  el.innerHTML = `
    <p><button id="back">‹ ${esc(visit.visit_ref)}</button></p>
    <h2>${em ? 'Edit emptying' : 'Empty trap'} <span class="note">${esc(visit.site_name)}</span></h2>
    <div class="biglabel small">${esc(label)}</div>
    <p class="note">${esc(em?.grid_ref || trap?.grid_ref || '')} · set ${fmtDate(em?.set_date || trap?.set_date)} · this period ${fmtDate(start)} to ${fmtDate(em?.date || visit.date)}</p>
    <h3>Condition</h3>
    ${S.CONDITIONS.map((c, i) => `<label class="check"><input type="checkbox" class="cond" id="cond-${i}" value="${esc(c)}" ${have.has(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')}
    <label class="check"><input type="checkbox" id="taken" ${em?.taken_up === 'yes' ? 'checked' : ''}> Taken up</label>
    ${photosHtml(photos)}
    <label for="notes">Notes</label>
    <textarea id="notes" rows="3">${esc(em?.notes || '')}</textarea>
    <p class="bad" id="msg"></p>
    <p><button class="primary" id="save">Save</button></p>
    ${em ? '<p><button class="danger" id="del-empty">Delete emptying</button></p>' : ''}
    <div class="log" id="item-log">${esc(params.note || '')}</div>`;
  const $ = (s) => el.querySelector(s);
  const toVisit = () => nav.go('visit', { uuid: visit.visit_uuid });
  $('#back').onclick = toVisit;

  async function persist() {
    const cond = S.CONDITIONS.filter((_, i) => $(`#cond-${i}`).checked);
    if (!cond.length) { $('#msg').textContent = 'Tick at least one condition.'; return null; }
    const isNew = !em;
    const e = em || (await E.newEmptying(trap, visit));
    if (isNew) e.label = S.emptyLabel(trap.trap_label, visit.date);
    Object.assign(e, { condition: cond.join('; '), taken_up: $('#taken').checked ? 'yes' : '', notes: $('#notes').value.trim() });
    await E.saveEmptying(e, isNew);
    em = e;
    return e;
  }
  $('#save').onclick = async () => {
    const wasNew = !em;
    const e = await persist();
    if (!e) return;
    if (wasNew || fresh) {
      await renderLabelView(el, { heading: 'Emptying saved', label: e.label, site: visit.site_name,
        actions: [{ id: 'to-visit', text: `Back to ${visit.visit_ref}`, primary: true, run: toVisit }] });
    } else toVisit();
  };
  wirePhotos(el, { photos, persist: async () => (await persist())?.entry_uuid, back: (id) => ({ screen: 'empty', params: { entry_uuid: id, fresh: fresh || !params.entry_uuid } }) });
  $('#del-empty')?.addEventListener('click', async () => {
    const note = em.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
    if (!confirm(`Delete the emptying ${em.label}?${note}`)) return;
    await E.deleteEntry(em.entry_uuid);
    toVisit();
  });
}
