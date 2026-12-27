// Empty a trap (and edit an emptying). The pot label is shown large on the form.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import * as S from './sampling.js';
import * as locate from './locate.js';
import { distM } from './bestfix.js';
import { openCamera } from './camera.js';
import { thumbsHtml, wireThumbs } from './photoblock.js';
import { header } from './ui.js';
import { esc, fmtDate, spacedRef, plural } from './util.js';

// params: { trap_uuid, visit_uuid } for a new emptying; { entry_uuid } for one already saved
export async function renderEmptying(el, params = {}) {
  let em = params.entry_uuid ? await db.entries.get(params.entry_uuid) : null;
  const trap = await db.entries.get(em ? em.trap_uuid : params.trap_uuid);
  const visit = await db.visits.get(em ? em.visit_uuid : params.visit_uuid);
  if (!visit) return nav.go('visits');
  const photos = em ? await store.recordPhotos(em.entry_uuid) : [];
  const src = em || trap;
  const sub = src.sub_location || '';
  const date = em?.date || visit.date;
  const start = em ? em.period_start : trap.last_emptied || trap.set_date;
  const have = new Set((em?.condition || 'OK').split('; '));
  let taken = em?.taken_up === 'yes';
  const cups = S.hasCups(src.trap_type);
  const earlier = (await E.emptyingsOf(trap?.entry_uuid || em.trap_uuid)).filter((m) => m.entry_uuid !== em?.entry_uuid);

  el.innerHTML = `
    ${header({ title: `Empty ${S.tagText(sub, src.trap_label)}`, back: 'Visit', tone: 'brown', right: trap ? '<button type="button" class="headlink" id="edit-trap">Edit trap</button>' : '' })}
    <div class="body">
      <div class="note">${esc(src.trap_type)}${sub ? ` · ${esc(sub)}` : ''} · ${esc(spacedRef(src.grid_ref))} · set ${fmtDate(src.set_date)}<span id="dist"></span></div>
      <div class="card label-card"><div class="note">Write this on the pot (every pot, if you use more than one)</div>
        <div class="biglabel" id="biglabel">${esc(em?.label || S.emptyLabel(sub, src.trap_label, date))}</div>
        <div class="note">Trapping period ${fmtDate(start)} – ${fmtDate(date)}</div></div>
      <div class="caps">Condition (tick any)</div>
      <div class="wrap">${S.CONDITIONS.map((c, i) => `<button type="button" class="chip trap big ${have.has(c) ? 'on' : ''}" id="cond-${i}" aria-pressed="${have.has(c)}">${esc(c)}</button>`).join('')}</div>
      ${cups ? `<label for="cr">Cups recovered${trap?.cups ? ` (of ${trap.cups})` : ''}</label><input type="number" id="cr" min="0" step="1" inputmode="numeric" placeholder="${esc(trap?.cups ?? '')}" value="${esc(em?.cups_recovered ?? '')}">` : ''}
      <button type="button" class="wide ${taken ? 'danger' : 'cancel'}" id="taken" aria-pressed="${taken}"></button>
      <label for="notes">Notes</label><textarea id="notes" rows="2">${esc(em?.notes || '')}</textarea>
      <button type="button" class="trap" id="take-photo">Take photo</button>
      ${thumbsHtml(photos)}
      <div class="caps">Earlier emptyings</div>
      <div class="card">${earlier.map((m) => `<div>${esc(m.label)} · ${esc(m.condition)}${m.taken_up === 'yes' ? ' · taken up' : ''}</div>`).join('') || 'None yet: this is the first since it was set.'}</div>
      <p class="bad" id="msg"></p>
      <div class="log" id="item-log" ${params.note ? '' : 'hidden'}>${esc(params.note || '')}</div>
      <button type="button" class="primary wide trapfill" id="save">Save emptying</button>
      ${em ? '<button type="button" class="danger" id="del-empty">Delete emptying</button><div id="del-box" class="card warnbox" hidden></div>' : ''}
    </div>`;
  const $ = (s) => el.querySelector(s);
  const toVisit = () => nav.go('visit', { uuid: visit.visit_uuid });
  $('#back').onclick = toVisit;
  $('#edit-trap')?.addEventListener('click', () => nav.go('trapform', { trap_uuid: trap.entry_uuid }));
  wireThumbs(el, photos, () => nav.go('empty', { entry_uuid: em.entry_uuid }));
  S.CONDITIONS.forEach((_, i) => {
    $(`#cond-${i}`).onclick = (ev) => ev.target.setAttribute('aria-pressed', ev.target.classList.toggle('on'));
  });
  const paintTaken = () => {
    $('#taken').textContent = taken ? 'Taken up: yes (leaves the trap list)' : 'Taken up? No, still out';
    $('#taken').className = `wide ${taken ? 'danger' : 'cancel'}`;
    $('#taken').setAttribute('aria-pressed', taken);
  };
  $('#taken').onclick = () => { taken = !taken; paintTaken(); };
  paintTaken();
  if (src.lat !== '' && src.lat != null) {
    locate.watch((fix) => { if (fix && $('#dist')) $('#dist').textContent = ` · ${Math.round(distM(fix, src))} m away`; });
  }

  async function persist() {
    const fail = (t) => { $('#msg').textContent = t; return null; };
    const cond = S.CONDITIONS.filter((_, i) => $(`#cond-${i}`).classList.contains('on'));
    if (!cond.length) return fail('Tick at least one condition.');
    const cr = cups ? $('#cr').value.trim() : '';
    if (cr && !/^\d+$/.test(cr)) return fail('Cups recovered must be a whole number.');
    const isNew = !em;
    const e = em || (await E.newEmptying(trap, visit));
    if (isNew) e.label = S.emptyLabel(e.sub_location, e.trap_label, e.date);
    Object.assign(e, { condition: cond.join('; '), cups_recovered: cr === '' ? '' : +cr, taken_up: taken ? 'yes' : '', notes: $('#notes').value.trim() });
    await E.saveEmptying(e, isNew);
    em = e;
    return e;
  }
  let saving = false;
  $('#save').onclick = async () => {
    if (saving) return;
    saving = true;
    if (await persist()) toVisit(); else saving = false;
  };
  $('#take-photo').onclick = async () => {
    const e = await persist();
    if (e) await openCamera(e.entry_uuid, { screen: 'empty', params: { entry_uuid: e.entry_uuid } });
  };
  $('#del-empty')?.addEventListener('click', () => {
    const box = $('#del-box');
    box.hidden = false;
    box.innerHTML = `<div><b>Delete the emptying ${esc(em.label)}?</b>${em.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : ''} ${plural(photos.length, 'photo')} go with it.</div>
      <div class="btnrow"><button type="button" class="danger" id="del-go">Delete</button><button type="button" class="cancel" id="del-no">Cancel</button></div>`;
    box.querySelector('#del-no').onclick = () => { box.hidden = true; };
    box.querySelector('#del-go').onclick = async () => { await E.deleteEntry(em.entry_uuid); toVisit(); };
    box.scrollIntoView({ block: 'nearest' });
  });
}
