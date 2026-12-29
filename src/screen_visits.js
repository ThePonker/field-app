// Visits (home): the open visit, + New visit, recent visits, and the offer to clear old test data.
import { db, getKV, setKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import { header } from './ui.js';
import { esc, fmtDate, plural, todayISO } from './util.js';

const title = (v) => v.site_name || 'No site name yet';
const jobText = (v) => v.job_name || (v.mode === 'Personal' ? 'Personal' : '');
const countsText = (c) => [plural(c.records, 'record'), c.samples && plural(c.samples, 'sample'), c.traps && plural(c.traps, 'trap'),
  c.emptyings && plural(c.emptyings, 'emptying')].filter(Boolean).join(' · ');

export const oldSummary = (t) => [plural(t.visits, 'visit'), plural(t.records, 'record'), plural(t.points, 'sample point'), plural(t.samples, 'sample'),
  plural(t.traps, 'trap'), plural(t.emptyings, 'emptying'), plural(t.photos, 'photo'), plural(t.results, 'phone-check result')].join(', ');

export async function confirmClearOld() {
  const t = await store.oldData();
  if (!window.confirm(`Clear test data?\n\nRemoves ${oldSummary(t)} from this phone. Packs and settings are kept.`)) return false;
  await store.clearTestData();
  return true;
}

export async function renderVisits(el) {
  await store.dropEmptyVisits();
  const visits = await db.visits.orderBy('created_at').reverse().toArray();
  const open = await store.openVisit();
  const done = new Map();
  for (const v of visits) done.set(v.visit_uuid, await store.visitExported(v));
  const waiting = [...done.values()].filter((d) => !d).length;
  const old = (await getKV('old_data')) ? await store.oldData() : null;

  let openCard = '';
  if (open) {
    const c = await store.visitCounts(open.visit_uuid);
    const today = todayISO();
    const recs = c.records, emptied = c.emptyings;
    const out = (await E.trapsOut(open)).length;
    openCard = `<div class="card open-card">
      <div class="caps green">Open visit</div>
      <div class="big">${esc(title(open))} · ${esc(jobText(open))}</div>
      <div>${open.date === today ? 'Today' : fmtDate(open.date)}: ${plural(recs, 'record')} · ${plural(c.samples, 'sample')} · ${plural(c.traps, 'trap')} set · ${plural(emptied, 'trap')} emptied</div>
      <div class="amber"><b>${plural(out, 'trap')} still out on this job · ${waiting} export waiting</b></div>
      <button type="button" class="primary wide" id="carry-on">Carry on</button></div>`;
  }
  const rows = [];
  for (const v of visits.filter((x) => x.visit_uuid !== open?.visit_uuid)) {
    const c = await store.visitCounts(v.visit_uuid);
    rows.push(`<button type="button" class="vrow" data-visit="${esc(v.visit_uuid)}"><span><b>${fmtDate(v.date)} · ${esc(title(v))}</b>
      <small data-ref="${esc(v.visit_ref)}">${countsText(c)} · ${esc(jobText(v))}</small></span>
      <span class="state ${done.get(v.visit_uuid) ? 'green' : 'amber'}">${done.get(v.visit_uuid) ? 'Exported ✓' : 'Not exported'}</span></button>`);
  }

  el.innerHTML = `
    ${header({ title: 'Visits', right: `<span class="headsub">${esc(await getKV('device', 'W'))} · ${navigator.onLine ? 'online' : 'offline'}</span>` })}
    <div class="body">
      ${old ? `<div class="card warnbox" id="old-box"><b>Test data from before Excursio is on this phone.</b>
        <div>${oldSummary(old)}.</div>
        <div class="btnrow"><button type="button" class="danger" id="clear-old">Clear test data</button><button type="button" class="cancel" id="keep-old">Keep for now</button></div></div>` : ''}
      ${openCard}
      ${rows.length ? `<div class="caps">Recent visits</div><div class="list">${rows.join('')}</div>
        <p class="hint">Tap a visit to reopen it (to add, correct or re-export). Exported visits stay here until cleared in Export.</p>` : ''}
      ${!visits.length ? `<div class="card empty"><b>No visits yet</b><div class="note">Start a visit to record species, sample points and traps. Everything works with no signal.</div></div>` : ''}
      <button type="button" class="primary wide" id="new-visit">+ New visit</button>
      <div id="ask-new" class="card warnbox" hidden></div>
      <p class="note">First time? Open your phone pack and map pack in More → Packs.</p>
    </div>`;
  const $ = (s) => el.querySelector(s);
  $('#carry-on')?.addEventListener('click', () => nav.go('visit', { uuid: open.visit_uuid }));
  el.querySelectorAll('[data-visit]').forEach((b) => { b.onclick = () => nav.go('visit', { uuid: b.dataset.visit }); });
  $('#new-visit').onclick = () => {
    if (!open) return nav.go('newvisit');
    const box = $('#ask-new');
    box.hidden = false;
    box.innerHTML = `<div><b>${esc(title(open))} is still open.</b> End it first (end time and weather), then start the new visit. Only one visit is open at a time.</div>
      <div class="btnrow"><button type="button" class="primary" id="end-it">End it</button><button type="button" class="cancel" id="cancel-new">Cancel</button></div>`;
    box.querySelector('#end-it').onclick = () => nav.go('visit', { uuid: open.visit_uuid, end: true });
    box.querySelector('#cancel-new').onclick = () => { box.hidden = true; };
    return box.scrollIntoView({ block: 'nearest' });
  };
  $('#clear-old')?.addEventListener('click', async () => { if (await confirmClearOld()) renderVisits(el); });
  $('#keep-old')?.addEventListener('click', async () => { await setKV('old_data', false); renderVisits(el); });
}
