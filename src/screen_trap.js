// Set trap (and edit one). Automatic names only; numbered per job + sub-location + type.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import * as P from './pack.js';
import * as S from './sampling.js';
import { nextTrapNumber } from './trips.js';
import { openCamera } from './camera.js';
import { whereHtml, initWhere } from './placepicker.js';
import { thumbsHtml, wireThumbs } from './photoblock.js';
import { header, datalist } from './ui.js';
import { esc, fmtDate, plural, spacedRef, lc } from './util.js';

// params: { visit_uuid, type?, sub? } for a new trap; { trap_uuid, fresh? } for one already saved
export async function renderTrapForm(el, params = {}) {
  let trap = params.trap_uuid ? await db.entries.get(params.trap_uuid) : null;
  const visit = await db.visits.get(trap ? trap.visit_uuid : params.visit_uuid);
  if (!visit) return nav.go('visits');
  const L = await P.lists();
  const types = P.trapButtons(L);
  const subs = await P.subLocations(visit);
  const photos = trap ? await store.recordPhotos(trap.entry_uuid) : [];
  const onJob = (await E.trapsOut(visit)).length;
  const st = { type: trap?.trap_type || params.type || null, sub: trap?.sub_location ?? params.sub ?? '' };

  el.innerHTML = `
    ${header({ title: trap && !params.fresh ? `Edit ${S.tagText(trap.sub_location, trap.trap_label)}` : 'Set trap', back: 'Visit', tone: 'brown',
      right: `<button type="button" class="headlink" id="on-job">On this job (${onJob}) ›</button>` })}
    <div class="body">
      <div id="done-view" class="card label-card" hidden></div>
      <div id="form-view">
        ${whereHtml()}
        <label for="subloc">Sub-location</label><input type="text" id="subloc" list="subs" autocomplete="off" placeholder="Pick or type new" value="${esc(st.sub)}">
        ${datalist('subs', subs)}
        <div class="hint">Pick one of this job's sub-locations, or type a new one (a new name asks you to confirm it).</div>
        <button type="button" class="trap" id="trap-photo">Trap photo</button>
        ${thumbsHtml(photos)}
        <div class="caps">Trap type</div>
        <div class="methods" id="types"></div>
        ${types.length ? '' : '<p class="bad">No trap methods: open the phone pack first (More → Packs).</p>'}
        <div id="will-be" class="card" hidden><div class="note">This trap will be</div><div class="ref" id="trap-tag"></div><div class="note" id="trap-count"></div></div>
        <div id="cups-box" hidden><label for="cups" id="cups-label">Cups at this station</label><input type="number" id="cups" min="1" step="1" inputmode="numeric" placeholder="type" value="${esc(trap?.cups ?? '')}"></div>
        <label for="set-date">Set date</label><input type="date" id="set-date" value="${esc(trap?.set_date || visit.date)}">
        <label for="notes">Notes</label><input type="text" id="notes" value="${esc(trap?.notes || '')}">
        <p class="bad" id="msg"></p>
        <div class="log" id="item-log" ${params.note ? '' : 'hidden'}>${esc(params.note || '')}</div>
        <button type="button" class="primary wide trapfill" id="set">${trap && !params.fresh ? 'Save' : 'Set trap'}</button>
        ${trap ? '<button type="button" class="danger" id="del-trap">Delete trap</button><div id="del-box" class="card warnbox" hidden></div>' : ''}
      </div>
    </div>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go('visit', { uuid: visit.visit_uuid });
  $('#on-job').onclick = () => nav.go('visit', { uuid: visit.visit_uuid, at: 'traps' });
  const where = initWhere(el, { loc: trap ? E.placeOf(trap) : null });
  wireThumbs(el, photos, () => nav.go('trapform', { trap_uuid: trap.entry_uuid, fresh: params.fresh }));

  // the number this trap has, or would get, in the chosen sub-location
  const numberFor = async (type) => {
    if (trap && type === trap.trap_type && lc(st.sub) === lc(trap.sub_location)) return trap.trap_number;
    if (trap && type === trap.trap_type) {
      const taken = (await E.trapsOut(visit)).some((t) => t.entry_uuid !== trap.entry_uuid && t.trap_type === type && lc(t.sub_location) === lc(st.sub) && t.trap_number === trap.trap_number);
      if (!taken) return trap.trap_number;
    }
    return nextTrapNumber(visit, type, st.sub);
  };
  async function paint() {
    const next = new Map();
    for (const m of types) next.set(m, await numberFor(m));
    if (!$('#types')) return;
    $('#types').innerHTML = types.map((m) => `<button type="button" class="method trap ${st.type === m ? 'on' : ''}" data-type="${esc(m)}" ${trap && trap.trap_type !== m ? 'disabled' : ''}>
      <b>${esc(S.shortName(m))}</b><small>next ${esc(S.trapLabel(m, next.get(m)))}</small></button>`).join('');
    el.querySelectorAll('[data-type]').forEach((b) => { b.onclick = () => { st.type = b.dataset.type; $('#msg').textContent = ''; paint(); }; });
    $('#will-be').hidden = !st.type;
    $('#cups-box').hidden = !st.type || !S.hasCups(st.type);
    if (!st.type) return;
    const n = next.get(st.type) ?? (await numberFor(st.type));
    $('#trap-tag').textContent = S.tagText(st.sub, S.trapLabel(st.type, n));
    $('#trap-count').textContent = `${n - 1} ${lc(S.shortName(st.type))} ${st.sub ? `in ${st.sub}` : 'on this job (no sub-location)'} before this one`;
    if (S.hasCups(st.type)) $('#cups-label').textContent = `${S.cupsWord(st.type)} at this station`;
  }
  $('#subloc').onchange = async () => {
    const s = await P.confirmSub(visit, $('#subloc').value);
    if (s !== null) st.sub = s;
    $('#subloc').value = st.sub;
    await paint();
  };

  async function persist() {
    const fail = (t) => { $('#msg').textContent = t; return null; };
    if (!st.type) return fail('Pick a trap type first.');
    const loc = where.current();
    if (!loc) return fail('No position yet: lock the GPS, use the map or type a ref.');
    const cups = S.hasCups(st.type) ? $('#cups').value.trim() : '';
    if (cups && !(/^\d+$/.test(cups) && +cups >= 1)) return fail('Cups must be 1 or more.');
    const n = await numberFor(st.type);
    const t = trap ? { ...trap } : { ...(await E.entryBase(visit, E.TRAP)), trap_type: st.type, trap_short: S.shortName(st.type), trap_name: '', last_emptied: '', closed: false };
    E.applyLoc(t, loc);
    Object.assign(t, { trap_number: n, trap_label: S.trapLabel(st.type, n), cups: cups ? +cups : '', sub_location: st.sub,
      set_date: $('#set-date').value || visit.date, notes: $('#notes').value.trim() });
    await E.saveTrap(visit, t);
    if (trap) await copyToEmptyings(t, trap);
    where.st.loc = loc;
    trap = t;
    return t;
  }

  function done(t) {
    const tag = S.tagText(t.sub_location, t.trap_label);
    const box = $('#done-view');
    nextTrapNumber(visit, t.trap_type, t.sub_location).then((n) => {
      box.innerHTML = `<div>Trap set. Write this on the tag:</div><div class="biglabel" id="biglabel">${esc(tag)}</div>
        <div class="note">${t.cups ? `${t.cups} ${lc(S.cupsWord(t.trap_type))} · ` : ''}set ${fmtDate(t.set_date)}</div>
        <div class="hint">Stored as: Sub-location: ${esc(t.sub_location || '(none)')} · Trap: ${esc(t.trap_label)} · Type: ${esc(t.trap_type)}${t.cups ? ` · ${S.cupsWord(t.trap_type)}: ${t.cups}` : ''} · Grid ref: ${esc(spacedRef(t.grid_ref))}</div>
        <div class="btnrow"><button type="button" class="trap" id="next-trap">Next trap (${esc(S.tagText(t.sub_location, S.trapLabel(t.trap_type, n)))})</button><button type="button" class="primary" id="done">Done</button></div>
        <div class="hint">Next trap keeps the type, goes up by one, and asks for a new position.</div>`;
      box.querySelector('#next-trap').onclick = () => nav.go('trapform', { visit_uuid: visit.visit_uuid, type: t.trap_type, sub: t.sub_location });
      box.querySelector('#done').onclick = () => nav.go('visit', { uuid: visit.visit_uuid });
      box.hidden = false;
      $('#form-view').hidden = true;
      document.querySelector('main').scrollTop = 0;
    });
    nav.state.banner?.();
  }

  let saving = false;
  $('#set').onclick = async () => {
    if (saving) return;
    saving = true;
    const editing = !!trap && !params.fresh;
    const before = trap?.trap_label;
    const t = await persist();
    saving = false;
    if (!t) return;
    if (editing && before === t.trap_label) nav.go('visit', { uuid: visit.visit_uuid });
    else done(t);
  };
  $('#trap-photo').onclick = async () => {
    const isNew = !trap || params.fresh;
    const t = await persist();
    if (t) await openCamera(t.entry_uuid, { screen: 'trapform', params: { trap_uuid: t.entry_uuid, fresh: isNew || undefined } });
  };
  $('#del-trap')?.addEventListener('click', async () => {
    const n = (await E.emptyingsOf(trap.entry_uuid)).length;
    const box = $('#del-box');
    box.hidden = false;
    box.innerHTML = `<div><b>Delete ${esc(trap.trap_label)}</b> with ${plural(n, 'emptying')}?${trap.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : ''}</div>
      <div class="btnrow"><button type="button" class="danger" id="del-go">Delete</button><button type="button" class="cancel" id="del-no">Cancel</button></div>`;
    box.querySelector('#del-no').onclick = () => { box.hidden = true; };
    box.querySelector('#del-go').onclick = async () => { await E.deleteEntry(trap.entry_uuid); nav.go('visit', { uuid: visit.visit_uuid }); };
    box.scrollIntoView({ block: 'nearest' });
  });
  await paint();
}

// A corrected trap carries its place, label and set date to its emptyings (they are copies)
async function copyToEmptyings(t, before) {
  const same = ['grid_ref', 'lat', 'lon', 'trap_label', 'sub_location', 'set_date'].every((k) => t[k] === before[k]);
  if (same) return;
  for (const m of await E.emptyingsOf(t.entry_uuid)) {
    E.applyLoc(m, E.placeOf(t));
    Object.assign(m, { trap_label: t.trap_label, sub_location: t.sub_location, set_date: t.set_date,
      period_start: m.period_start === before.set_date || m.period_start < t.set_date ? t.set_date : m.period_start,
      label: S.emptyLabel(t.sub_location, t.trap_label, m.date) });
    await E.saveEntry(m);
  }
}
