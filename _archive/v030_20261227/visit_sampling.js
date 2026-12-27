// The visit page's two extra sections: Sample points, and Traps (still out for the visit's job).
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import * as gps from './gps.js';
import { distM } from './bestfix.js';
import { esc, fmtDate } from './util.js';

const REORDER_MS = 10000;     // the trap list is re-sorted at most this often while walking

export async function renderSampling(box, visit) {
  const uuid = visit.visit_uuid;
  const points = await E.pointsOf(uuid);
  const out = await E.trapsOut(visit);
  const here = (await E.trapsSetIn(uuid)).filter((t) => t.closed);
  const emptied = (await E.entriesOf(uuid, E.EMPTYING)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const pointLines = await Promise.all(points.map(async (p) => {
    const labels = (await E.samplesOf(p.entry_uuid)).map((r) => esc(r.label)).join(', ');
    return `<button class="item" data-point="${esc(p.entry_uuid)}"><b>Point ${p.point_number}</b> ${esc(p.grid_ref)}
      <small>${labels || 'no samples yet'}</small></button>`;
  }));
  box.innerHTML = `
    <h3>Sample points</h3>
    <p><button id="new-point">New sample point</button></p>
    <div id="points">${pointLines.join('') || '<p class="note">No sample points yet.</p>'}</div>
    <h3>Traps</h3>
    <p><button id="set-trap">Set trap</button></p>
    <div id="traps-out"></div>
    ${emptied.length ? `<h3>Emptied in this visit</h3><div id="emptied">${emptied.map((m) => `<button class="item" data-empt="${esc(m.entry_uuid)}"><b>${esc(m.label)}</b>
      <small>${esc(m.condition)}${m.taken_up === 'yes' ? ' · taken up' : ''}</small></button>`).join('')}</div>` : ''}
    ${here.length ? `<h3>Taken up (set in this visit)</h3><div id="taken-up">${here.map((t) => `<button class="item" data-edit-trap="${esc(t.entry_uuid)}"><b>${esc(t.trap_label)}</b>
      <small>set ${fmtDate(t.set_date)} · taken up</small></button>`).join('')}</div>` : ''}`;
  const $ = (s) => box.querySelector(s);
  $('#new-point').onclick = async () => { await store.setOpenVisit(uuid); nav.go('pointform', { visit_uuid: uuid }); };
  $('#set-trap').onclick = async () => { await store.setOpenVisit(uuid); nav.go('trapform', { visit_uuid: uuid }); };
  box.querySelectorAll('[data-point]').forEach((b) => { b.onclick = () => nav.go('point', { point_uuid: b.dataset.point }); });
  box.querySelectorAll('[data-empt]').forEach((b) => { b.onclick = () => nav.go('empty', { entry_uuid: b.dataset.empt }); });
  box.querySelectorAll('[data-edit-trap]').forEach((b) => { b.onclick = () => nav.go('trapform', { trap_uuid: b.dataset.editTrap }); });
  await trapList($('#traps-out'), visit, out);
}

// Traps still out, nearest first once there is a GPS fix (distance from the current fix, in m)
async function trapList(div, visit, out) {
  if (!out.length) { div.innerHTML = '<p class="note">No traps out for this job.</p>'; return; }
  let fix = null, shown = '', last = 0;
  const dist = (t) => (fix && t.lat !== '' && t.lat != null ? distM(fix, t) : null);
  const order = () => [...out].sort((a, b) => (dist(a) ?? 1e12) - (dist(b) ?? 1e12) || a.trap_label.localeCompare(b.trap_label, 'en', { numeric: true }));
  const paint = () => {
    const list = order();
    shown = list.map((t) => t.entry_uuid).join();
    last = Date.now();
    div.innerHTML = list.map((t) => `<div class="row"><button class="item" data-trap="${esc(t.entry_uuid)}"><b>${esc(t.trap_label)}</b>
      ${t.visit_uuid === visit.visit_uuid ? '<span class="tag">set today</span>' : ''} <span class="dist" data-d="${esc(t.entry_uuid)}">${distText(dist(t))}</span>
      <small>set ${fmtDate(t.set_date)} · ${t.last_emptied ? `last emptied ${fmtDate(t.last_emptied)}` : 'not emptied yet'}${t.sub_location ? ` · ${esc(t.sub_location)}` : ''}</small></button>
      <button class="small" data-edit-trap="${esc(t.entry_uuid)}">Edit</button></div>`).join('');
    div.querySelectorAll('[data-trap]').forEach((b) => {
      b.onclick = async () => { await store.setOpenVisit(visit.visit_uuid); nav.go('empty', { trap_uuid: b.dataset.trap, visit_uuid: visit.visit_uuid }); };
    });
    div.querySelectorAll('[data-edit-trap]').forEach((b) => { b.onclick = () => nav.go('trapform', { trap_uuid: b.dataset.editTrap }); });
  };
  paint();
  gps.start((f) => {
    const first = !fix;
    fix = f;
    if (!div.isConnected) return;
    if (first || (Date.now() - last > REORDER_MS && order().map((t) => t.entry_uuid).join() !== shown)) { paint(); return; }
    for (const t of out) { const s = div.querySelector(`[data-d="${t.entry_uuid}"]`); if (s) s.textContent = distText(dist(t)); }
  }, () => {});
}

const distText = (d) => (d === null ? '' : `${Math.round(d)} m`);
