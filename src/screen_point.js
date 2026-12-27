// Sample point: one spot, one pot per method. The point is saved with its first pot (or photo, or notes);
// "Next point" starts a new one.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import * as P from './pack.js';
import * as locate from './locate.js';
import * as S from './sampling.js';
import { nextPointNumber } from './trips.js';
import { openCamera } from './camera.js';
import { whereHtml, initWhere } from './placepicker.js';
import { thumbsHtml, wireThumbs } from './photoblock.js';
import { header, datalist } from './ui.js';
import { esc, plural, spacedRef } from './util.js';

// params: { entry_uuid } an existing point; { visit_uuid } a new one
export async function renderPoint(el, params = {}) {
  let pt = params.entry_uuid ? await db.entries.get(params.entry_uuid) : null;
  const visit = await db.visits.get(pt ? pt.visit_uuid : params.visit_uuid);
  if (!visit) return nav.go('visits');
  const canAdd = store.takesRecords(visit);
  const L = await P.lists();
  const top = P.topMethods(L);
  const others = P.sampleMethods(L).filter((m) => !top.includes(m));
  const used = P.mostUsed(L, 'method', others);
  const subs = await P.subLocations(visit);
  const photos = pt ? await store.recordPhotos(pt.entry_uuid) : [];
  // shown on a point not saved yet (no reference is used up until it is saved)
  const number = pt?.point_number ?? (await nextPointNumber(visit));
  let sub = pt?.sub_location || '';
  const state = { open: null, confirm: null };

  const moreBtn = (m) => `<button type="button" class="chip point" data-add="${esc(m)}">${esc(m)}</button>`;
  el.innerHTML = `
    ${header({ title: 'Sample point', sub: ' ', back: 'Visit', tone: 'blue', right: '<button type="button" class="headlink" id="next-point">Next point ›</button>' })}
    <div class="body">
      <div id="label-view" class="card label-card" hidden></div>
      <div id="point-view">
        ${whereHtml({ extra: '' })}
        <label for="subloc">Sub-location</label><input type="text" id="subloc" list="subs" autocomplete="off" placeholder="Pick or type new" value="${esc(sub)}">
        ${datalist('subs', subs)}
        <div class="hint">Pick one of this job's sub-locations, or type a new one (a new name asks you to confirm it).</div>
        ${photos.length ? thumbsHtml(photos) : '<button type="button" class="point" id="point-photo">Point photo</button>'}
        <div id="asking" class="card warnbox" hidden><div><b>No position yet.</b> Lock the GPS or type a ref first, so the samples get this point's grid ref.</div>
          <div class="btnrow"><button type="button" class="primary" id="add-anyway">Add anyway (site ref)</button><button type="button" class="cancel" id="cancel-ask">Cancel</button></div></div>
        ${canAdd ? `<div class="caps">Add a sample · one pot per method</div>
        <div class="methods" id="methods"></div>
        ${others.length ? `<button type="button" class="linkbtn" id="more-btn">More methods… (full Observatum list)</button>
          <div id="more" hidden>${used.length ? `<div class="caps">Most used</div><div class="wrap">${used.map(moreBtn).join('')}</div><div class="caps">All</div>` : ''}
          <div class="wrap">${others.filter((m) => !used.includes(m)).map(moreBtn).join('')}</div></div>` : ''}
        ${L.method.length ? '' : '<p class="bad">No methods: open the phone pack first (More → Packs).</p>'}` : ''}
        <div class="caps">Pots at this point · <span id="pot-count">0</span> · tap one for label or delete</div>
        <div id="pots"></div>
        <label for="notes">Notes</label><input type="text" id="notes" value="${esc(pt?.notes || '')}">
        <div class="log" id="item-log" ${params.note ? '' : 'hidden'}>${esc(params.note || '')}</div>
        <div class="btnrow"><button type="button" class="primary" id="done">Done</button><button type="button" class="danger" id="del-point">Delete point</button></div>
        <div id="del-box" class="card warnbox" hidden></div>
      </div>
    </div>`;
  const $ = (s) => el.querySelector(s);
  const where = initWhere(el, { loc: pt ? E.placeOf(pt) : null, onSet: async () => { if (pt) await persist(); } });
  const best = () => where.st.loc || locate.locOf(locate.current());

  // one save at a time, so quick taps make one point and two pots
  let chain = Promise.resolve();
  const inTurn = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  async function persist(loc = best()) {
    const isNew = !pt;
    const p = pt || (await E.newPoint(visit));
    E.applyLoc(p, loc);
    Object.assign(p, { sub_location: sub, notes: $('#notes')?.value.trim() ?? p.notes });
    await E.savePoint(visit, p);
    pt = p;
    where.st.loc = loc;
    where.show();
    if (isNew) params.entry_uuid = p.entry_uuid;
    return p;
  }

  async function draw() {
    const pots = pt ? await E.samplesOf(pt.entry_uuid) : [];
    const visitPots = (await Promise.all((await E.pointsOf(visit.visit_uuid)).map((p) => E.samplesOf(p.entry_uuid)))).flat().length;
    if (!$('#pots')) return;
    el.querySelector('.headsub').textContent = `Visit ${S.visitTag(visit)} · point ${pt?.point_number ?? number} · ${plural(visitPots, 'pot')} this visit`;
    const methods = $('#methods');
    if (methods) {
      methods.innerHTML = top.map((m) => {
        const n = pots.filter((r) => r.method === m).length;
        return `<button type="button" class="method" data-add="${esc(m)}"><b>${esc(S.shortName(m))}</b>
          <small>${n ? `${plural(n, 'pot')} · tap for another` : esc(S.sampleLabel(visit, pt?.point_number ?? number, m, sub))}</small></button>`;
      }).join('');
    }
    el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => add(b.dataset.add); });
    $('#pot-count').textContent = pots.length;
    $('#pots').innerHTML = pots.length ? `<div class="list">${[...pots].reverse().map((r) => `<div class="rec">
      <button type="button" class="vrow ${state.open === r.row_uuid ? 'sel' : ''}" data-pot="${esc(r.row_uuid)}"><span><b>${esc(r.label)}${r.sample_number > 1 ? ` (pot ${r.sample_number})` : ''}</b></span><span class="state">${esc(r.time)} ›</span></button>
      ${state.open === r.row_uuid ? `<div class="btnrow acts"><button type="button" class="point" data-show="${esc(r.row_uuid)}">Show label</button><button type="button" class="danger" data-askdel="${esc(r.row_uuid)}">Delete</button></div>` : ''}
      ${state.confirm === r.row_uuid ? `<div class="btnrow acts warnbox"><span>Delete this pot (${esc(r.label)})?${r.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : ''}</span>
        <button type="button" class="danger" data-del="${esc(r.row_uuid)}">Delete</button><button type="button" class="cancel" data-cancel>Cancel</button></div>` : ''}</div>`).join('')}</div>`
      : '<div class="card note">No samples yet: tap a method above.</div>';
    el.querySelectorAll('[data-pot]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.pot;
        state.open = state.open === id || state.confirm === id ? null : id;
        state.confirm = null;
        draw();
      };
    });
    el.querySelectorAll('[data-show]').forEach((b) => { b.onclick = () => showLabel(pots.find((r) => r.row_uuid === b.dataset.show), 'Pot label (shown again):'); });
    el.querySelectorAll('[data-askdel]').forEach((b) => { b.onclick = () => { state.confirm = b.dataset.askdel; state.open = null; draw(); }; });
    el.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => { state.confirm = null; draw(); }; });
    el.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => { await E.deleteSample(b.dataset.del); state.confirm = null; await draw(); nav.state.banner?.(); }; });
  }

  function showLabel(r, intro) {
    const box = $('#label-view');
    box.innerHTML = `<div>${intro}</div>
      <div class="biglabel"><div class="bigdate">${S.ddmm(visit.date)}</div><div id="biglabel">${esc(r.label)}</div></div>
      <div class="hint">Stored as: ${esc(r.method)} · visit ${S.visitTag(visit)}, point ${pt.point_number}${r.sample_number > 1 ? `, pot ${r.sample_number}` : ''}${pt.sub_location ? ` · ${esc(pt.sub_location)}` : ''} · ${esc(r.time)}${pt.grid_ref ? ` · ${esc(spacedRef(pt.grid_ref))}` : ''}</div>
      <button type="button" class="primary wide" id="close-label">Done, back to this point</button>`;
    box.hidden = false;
    $('#point-view').hidden = true;
    document.querySelector('main').scrollTop = 0;
    box.querySelector('#close-label').onclick = () => { box.hidden = true; $('#point-view').hidden = false; };
  }

  let asked = null;
  const ask = (then) => { asked = then; $('#asking').hidden = false; $('#asking').scrollIntoView({ block: 'nearest' }); };
  const havePlace = () => !!(best() || pt?.grid_ref);
  $('#cancel-ask').onclick = () => { $('#asking').hidden = true; };
  $('#add-anyway').onclick = async () => { $('#asking').hidden = true; await asked?.(locate.siteLoc(visit)); };

  async function addPot(method, loc) {
    const r = await inTurn(async () => {
      if (!pt || !pt.grid_ref) await persist(loc);
      return E.addPot(visit, pt, method);
    });
    state.open = null;
    $('#more') && ($('#more').hidden = true);
    await draw();
    showLabel(r, r.sample_number > 1 ? 'Another pot for the same sample. Same label:' : 'Sample added. Write this on the pot:');
    nav.state.banner?.();
  }
  const add = (method) => (havePlace() ? addPot(method, best()) : ask((site) => addPot(method, site)));

  const hold = () => sub || $('#notes').value.trim();       // something worth saving on a point with no pots
  async function leave(to) {
    await chain;
    if (pt || $('#notes').value.trim()) await persist(best() || locate.siteLoc(visit));
    to();
  }
  $('#done').onclick = () => leave(() => nav.go('visit', { uuid: visit.visit_uuid }));
  $('#back').onclick = $('#done').onclick;
  $('#next-point').onclick = () => (canAdd ? leave(() => nav.go('point', { visit_uuid: visit.visit_uuid })) : null);
  $('#next-point').hidden = !canAdd;

  $('#subloc').onchange = async () => {
    const s = await P.confirmSub(visit, $('#subloc').value);
    if (s === null) { $('#subloc').value = sub; return; }
    sub = s;
    $('#subloc').value = s;
    if (pt) await inTurn(() => persist(best()));
    await draw();
  };
  $('#notes').onchange = async () => { if (hold() && havePlace()) await inTurn(() => persist(best())); };
  $('#more-btn')?.addEventListener('click', () => { $('#more').hidden = !$('#more').hidden; });
  const back = (id) => ({ screen: 'point', params: { entry_uuid: id } });
  $('#point-photo')?.addEventListener('click', () => {
    const take = async (loc) => {
      const p = await inTurn(() => persist(loc));
      await openCamera(p.entry_uuid, back(p.entry_uuid));
    };
    if (havePlace()) take(best()); else ask(take);
  });
  wireThumbs(el, photos, () => nav.go('point', back(pt.entry_uuid).params));

  $('#del-point').onclick = async () => {
    if (!pt) return nav.go('visit', { uuid: visit.visit_uuid });
    const n = (await E.samplesOf(pt.entry_uuid)).length;
    const box = $('#del-box');
    box.hidden = false;
    box.innerHTML = `<div><b>Delete Point ${pt.point_number}</b> with ${plural(n, 'pot')}?${pt.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : ''}</div>
      <div class="btnrow"><button type="button" class="danger" id="del-go">Delete</button><button type="button" class="cancel" id="del-no">Cancel</button></div>`;
    box.querySelector('#del-no').onclick = () => { box.hidden = true; };
    box.querySelector('#del-go').onclick = async () => { await E.deleteEntry(pt.entry_uuid); nav.go('visit', { uuid: visit.visit_uuid }); };
    return box.scrollIntoView({ block: 'nearest' });
  };
  await draw();
}
