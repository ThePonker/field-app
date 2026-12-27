// New visit / edit visit form.
import { db, getKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import { esc, todayISO, datalist, options } from './util.js';

const packJSON = async (name, fallback) => { const t = await getKV(`pack_${name}.json`); return t ? JSON.parse(t) : fallback; };

export async function renderVisitForm(el, { uuid } = {}) {
  const editing = uuid ? await db.visits.get(uuid) : null;
  const jobs = await packJSON('jobs', []);
  const sites = await packJSON('sites', []);
  const people = await packJSON('people', { recorders: [] });
  const earlier = (await db.visits.toArray()).map((v) => v.site_name);
  const defaultRecorder = await getKV('default_recorder', '');
  const v = editing || { mode: 'Personal', job_name: '', site_name: '', site_gridref: '', date: todayISO(), recorder: defaultRecorder, notes: '' };
  el.innerHTML = `
    <p><button id="back">‹ Back</button></p>
    <h2>${editing ? `Edit ${esc(v.visit_ref)}` : 'New visit'}</h2>
    <label>Mode</label>
    <select id="mode">${options(['Personal', 'Commercial'], v.mode)}</select>
    <div id="job-box" ${v.mode === 'Commercial' ? '' : 'hidden'}>
      <label>Job</label>
      <select id="job">${options(jobs.map((j) => j.name), v.job_name, jobs.length ? 'Pick a job…' : 'No jobs: open the phone pack (More)')}</select>
    </div>
    <label>Site name</label>
    <input type="text" id="site" list="site-list" autocomplete="off" value="${esc(v.site_name)}">
    ${datalist('site-list', [...sites.map((s) => s.site_name), ...earlier])}
    <label>Date</label>
    <input type="date" id="date" value="${esc(v.date)}">
    <label>Recorder</label>
    <input type="text" id="recorder" list="rec-list" autocomplete="off" value="${esc(v.recorder)}">
    ${datalist('rec-list', people.recorders || [])}
    <label>Notes</label>
    <textarea id="notes" rows="3">${esc(v.notes)}</textarea>
    <p><button class="primary" id="save">${editing ? 'Save changes' : 'Start visit'}</button></p>
    <p class="bad" id="msg"></p>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go(editing ? 'visit' : 'visits', { uuid });
  $('#mode').onchange = () => { $('#job-box').hidden = $('#mode').value !== 'Commercial'; };
  $('#save').onclick = async () => {
    const mode = $('#mode').value;
    const job = jobs.find((j) => j.name === $('#job').value);
    if (mode === 'Commercial' && !job) { $('#msg').textContent = 'Pick the job for a Commercial visit.'; return; }
    const f = { mode, job_name: mode === 'Commercial' ? job.name : '', project_name: mode === 'Commercial' ? job.project_name : '',
      client: mode === 'Commercial' ? job.client : '', embargo_until: mode === 'Commercial' ? job.embargo_until || '' : '',
      site_name: $('#site').value.trim(), site_gridref: editing?.site_gridref || '', date: $('#date').value || todayISO(),
      recorder: $('#recorder').value.trim(), notes: $('#notes').value.trim() };
    const saved = editing ? await store.updateVisit(uuid, f) : await store.createVisit(f);
    nav.go('visit', { uuid: saved.visit_uuid });
  };
}
