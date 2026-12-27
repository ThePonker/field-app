// The scrolling part of the visit page: traps out (nearest first), emptyings, sample points, records.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import { openCamera } from './camera.js';
import { distM } from './bestfix.js';
import { tagText } from './sampling.js';
import { esc, fmtDate, spacedRef, todayISO } from './util.js';

const REORDER_MS = 10000;     // the trap list is re-sorted at most this often while walking

const days = (from) => Math.max(0, Math.round((Date.parse(todayISO()) - Date.parse(from)) / 864e5));
const distText = (d) => (d === null ? '' : ` · ${Math.round(d)} m away`);

export async function renderTraps(el, visit, canAdd) {
  const out = await E.trapsOut(visit);
  const div = el.querySelector('#traps-out');
  if (!div) return () => {};
  if (!out.length) { div.innerHTML = '<div class="card note">No traps out on this job.</div>'; return () => {}; }
  let fix = null, shown = '', last = 0;
  const dist = (t) => (fix && t.lat !== '' && t.lat != null ? distM(fix, t) : null);
  const order = () => [...out].sort((a, b) => (dist(a) ?? 1e12) - (dist(b) ?? 1e12) || a.trap_label.localeCompare(b.trap_label, 'en', { numeric: true }));
  const paint = () => {
    const list = order();
    shown = list.map((t) => t.entry_uuid).join();
    last = Date.now();
    div.innerHTML = list.map((t) => `<button type="button" class="vrow trap" data-trap="${esc(t.entry_uuid)}" ${canAdd ? '' : 'disabled'}><span><b>${esc(tagText(t.sub_location, t.trap_label))}</b>
      <small>set ${fmtDate(t.set_date)} · ${days(t.set_date)} days<span data-d="${esc(t.entry_uuid)}">${distText(dist(t))}</span></small></span><span class="state">Empty ›</span></button>`).join('');
    div.querySelectorAll('[data-trap]').forEach((b) => {
      b.onclick = () => nav.go('empty', { trap_uuid: b.dataset.trap, visit_uuid: visit.visit_uuid });
    });
  };
  paint();
  return (best) => {
    const first = !fix && best;
    fix = best || fix;
    if (!div.isConnected) return;
    if (first || (Date.now() - last > REORDER_MS && order().map((t) => t.entry_uuid).join() !== shown)) { paint(); return; }
    for (const t of out) { const s = div.querySelector(`[data-d="${t.entry_uuid}"]`); if (s) s.textContent = distText(dist(t)); }
  };
}

export async function renderPoints(el, visit) {
  const emptiedBox = el.querySelector('#emptied'), pointsBox = el.querySelector('#points');     // held: the screen may change while reading
  if (!emptiedBox) return;
  const emptied = (await E.entriesOf(visit.visit_uuid, E.EMPTYING)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  emptiedBox.innerHTML = emptied.length ? `<div class="caps">Emptied in this visit</div><div class="list">${emptied.map((m) => `
    <button type="button" class="vrow" data-empt="${esc(m.entry_uuid)}"><span><b>${esc(m.label)}</b><small>${esc(m.condition)}${m.taken_up === 'yes' ? ' · taken up' : ''}</small></span></button>`).join('')}</div>` : '';
  el.querySelectorAll('[data-empt]').forEach((b) => { b.onclick = () => nav.go('empty', { entry_uuid: b.dataset.empt }); });
  const points = await E.pointsOf(visit.visit_uuid);
  const rows = await Promise.all(points.map(async (p) => {
    const labels = (await E.samplesOf(p.entry_uuid)).map((r) => esc(r.label)).join(' · ');
    return `<button type="button" class="vrow point" data-point="${esc(p.entry_uuid)}"><span><b>Point ${p.point_number}</b> <span class="${p.grid_ref ? '' : 'bad'}">${p.grid_ref ? esc(spacedRef(p.grid_ref)) : 'No grid ref'}</span>
      <small>${labels || 'no samples yet'}</small></span><span class="state">›</span></button>`;
  }));
  pointsBox.innerHTML = rows.length ? `<div class="list">${rows.join('')}</div>` : '<div class="card note">No sample points yet.</div>';
  el.querySelectorAll('[data-point]').forEach((b) => { b.onclick = () => nav.go('point', { entry_uuid: b.dataset.point }); });
}

const detail = (r) => [r.sex !== 'Not recorded' ? r.sex : '', r.stage, r.method, r.sub_location].filter(Boolean).join(' · ');
const place = (r) => (r.grid_ref ? `${esc(spacedRef(r.grid_ref))}${['locked', 'site'].includes(r.gridref_source) ? ` (${r.gridref_source})` : ''}`
  : r.locating_until ? '<span class="amber">Locating…</span>' : '<span class="bad">No grid ref</span>');

// state = { open, confirm } record uuids; changed() after a record is altered or deleted
export async function renderRecords(el, visit, state, changed) {
  const box = el.querySelector('#records');
  const recs = (await db.records.where('visit_uuid').equals(visit.visit_uuid).toArray())
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.record_ref.localeCompare(a.record_ref));
  const photos = new Map();
  for (const r of recs) photos.set(r.record_uuid, await db.photos.where('owner_uuid').equals(r.record_uuid).count());
  if (!box.isConnected) return;
  el.querySelector('#count').textContent = recs.length;
  const help = el.querySelector('#help');
  if (help) help.hidden = recs.length > 0;
  box.innerHTML = recs.length ? `<div class="list">${recs.map((r) => {
    const id = r.record_uuid, n = photos.get(id);
    return `<div class="rec ${r.grid_ref || r.locating_until ? '' : 'noref'}" data-ref="${esc(r.record_ref)}">
      <div class="recline">
        <button type="button" class="recmain" data-rec="${esc(id)}"><span><i>${esc(r.unidentified ? `Unidentified: ${r.unidentified_note}` : r.species_name)}</i></span>
          <small>${place(r)} · ${esc(r.time)}${detail(r) ? ` · ${esc(detail(r))}` : ''}</small></button>
        <button type="button" class="photobtn ${n ? 'on' : ''}" data-cam="${esc(id)}" aria-label="Take a photo for this record">📷${n || ''}</button>
        <div class="num"><button type="button" data-step="-1" data-id="${esc(id)}" aria-label="One fewer">▼</button>
          <input type="number" inputmode="numeric" min="1" data-no="${esc(id)}" value="${esc(r.quantity || 1)}" aria-label="Number">
          <button type="button" data-step="1" data-id="${esc(id)}" aria-label="One more">▲</button></div>
      </div>
      ${state.open === id ? `<div class="btnrow acts"><button type="button" class="primary" data-details="${esc(id)}">Details</button><button type="button" class="danger" data-askdel="${esc(id)}">Delete</button></div>` : ''}
      ${state.confirm === id ? `<div class="btnrow acts warnbox"><span>Delete this record?${n ? ` Its ${n} photo${n === 1 ? '' : 's'} too.` : ''}${r.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : ''}</span>
        <button type="button" class="danger" data-del="${esc(id)}">Delete</button><button type="button" class="cancel" data-cancel>Cancel</button></div>` : ''}
    </div>`;
  }).join('')}</div>` : '<div class="card note">No records yet. Type a species name above.</div>';

  const redraw = () => renderRecords(el, visit, state, changed);
  const each = (sel, fn) => box.querySelectorAll(sel).forEach((b) => { fn(b); });
  each('[data-rec]', (b) => {
    b.onclick = () => {
      const id = b.dataset.rec;
      state.open = state.open === id || state.confirm === id ? null : id;
      state.confirm = null;
      redraw();
    };
  });
  each('[data-details]', (b) => { b.onclick = () => nav.go('details', { record_uuid: b.dataset.details }); });
  each('[data-askdel]', (b) => { b.onclick = () => { state.confirm = b.dataset.askdel; state.open = null; redraw(); }; });
  each('[data-cancel]', (b) => { b.onclick = () => { state.confirm = null; redraw(); }; });
  each('[data-del]', (b) => { b.onclick = async () => { await store.deleteRecord(b.dataset.del); state.confirm = null; await redraw(); changed(); }; });
  each('[data-cam]', (b) => { b.onclick = () => openCamera(b.dataset.cam, { screen: 'visit', params: { uuid: visit.visit_uuid } }); });
  const setNo = async (id, n) => {
    const r = await db.records.get(id);
    r.quantity = String(n);
    await store.saveRecord(r);
  };
  each('[data-step]', (b) => {
    b.onclick = async () => {
      const input = box.querySelector(`[data-no="${b.dataset.id}"]`);
      const was = +input.value || 1, n = Math.max(1, was + +b.dataset.step);
      if (n === was) return;
      input.value = n;
      await setNo(b.dataset.id, n);
    };
  });
  each('[data-no]', (input) => {
    input.onchange = async () => {
      const text = input.value.trim();
      if (/^\d+$/.test(text) && +text >= 1) await setNo(input.dataset.no, +text);
      else input.value = (await db.records.get(input.dataset.no)).quantity || 1;     // 0 or less is not accepted
    };
  });
}
