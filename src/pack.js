// Reading the phone pack. Every list (sex, stage, method) comes from its lists.json. Keys that today's
// pack does not have yet (usage, job_id, mode, visits, sub_locations) are read as empty when missing.
import { db, getKV } from './db.js';
import { SHORT, shortName, isTrapMethod, TRAP_BUTTONS } from './sampling.js';
import { lc } from './util.js';
import { jobKey } from './trips.js';

export async function packJSON(name, fallback) {
  const t = await getKV(`pack_${name}.json`);
  return t ? JSON.parse(t) : fallback;
}

export async function lists() {
  const l = await packJSON('lists', {});
  return { sex: l.sex || [], stage: (l.stage || []).filter(Boolean), method: (l.method || []).filter(Boolean), usage: l.usage || {} };
}

// The values of a list that have been used, most used first
export const mostUsed = (L, field, values = L[field] || []) => values.filter((v) => (L.usage[field]?.[v] || 0) > 0)
  .sort((a, b) => L.usage[field][b] - L.usage[field][a]);

// Unlocked defaults named by the file format; used only when the pack's list holds them
export const defaultSex = (L) => (L.sex.includes('Not recorded') ? 'Not recorded' : '');
export const defaultMethod = (L) => (L.method.includes('Hand Search') ? 'Hand Search' : '');

export const sampleMethods = (L) => L.method.filter((m) => !isTrapMethod(m));
export const trapTypes = (L) => L.method.filter(isTrapMethod);
export const trapButtons = (L) => TRAP_BUTTONS.map((s) => trapTypes(L).find((m) => shortName(m) === s)).filter(Boolean);

// The six quick buttons on a sample point: most used, then the order of the short-name table, then the list
export function topMethods(L, n = 6) {
  const all = sampleMethods(L);
  const order = [...mostUsed(L, 'method', all), ...Object.keys(SHORT).filter((m) => all.includes(m)), ...all];
  return [...new Set(order)].slice(0, n);
}

export async function jobs() {
  return (await packJSON('jobs', [])).map((j) => ({ job_id: j.job_id ?? '', mode: j.mode || 'Commercial', name: j.name || '',
    project_name: j.project_name || '', client: j.client || '', embargo_until: j.embargo_until || '',
    visits: j.visits || [], sub_locations: j.sub_locations || [] }));
}

export const standingJob = (list) => list.find((j) => j.mode === 'Personal' && lc(j.name) === 'personal') || null;

// The pack's job for a visit (none for "Job not listed" or a newly typed Personal job)
export function packJobOf(list, v) {
  if (v.unlisted) return null;
  if (v.mode === 'Personal' && ['', 'personal'].includes(lc(v.job_name))) return standingJob(list);
  return list.find((j) => j.mode === v.mode && ((v.job_id !== '' && j.job_id === v.job_id)
    || (lc(j.name) === lc(v.job_name) && (v.mode === 'Personal' || lc(j.client) === lc(v.client))))) || null;
}

// The sub-location pick list of a job: the pack's, plus those used on this phone for the same job
export async function subLocations(visit) {
  const job = packJobOf(await jobs(), visit);
  const key = jobKey(visit);
  const ids = new Set((await db.visits.toArray()).filter((v) => jobKey(v) === key).map((v) => v.visit_uuid));
  const own = [
    ...(await db.records.where('visit_uuid').anyOf([...ids]).toArray()).map((r) => r.sub_location),
    ...(await db.entries.where('visit_uuid').anyOf([...ids]).toArray()).map((e) => e.sub_location),
    ...((await getKV('sub_history', {}))[key] || []),
  ];
  const out = new Map();
  for (const s of [...(job?.sub_locations || []), ...own]) if (s && !out.has(lc(s))) out.set(lc(s), s);
  return [...out.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

// A typed sub-location: the listed spelling if it is one; a new one is used only when confirmed (else null)
export async function confirmSub(visit, text) {
  const t = String(text ?? '').trim();
  if (!t) return '';
  const hit = (await subLocations(visit)).find((s) => lc(s) === lc(t));
  if (hit) return hit;
  return window.confirm(`"${t}" is not on this job's list. Add it as a new sub-location?`) ? t : null;
}
