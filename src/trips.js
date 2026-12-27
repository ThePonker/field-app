// What counts "per job": visit (trip) numbers, sample point numbers through a trip, and trap numbers.
// Numbers used are remembered in kv, so deleting or clearing never brings one back.
import { db, getKV, setKV } from './db.js';
import { lc, dateSpan } from './util.js';

export const yearOf = (date) => +String(date || '').slice(0, 4);
// Jobs are matched by name (a job id may be missing on visits made with an older pack)
export const jobKey = (v) => (v.mode === 'Commercial' ? `c|${lc(v.job_name)}|${lc(v.client)}` : `p|${lc(v.job_name) || 'personal'}`);
// Traps are shared across visits by job (Commercial) or by site name (Personal)
export const trapGroup = (v) => (v.mode === 'Commercial' ? jobKey(v) : `s|${lc(v.site_name)}`);
export const tripKey = (v) => `${jobKey(v)}|${yearOf(v.date)}|${v.job_visit_number}`;

// The highest visit number held for this job (Personal: job + site) in the visit's survey year, from the
// phone pack and this phone, with its dates. packJob is null for "Job not listed".
export async function visitNumberInfo(draft, packJob, excludeUuid = null) {
  const year = yearOf(draft.date), key = jobKey(draft), personal = draft.mode === 'Personal';
  const siteOk = (s) => !personal || lc(s) === lc(draft.site_name);
  const held = [];
  for (const p of packJob?.visits || []) {
    if ((+p.year || yearOf(p.date)) === year && siteOk(p.site_name)) held.push({ number: +p.visit_number, date: p.date });
  }
  for (const v of await db.visits.toArray()) {
    if (v.visit_uuid !== excludeUuid && jobKey(v) === key && yearOf(v.date) === year && siteOk(v.site_name)) held.push({ number: +v.job_visit_number, date: v.date });
  }
  for (const h of await getKV('visit_history', [])) {
    if (h.key === key && yearOf(h.date) === year && siteOk(h.site)) held.push({ number: +h.number, date: h.date });
  }
  const last = held.reduce((m, h) => Math.max(m, h.number || 0), 0);
  const lastDates = held.filter((h) => h.number === last).map((h) => h.date).filter(Boolean).sort();
  return { last, number: last || 1, dates: dateSpan(lastDates), lastDate: lastDates[lastDates.length - 1] || '' };
}

// The site names already used on this job (pack + this phone + cleared visits), for the New visit pick list
export async function jobSites(draft, packJob) {
  const key = jobKey(draft), out = new Map();
  const add = (s) => { const t = String(s || '').trim(); if (t && !out.has(lc(t))) out.set(lc(t), t); };
  for (const p of packJob?.visits || []) add(p.site_name);
  for (const v of await db.visits.toArray()) if (jobKey(v) === key) add(v.site_name);
  for (const h of await getKV('visit_history', [])) if (h.key === key) add(h.site);
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

async function visitsWhere(test) {
  return new Set((await db.visits.toArray()).filter(test).map((v) => v.visit_uuid));
}

// Next sample point number through the trip on this phone
export async function nextPointNumber(visit) {
  const key = tripKey(visit);
  const ids = await visitsWhere((v) => tripKey(v) === key);
  const here = (await db.entries.where('form_id').equals('sample_point').toArray()).filter((p) => ids.has(p.visit_uuid));
  return Math.max((await getKV('point_max', {}))[key] || 0, ...here.map((p) => p.point_number), 0) + 1;
}

const trapKey = (visit, type, sub) => `${trapGroup(visit)}|${lc(sub)}|${type}`;

// Next trap number within job + sub-location + type
export async function nextTrapNumber(visit, type, sub) {
  const group = trapGroup(visit);
  const ids = await visitsWhere((v) => trapGroup(v) === group);
  const same = (await db.entries.where('form_id').equals('trap').toArray())
    .filter((t) => ids.has(t.visit_uuid) && t.trap_type === type && lc(t.sub_location) === lc(sub));
  return Math.max((await getKV('trap_max', {}))[trapKey(visit, type, sub)] || 0, ...same.map((t) => t.trap_number), 0) + 1;
}

async function raise(name, key, n) {
  const max = await getKV(name, {});
  if (n > (max[key] || 0)) { max[key] = n; await setKV(name, max); }
}
export const notePoint = (visit, n) => raise('point_max', tripKey(visit), n);
export const noteTrap = (visit, t) => raise('trap_max', trapKey(visit, t.trap_type, t.sub_location), t.trap_number);

// Before visits are cleared from the phone: keep their visit numbers, dates and sub-locations
export async function noteCleared(visitUuids) {
  const history = await getKV('visit_history', []);
  const subs = await getKV('sub_history', {});
  for (const id of visitUuids) {
    const v = await db.visits.get(id);
    if (!v || v.old) continue;
    history.push({ key: jobKey(v), site: v.site_name, date: v.date, number: v.job_visit_number });
    const own = [...(await db.records.where('visit_uuid').equals(id).toArray()), ...(await db.entries.where('visit_uuid').equals(id).toArray())]
      .map((x) => x.sub_location).filter(Boolean);
    subs[jobKey(v)] = [...new Set([...(subs[jobKey(v)] || []), ...own])];
  }
  await setKV('visit_history', history);
  await setKV('sub_history', subs);
}
