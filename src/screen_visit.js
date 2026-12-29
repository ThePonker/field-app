// The visit page: quick entry at the top; sample points, traps and records scrolling below.
import { db, getKV } from './db.js';
import * as P from './pack.js';
import { visitNumberInfo } from './trips.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as locate from './locate.js';
import { quickHtml, initQuick } from './quick.js';
import { renderTraps, renderPoints, renderRecords } from './visit_lists.js';
import { endSheet, askDelete } from './visit_end.js';
import { header } from './ui.js';
import { esc, fmtDate, todayISO } from './util.js';

// params: { uuid, end = open End visit, last = record shown on the Added line, at = 'traps' }
export async function renderVisit(el, { uuid, end, last, at }) {
  const v = await db.visits.get(uuid);
  if (!v) return nav.go('visits');
  const canAdd = store.takesRecords(v);
  await locate.settlePending();
  const job = v.mode === 'Commercial' ? [v.client, v.job_name].filter(Boolean).join(', ') : v.job_name || 'Personal';
  const head = [v.visit_ref, v.mode, job, v.date === todayISO() ? 'today' : fmtDate(v.date), v.end_time ? `${v.start_time}–${v.end_time}` : `from ${v.start_time || '–'}`,
    `visit ${v.job_visit_number}`].filter(Boolean).join(' · ');

  el.innerHTML = `
    <div class="visit">
      ${header({ title: v.site_name || 'No site name yet', sub: head, back: 'Visits', right: '<button type="button" class="headlink" id="edit-visit">Edit</button>' })}
      ${canAdd ? quickHtml : `<div class="quick"><div class="card warnbox">This visit is from ${fmtDate(v.date)}. Records made today go in a new visit; you can still correct or delete what is here.</div></div>`}
      <div class="vlist body">
        ${canAdd ? `<div class="btnrow"><button type="button" class="point" id="new-point">+ Sample point</button><button type="button" class="trap" id="set-trap">+ Set trap</button></div>` : ''}
        <div class="caps">Traps out · nearest first</div><div id="traps-out"></div>
        <div id="emptied"></div>
        <div class="caps">Sample points</div><div id="points"></div>
        <div class="btnrow">${v.end_time ? '' : '<button type="button" id="end-visit">End visit</button>'}<button type="button" class="danger" id="del-visit">Delete visit</button></div>
        <div class="card warnbox" id="del-box" hidden></div>
        <div class="caps">Records · <span id="count">0</span> · newest first</div>
        <div id="records"></div>
        <div class="hint">📷 opens the camera; the photo goes on that record (the number shows how many). No.: ▲ ▼ step by one, or tap the number and type it. Tap a row for Details or Delete.</div>
      </div>
    </div>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go('visits');
  $('#edit-visit').onclick = () => nav.go('newvisit', { uuid });
  $('#new-point')?.addEventListener('click', () => nav.go('point', { visit_uuid: uuid }));
  $('#set-trap')?.addEventListener('click', () => nav.go('trapform', { visit_uuid: uuid }));
  $('#end-visit')?.addEventListener('click', () => endSheet(v));
  $('#del-visit').onclick = () => askDelete($('#del-box'), v, () => nav.go('visit', { uuid }));

  const state = { open: null, confirm: null };
  let quick = null;
  const changed = () => { quick?.refresh(); nav.state.banner?.(); };
  const records = () => renderRecords(el, v, state, changed);
  if (canAdd) {
    quick = await initQuick(el, v, async (rec, isNew) => {
      if (isNew) { state.open = null; state.confirm = null; }
      await records();
      nav.state.banner?.();
    }, last);
  }
  const page = el.querySelector('.visit');
  const traps = await renderTraps(el, v, canAdd);
  await renderPoints(el, v);
  if (!page?.isConnected) return;                  // moved on to another screen meanwhile
  await records();
  if (!page.isConnected) return;

  const onFix = async (best, fix) => {
    quick?.onFix(best, fix);
    traps(best);
    if (await locate.settlePending()) records();
  };
  if (canAdd) locate.watch(onFix, (err) => { if ($('#where-line')) $('#where-line').textContent = `GPS: ${err.message}`; });
  if (at === 'traps') $('#traps-out').previousElementSibling.scrollIntoView();
  if (end && !v.end_time) await endSheet(v);
}

// The Record tab: the open visit's species box. With none open, a Personal visit starts there and then;
// if nothing is recorded in it, it is dropped (store.dropEmptyVisits) and never shown or exported.
export async function goRecord() {
  let v = await store.openVisit();
  if (v && !store.takesRecords(v)) return nav.go('visit', { uuid: v.visit_uuid, end: true });
  if (!v) {
    const d = { mode: 'Personal', job_name: '', site_name: '', date: todayISO() };
    const jobs = await P.jobs();
    v = await store.createVisit({ ...d, job_id: '', job_name: '', recorder: await getKV('default_recorder', ''), job_visit_number: (await visitNumberInfo(d, P.standingJob(jobs))).number });
  }
  await nav.go('visit', { uuid: v.visit_uuid });
  return document.querySelector('#sp-q')?.focus({ preventScroll: true });
}
