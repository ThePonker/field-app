// New visit (and Edit): mode, site, job, weather at start (Commercial), date, start, visit number, recorder, notes.
import { db, getKV } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as P from './pack.js';
import { visitNumberInfo, yearOf, jobSites } from './trips.js';
import { header, datalist, weatherHtml, wireWeather, readWeather } from './ui.js';
import { esc, todayISO, hhmm, lc } from './util.js';

export async function renderNewVisit(el, { uuid } = {}) {
  const editing = uuid ? await db.visits.get(uuid) : null;
  const jobs = await P.jobs();
  const sites = await P.packJSON('sites', []);
  const people = await P.packJSON('people', { recorders: [] });
  const earlier = (await db.visits.toArray()).map((v) => v.site_name);
  const defaultRecorder = await getKV('default_recorder', '');
  const v = editing || { mode: 'Commercial', job_name: '', client: '', site_name: '', date: todayISO(), start_time: hhmm(), recorder: defaultRecorder, notes: '' };
  // the job, mode and number can't change once pots are labelled or traps numbered on the visit
  const c = editing ? await store.visitCounts(uuid) : null;
  const fixed = !!c && (c.samples > 0 || c.traps > 0);
  const commercial = jobs.filter((j) => j.mode === 'Commercial');
  if (editing && v.mode === 'Commercial' && !v.unlisted && !P.packJobOf(jobs, v)) {
    commercial.push({ job_id: v.job_id, mode: 'Commercial', name: v.job_name, project_name: v.project_name, client: v.client, embargo_until: v.embargo_until, visits: [], sub_locations: [] });
  }
  const clients = [...new Set(commercial.map((j) => j.client))].sort((a, b) => a.localeCompare(b));
  const personalJobs = jobs.filter((j) => j.mode === 'Personal').map((j) => j.name);
  const st = { mode: v.mode, unlisted: !!v.unlisted, manual: !!editing, scope: null, number: v.job_visit_number || 1 };

  el.innerHTML = `
    ${header({ title: editing ? 'Edit visit' : 'New visit', back: editing ? 'Visit' : 'Visits' })}
    <div class="body">
      <label>Mode</label>
      <div class="seg"><button type="button" id="m-personal">Personal</button><button type="button" id="m-commercial">Commercial</button></div>
      <label for="site">Site name</label>
      <div class="siterow"><input type="text" id="site" list="site-list" autocomplete="off" placeholder="Type a site name" value="${esc(v.site_name)}">
        <button type="button" id="site-more" aria-label="This job's sites">▾</button></div>
      ${datalist('site-list', [...sites.map((s) => s.site_name), ...earlier])}
      <div id="site-pick" class="card" hidden></div>
      <div class="hint" id="site-hint">Suggestions from your Observatum sites appear as you type.</div>
      <div id="commercial-box">
        <label for="client">Client</label>
        <select id="client"><option value="-1">Choose a client…</option>${clients.map((x, i) => `<option value="${i}">${esc(x || '(no client)')}</option>`).join('')}</select>
        <label for="job">Job (the project name in Data Entry)</label>
        <select id="job"></select>
        <div class="hint">Only this client's open jobs are listed. Embargo comes with the job.</div>
        <button type="button" class="dashed" id="not-listed"></button>
        <div id="unlisted-box" class="warnbox card">
          <div>For a job not in the phone pack yet. Type any name you'll recognise. At import you're asked which Data Entry job it belongs to (or to make one).</div>
          <label for="nname">Job name</label><input type="text" id="nname" placeholder="e.g. Hook, second site" value="${esc(v.unlisted ? v.job_name : '')}">
        </div>
      </div>
      <div id="personal-box">
        <label for="pjob">Personal job in Data Entry</label>
        <input type="text" id="pjob" list="pjobs" autocomplete="off" placeholder="Personal" value="${esc(v.mode === 'Personal' ? v.job_name : '')}">
        ${datalist('pjobs', ['Personal', ...personalJobs])}
        <div class="hint">Blank = your standing Personal job. Pick another of your Personal jobs, or type a new name (made in Data Entry only after you confirm at import).</div>
      </div>
      <div id="weather-box" class="card">
        <div class="caps">Weather at start</div>
        ${weatherHtml('s', { temp: v.weather_temp_start, wind: v.weather_wind_start, cloud: v.weather_cloud_start, notes: v.weather_notes })}
        <div class="hint">Optional. Fills Data Entry's visit weather for this job, date and site. Asked again at End visit for the end conditions.</div>
      </div>
      <div class="grid2">
        <div><label for="date">Date</label><input type="date" id="date" value="${esc(v.date)}"></div>
        <div><label for="start">Start</label><input type="time" id="start" value="${esc(v.start_time)}"></div>
      </div>
      <label for="vno" id="vno-label">Visit no.</label>
      <div class="stepper"><button type="button" id="v-down" aria-label="One less">▼</button>
        <input type="text" id="vno" inputmode="numeric" value="${st.number}"><button type="button" id="v-up" aria-label="One more">▲</button></div>
      <div class="hint" id="trip-hint"></div>
      <div class="between"><span><b>Recorder:</b> <span id="rec-text"></span></span><button type="button" class="linkbtn" id="rec-btn">change</button></div>
      <div id="rec-box" hidden>
        <input type="text" id="recorder" list="rec-list" autocomplete="off" placeholder="Surname, I.N.; several separated by '; '" value="${esc(v.recorder)}">
        ${datalist('rec-list', people.recorders || [])}
        <div class="hint">For this visit only. The phone's default is set in More.</div>
      </div>
      <label for="notes">Notes</label>
      <textarea id="notes" rows="3">${esc(v.notes)}</textarea>
      <div class="hint">No grid ref here: each record, sample point and trap gets its own.</div>
      <p class="bad" id="msg"></p>
      <button type="button" class="primary wide" id="save">${editing ? 'Save changes' : 'Start visit'}</button>
    </div>`;
  const $ = (s) => el.querySelector(s);
  $('#back').onclick = () => nav.go(editing ? 'visit' : 'visits', { uuid });
  wireWeather(el, 's');

  const jobList = () => commercial.filter((j) => j.client === clients[+$('#client').value]);
  const fillJobs = (selected) => {
    $('#job').innerHTML = `<option value="-1">Choose a job…</option>${jobList().map((j, i) => `<option value="${i}" ${j.name === selected ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}`;
  };
  if (v.mode === 'Commercial' && !v.unlisted && v.job_name) $('#client').value = clients.indexOf(v.client);
  fillJobs(v.job_name);

  // what the form says the job is
  const jobFields = () => {
    const blank = { job_id: '', job_name: '', project_name: '', client: '', embargo_until: '', unlisted: false };
    if (st.mode === 'Personal') {
      const typed = $('#pjob').value.trim();
      const pj = P.packJobOf(jobs, { mode: 'Personal', job_name: typed, job_id: '' });
      return { ...blank, job_name: typed, job_id: pj?.job_id ?? '' };
    }
    if (st.unlisted) return { ...blank, job_name: $('#nname').value.trim(), unlisted: true };
    const j = jobList()[+$('#job').value];
    return j ? { ...blank, job_id: j.job_id, job_name: j.name, project_name: j.project_name, client: j.client, embargo_until: j.embargo_until } : blank;
  };
  const draft = () => ({ mode: st.mode, ...jobFields(), site_name: $('#site').value.trim(), date: $('#date').value || todayISO() });

  let turn = 0;
  async function number() {
    const d = draft(), mine = ++turn;
    const scope = JSON.stringify([d.mode, d.job_name, d.client, d.unlisted, yearOf(d.date), d.mode === 'Personal' ? lc(d.site_name) : '']);
    const info = await visitNumberInfo(d, P.packJobOf(jobs, d), uuid);
    if (mine !== turn) return;
    if (st.scope !== null && st.scope !== scope) st.manual = false;
    st.scope = scope;
    if (!st.manual) { st.number = info.number; $('#vno').value = info.number; }
    const personal = st.mode === 'Personal';
    await paintSites(d);
    $('#vno-label').textContent = `Visit no. (${personal ? 'this Personal job and site' : `this job, ${yearOf(d.date)}`})`;
    const daysAgo = info.lastDate ? Math.round((Date.parse(d.date) - Date.parse(info.lastDate)) / 864e5) : 0;
    const nudge = !fixed && info.last && st.number === info.last && daysAgo > 7;
    $('#trip-hint').classList.toggle('warnbox', !!nudge);
    $('#trip-hint').textContent = nudge ? `Last visit: visit ${info.last}, ${info.dates} (${daysAgo} days ago). New trip? Tap ▲.`
      : fixed ? 'This visit has pots or traps numbered on it, so its job and visit number stay as they are.'
      : !info.last ? `No visit on this ${personal ? 'site' : 'job'} yet this year, so it starts at 1.`
        : `Last visit here: visit ${info.last} (${info.dates}). Keep ${info.last} for the same trip; ▲ for a new trip. A trip keeps one number for several sites or days. Numbers start at 1 each year.${personal ? ' Personal numbers are used only on sample labels.' : ''}`;
  }
  const setNumber = (n) => { st.manual = true; st.number = Math.max(1, n); $('#vno').value = st.number; number(); };

  // This job's sites: ▾ shows them; one tap fills the box with the spelling already used
  let shown = [];
  async function paintSites(d) {
    shown = d.mode === 'Commercial' && !d.job_name ? [] : await jobSites(d, P.packJobOf(jobs, d));
    $('#site-more').hidden = !shown.length;
    if (!shown.length) $('#site-pick').hidden = true;
    $('#site-pick').innerHTML = shown.map((s, i) => `<button type="button" class="chip" data-i="${i}">${esc(s)}</button>`).join(' ');
    $('#site-hint').textContent = shown.length ? `▾ shows the ${shown.length} site${shown.length > 1 ? 's' : ''} already used on this job; typing also suggests your other sites.`
      : 'Suggestions from your Observatum sites appear as you type.';
  }
  $('#site-more').onclick = () => { $('#site-pick').hidden = !$('#site-pick').hidden; };
  $('#site-pick').onclick = (e) => { const b = e.target.closest('button[data-i]'); if (!b) return; $('#site').value = shown[+b.dataset.i]; $('#site-pick').hidden = true; number(); };
  $('#v-up').onclick = () => setNumber(st.number + 1);
  $('#v-down').onclick = () => setNumber(st.number - 1);
  $('#vno').onchange = () => { const n = $('#vno').value.trim(); setNumber(/^\d+$/.test(n) ? +n : st.number); };

  const paintMode = () => {
    $('#m-personal').classList.toggle('on', st.mode === 'Personal');
    $('#m-commercial').classList.toggle('on', st.mode === 'Commercial');
    $('#commercial-box').hidden = st.mode !== 'Commercial';
    $('#weather-box').hidden = st.mode !== 'Commercial';
    $('#personal-box').hidden = st.mode !== 'Personal';
    $('#unlisted-box').hidden = !st.unlisted;
    $('#not-listed').textContent = st.unlisted ? 'Use a listed job instead' : 'Job not listed? Type it';
  };
  $('#m-personal').onclick = () => { st.mode = 'Personal'; paintMode(); number(); };
  $('#m-commercial').onclick = () => { st.mode = 'Commercial'; paintMode(); number(); };
  $('#not-listed').onclick = () => { st.unlisted = !st.unlisted; paintMode(); number(); };
  $('#client').onchange = () => { fillJobs(''); number(); };
  for (const id of ['#job', '#date']) $(id).onchange = number;
  for (const id of ['#nname', '#pjob', '#site']) $(id).oninput = number;
  if (fixed) for (const id of ['#m-personal', '#m-commercial', '#not-listed', '#client', '#job', '#nname', '#pjob', '#vno', '#v-up', '#v-down']) $(id).disabled = true;

  const recText = () => {
    const r = $('#recorder').value.trim();
    $('#rec-text').textContent = r ? `${r}${r === defaultRecorder ? ' (from More)' : ''}` : 'not set';
  };
  $('#recorder').oninput = recText;
  $('#rec-btn').onclick = () => { $('#rec-box').hidden = !$('#rec-box').hidden; $('#rec-btn').textContent = $('#rec-box').hidden ? 'change' : 'done'; };
  recText();
  paintMode();
  await number();

  let saving = false;
  $('#save').onclick = async () => {
    const d = draft();
    // a name that matches a known site apart from capitals or spaces takes the spelling already used
    const norm = (x) => lc(x).replace(/\s+/g, ' ').trim();
    const known = [...shown, ...sites.map((s) => s.site_name), ...earlier].find((x) => x && norm(x) === norm(d.site_name));
    if (known) { d.site_name = known; $('#site').value = known; }
    if (d.mode === 'Commercial' && !d.job_name) { $('#msg').textContent = d.unlisted ? 'Type the job name.' : 'Pick the client and job (or “Job not listed”).'; return; }
    if (!d.site_name) { $('#msg').textContent = 'Type the site name.'; return; }
    if (saving) return;
    saving = true;
    const w = d.mode === 'Commercial' ? readWeather(el, 's') : { temp: '', wind: '', cloud: '', notes: '' };
    const sitePack = sites.find((s) => lc(s.site_name) === lc(d.site_name));
    const f = { ...d, start_time: $('#start').value, recorder: $('#recorder').value.trim(), notes: $('#notes').value.trim(), job_visit_number: st.number,
      site_gridref: editing && lc(editing.site_name) === lc(d.site_name) ? editing.site_gridref || '' : sitePack?.grid_ref || '',
      weather_temp_start: w.temp, weather_wind_start: w.wind, weather_cloud_start: w.cloud, weather_notes: w.notes };
    if (d.mode !== 'Commercial') Object.assign(f, { weather_temp_end: '', weather_wind_end: '', weather_cloud_end: '' });
    const saved = editing ? await store.updateVisit(uuid, f) : await store.createVisit(f);
    nav.go('visit', { uuid: saved.visit_uuid });
  };
}
