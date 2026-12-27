// Sample points, pots (samples), traps and trap emptyings. Points, traps and emptyings are "entries" (one
// table, form_id tells them apart); a point's pots are "rows". They follow the same export rules as
// records (exported_at / mod / updated_at, deletions rows).
//
// A trap keeps two phone-only fields so it survives clearing old visits: last_emptied (date of its
// latest emptying) and closed (a taken-up emptying exists). They never change mod, so a trap set in an
// older visit is not re-exported just because it was emptied.
import { db, nextRef, uuid } from './db.js';
import { touch, tomb, removePhoto } from './track.js';
import { localStamp, hhmm } from './util.js';
import { trapGroup, notePoint, noteTrap, nextPointNumber } from './trips.js';
import { sampleLabel, shortName } from './sampling.js';

export const POINT = 'sample_point', TRAP = 'trap', EMPTYING = 'trap_emptying';

export async function entryBase(visit, form_id) {
  return { entry_uuid: uuid(), entry_ref: await nextRef('form'), form_id, form_version: 1, visit_uuid: visit.visit_uuid,
    device: visit.device, photo_seq: 0, created_at: localStamp(), exported_at: null };
}
export async function saveEntry(e) { await db.entries.put(touch(e)); return e; }

// What an entry is called on screen
export const labelOf = (e) => (e.form_id === POINT ? `Point ${e.point_number}` : e.form_id === TRAP ? e.trap_label : e.label);

// loc = { gridref, precision, source, lat, lon, acc } or null (no grid ref at all)
export const applyLoc = (e, loc) => Object.assign(e, { grid_ref: loc?.gridref || '', gridref_precision_m: loc?.precision ?? '', gridref_source: loc?.source || '',
  lat: loc?.lat ?? '', lon: loc?.lon ?? '', gps_accuracy_m: loc?.acc ?? '' });
export const placeOf = (e) => (e.grid_ref ? { gridref: e.grid_ref, precision: e.gridref_precision_m, source: e.gridref_source, lat: e.lat, lon: e.lon, acc: e.gps_accuracy_m } : null);

// ---------------------------------------------------------------- queries
export const entriesOf = async (visitUuid, formId) => (await db.entries.where('visit_uuid').equals(visitUuid).toArray()).filter((e) => e.form_id === formId);
export const pointsOf = async (vu) => (await entriesOf(vu, POINT)).sort((a, b) => a.point_number - b.point_number);
export const samplesOf = async (pu) => (await db.rows.where('parent_uuid').equals(pu).toArray()).sort((a, b) => a.row_number - b.row_number);
export const emptyingsOf = async (tu) => (await db.entries.where('trap_uuid').equals(tu).toArray())
  .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
export const trapsSetIn = (visitUuid) => entriesOf(visitUuid, TRAP);

// Traps still out for this visit's job (Personal: site). A taken-up trap is not.
export async function trapsOut(visit) {
  const group = trapGroup(visit);
  const ids = new Set((await db.visits.toArray()).filter((v) => trapGroup(v) === group).map((v) => v.visit_uuid));
  return (await db.entries.where('form_id').equals(TRAP).toArray()).filter((t) => ids.has(t.visit_uuid) && !t.closed);
}
// A visit that set a trap which is still out (it cannot be cleared from the phone)
export async function keepsTraps(visitUuid) { return (await trapsSetIn(visitUuid)).some((t) => !t.closed); }

// ---------------------------------------------------------------- sample points and pots
export async function newPoint(visit) {
  return { ...(await entryBase(visit, POINT)), point_number: await nextPointNumber(visit), sub_location: '', notes: '' };
}
export async function savePoint(visit, p) {
  await saveEntry(p);
  await notePoint(visit, p.point_number);
  return p;
}
// One pot of a method at a point; a second tap of the same method is a second pot with the same label
export async function addPot(visit, point, method) {
  const all = await samplesOf(point.entry_uuid);
  const r = { row_uuid: uuid(), parent_uuid: point.entry_uuid, row_number: all.reduce((m, x) => Math.max(m, x.row_number), 0) + 1,
    method, method_short: shortName(method), sample_number: all.filter((x) => x.method === method).reduce((m, x) => Math.max(m, x.sample_number), 0) + 1,
    label: sampleLabel(visit, point.point_number, method, point.sub_location), time: hhmm(), notes: '', photo_seq: 0, created_at: localStamp(), exported_at: null };
  await db.rows.put(touch(r));
  return r;
}

// ---------------------------------------------------------------- traps
export async function saveTrap(visit, t) {
  await saveEntry(t);
  await noteTrap(visit, t);
  return t;
}

// emptyings keep the trap's phone-only fields in step
export async function syncTrap(trapUuid, merge = false) {
  const t = await db.entries.get(trapUuid);
  if (!t) return;
  const em = await emptyingsOf(trapUuid);
  const last = em.length ? em[em.length - 1].date : '';
  const closed = em.some((e) => e.taken_up === 'yes');
  await db.entries.update(trapUuid, merge
    ? { last_emptied: [t.last_emptied || '', last].sort().pop(), closed: !!t.closed || closed }
    : { last_emptied: last, closed });
}

export async function newEmptying(trap, visit) {
  const e = await entryBase(visit, EMPTYING);
  return Object.assign(applyLoc(e, placeOf(trap)), { trap_uuid: trap.entry_uuid, trap_label: trap.trap_label, trap_type: trap.trap_type,
    sub_location: trap.sub_location || '', set_date: trap.set_date, period_start: trap.last_emptied || trap.set_date, date: visit.date,
    condition: 'OK', cups_recovered: '', taken_up: '', notes: '' });
}
export async function saveEmptying(e, isNew) {
  await saveEntry(e);
  await syncTrap(e.trap_uuid, isNew);
  return e;
}

// ---------------------------------------------------------------- deleting (call inside a transaction on entries, rows, photos, deletions)
export const DELETE_TABLES = () => [db.entries, db.rows, db.photos, db.deletions, db.kv];

async function removeRow(r, tombs) {
  for (const p of await db.photos.where('owner_uuid').equals(r.row_uuid).toArray()) await removePhoto(p, tombs);
  if (r.exported_at != null) tombs.push(tomb(r.row_uuid, 'repeat_row', r.label));
  await db.rows.delete(r.row_uuid);
}

export async function removeEntry(e, tombs) {
  if (e.form_id === POINT) for (const r of await samplesOf(e.entry_uuid)) await removeRow(r, tombs);
  if (e.form_id === TRAP) for (const m of await emptyingsOf(e.entry_uuid)) await removeEntry(m, tombs);
  for (const p of await db.photos.where('owner_uuid').equals(e.entry_uuid).toArray()) await removePhoto(p, tombs);
  if (e.exported_at != null) tombs.push(tomb(e.entry_uuid, 'form_entry', e.entry_ref));
  await db.entries.delete(e.entry_uuid);
}

export const deleteEntry = (uuidToDelete) => db.transaction('rw', DELETE_TABLES(), async () => {
  const e = await db.entries.get(uuidToDelete);
  if (!e) return;
  const tombs = [];
  await removeEntry(e, tombs);
  if (e.form_id === EMPTYING) await syncTrap(e.trap_uuid);
  await db.deletions.bulkPut(tombs);
});

export const deleteSample = (rowUuid) => db.transaction('rw', DELETE_TABLES(), async () => {
  const r = await db.rows.get(rowUuid);
  if (!r) return;
  const tombs = [];
  await removeRow(r, tombs);
  await db.deletions.bulkPut(tombs);
});
