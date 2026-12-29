// End visit (end time, end weather, typed site name if it has none) and Delete visit.
import * as nav from './nav.js';
import * as store from './store.js';
import * as E from './entries.js';
import { sheet, closeSheet, weatherHtml, wireWeather, readWeather } from './ui.js';
import { esc, hhmm, plural } from './util.js';

export async function endSheet(visit) {
  if (await store.isEmptyRecordTabVisit(visit)) { await store.dropEmptyVisits(); return nav.go('visits'); }   // nothing to keep
  const out = (await E.trapsOut(visit)).length;
  const commercial = visit.mode === 'Commercial';
  const start = [visit.weather_temp_start && `${visit.weather_temp_start} °C`, visit.weather_wind_start && `Beaufort ${visit.weather_wind_start}`,
    visit.weather_cloud_start && `${visit.weather_cloud_start} oktas`].filter(Boolean).join(' · ') || 'not noted';
  const s = sheet(`
    <div class="between"><b class="big">End visit</b><button type="button" class="cancel" id="end-cancel">Cancel</button></div>
    ${visit.site_name ? '' : `<label for="esite">Site name (needed)</label><input type="text" id="esite" placeholder="e.g. Drewsteignton, Fingle Woods">
      <div class="hint amber">This visit was started from the Record tab, so it has no site name yet. Data Entry needs one.</div>`}
    <label for="et">End time</label><input type="time" id="et" value="${hhmm()}">
    ${commercial ? `${weatherHtml('e', { temp: visit.weather_temp_end, wind: visit.weather_wind_end, cloud: visit.weather_cloud_end, notes: visit.weather_notes })}
      <div class="hint">Weather at end is optional: leave it and only the start weather is kept. Start was: ${esc(start)}.</div>` : ''}
    <div class="hint" id="trap-note">${out ? `<b class="amber">${plural(out, 'trap')} still out on this job.</b> ` : ''}Traps still out stay on the job for the next visit. The visit can be reopened from the Visits list until it is exported.</div>
    <p class="bad" id="end-msg"></p>
    <button type="button" class="primary wide" id="end-save">Save and end visit</button>`);
  const q = (x) => s.querySelector(x);
  q('#end-cancel').onclick = closeSheet;
  if (commercial) wireWeather(s, 'e');
  q('#end-save').onclick = async () => {
    const site = visit.site_name || q('#esite').value.trim();
    if (!site) { q('#end-msg').textContent = 'Type the site name to end the visit.'; return; }
    const f = { site_name: site, end_time: q('#et').value };
    if (commercial) {
      const w = readWeather(s, 'e');
      Object.assign(f, { weather_temp_end: w.temp, weather_wind_end: w.wind, weather_cloud_end: w.cloud, weather_notes: w.notes });
    }
    await store.endVisit(visit.visit_uuid, f);
    closeSheet();
    nav.go('visits');
  };
}

export async function askDelete(box, visit, redraw) {
  const traps = (await E.trapsSetIn(visit.visit_uuid)).length;
  const c = await store.visitCounts(visit.visit_uuid);
  box.hidden = false;
  box.innerHTML = traps ? `
    <div><b>This visit can't be deleted:</b> traps were set on it, and their set date comes from this visit. You can delete its records instead.</div>
    <div class="btnrow"><button type="button" class="danger" id="del-recs" ${c.records ? '' : 'disabled'}>Delete its records</button><button type="button" class="cancel" id="del-cancel">Cancel</button></div>` : `
    <div><b>Delete this visit?</b> Its ${plural(c.records, 'record')}, ${plural(c.points, 'sample point')}, ${plural(c.emptyings, 'emptying')} and ${plural(c.photos, 'photo')} go too.
      ${visit.exported_at != null ? 'It was exported before, so the deletion will be listed in the next export.' : ''}</div>
    <div class="btnrow"><button type="button" class="danger" id="del-go">Delete visit</button><button type="button" class="cancel" id="del-cancel">Cancel</button></div>`;
  box.querySelector('#del-cancel').onclick = () => { box.hidden = true; };
  box.querySelector('#del-go')?.addEventListener('click', async () => { await store.deleteVisit(visit.visit_uuid); nav.go('visits'); });
  box.querySelector('#del-recs')?.addEventListener('click', async () => { await store.deleteRecords(visit.visit_uuid); redraw(); });
  box.scrollIntoView({ block: 'nearest' });
}
