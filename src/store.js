// Data operations for visits, records, photos and deletions, including the export tracking:
//  - every visit, record and photo has exported_at (ms, null until exported) and updated_at
//    (file-format time stamp) with mod (ms) beside it, so "changed since export" is mod > exported_at;
//  - deleting something that was exported leaves a deletions row for the next export;
//  - "clear" removes things from the phone only, with no deletions rows.
import { db, getKV, setKV, nextRef, uuid, listMapPacks } from './db.js';
import { localStamp, todayISO, hhmm, safeName } from './util.js';
import { noteCleared, noteTrap } from './trips.js';
import { touch, isChanged, tomb, removePhoto } from './track.js';
import * as entries from './entries.js';

export { touch, isChanged };

// ---------------------------------------------------------------- visits
export async function openVisit() {
  const id = await getKV('open_visit');
  return id ? (await db.visits.get(id)) || null : null;
}
export const setOpenVisit = (id) => setKV('open_visit', id);

const VISIT_FIELDS = ['mode', 'job_id', 'job_name', 'project_name', 'client', 'embargo_until', 'unlisted', 'site_name', 'site_gridref', 'date',
  'start_time', 'recorder', 'notes', 'job_visit_number', 'weather_temp_start', 'weather_wind_start', 'weather_cloud_start', 'weather_temp_end',
  'weather_wind_end', 'weather_cloud_end', 'weather_notes'];

// The locks (grid ref and the chips) never carry into a new visit
const clearLocks = () => db.kv.filter((r) => /^(gridlock|fieldlocks)_/.test(r.key)).delete();

export async function createVisit(f) {
  await clearLocks();
  const v = { visit_uuid: uuid(), visit_ref: await nextRef('visit'), device: await getKV('device', 'W'),
    end_time: '', created_at: localStamp(), exported_at: null };
  for (const k of VISIT_FIELDS) v[k] = f[k] ?? '';
  v.date ||= todayISO();
  v.start_time ||= hhmm();
  v.job_visit_number ||= 1;
  await db.visits.put(touch(v));
  await setOpenVisit(v.visit_uuid);
  return v;
}

// Changes only the fields given. The recorder follows on to the records that had the old one.
export async function updateVisit(id, f) {
  const v = await db.visits.get(id);
  const before = v.recorder;
  for (const k of [...VISIT_FIELDS, 'end_time']) if (f[k] !== undefined) v[k] = f[k];
  await db.visits.put(touch(v));
  if (f.recorder !== undefined && f.recorder !== before) {
    for (const r of await db.records.where('visit_uuid').equals(id).toArray()) {
      if (r.recorder !== before) continue;
      r.recorder = f.recorder;
      if (r.determiner === before) r.determiner = f.recorder;
      await db.records.put(touch(r));
    }
  }
  for (const t of await entries.trapsSetIn(id)) await noteTrap(v, t);
  return v;
}

export async function endVisit(id, f = {}) {
  await updateVisit(id, { ...f, end_time: f.end_time || hhmm() });
  if ((await getKV('open_visit')) === id) await setOpenVisit(null);
  await db.kv.bulkDelete([`gridlock_${id}`, `fieldlocks_${id}`]);
}

// Records may only join a visit on its own day (a later day never joins an earlier visit)
export const takesRecords = (v) => v.date === todayISO() || String(v.created_at).slice(0, 10) === todayISO();

// Everything stored under a visit: records, entries (points, traps, emptyings) and a point's rows (samples)
async function visitItems(id) {
  const recs = await db.records.where('visit_uuid').equals(id).toArray();
  const ents = await db.entries.where('visit_uuid').equals(id).toArray();
  const rows = [];
  for (const e of ents) rows.push(...(await db.rows.where('parent_uuid').equals(e.entry_uuid).toArray()));
  return { recs, ents, rows };
}

export async function visitCounts(id) {
  const { recs, ents, rows } = await visitItems(id);
  let photos = 0;
  for (const o of [...recs.map((r) => r.record_uuid), ...ents.map((e) => e.entry_uuid), ...rows.map((r) => r.row_uuid)]) {
    photos += await db.photos.where('owner_uuid').equals(o).count();
  }
  const n = (f) => ents.filter((e) => e.form_id === f).length;
  return { records: recs.length, photos, points: n(entries.POINT), samples: rows.length, traps: n(entries.TRAP), emptyings: n(entries.EMPTYING),
    entries: ents.length };
}

// Is everything in this visit exported and unchanged since?
export async function visitExported(v) {
  if (isChanged(v)) return false;
  const { recs, ents, rows } = await visitItems(v.visit_uuid);
  for (const o of [...recs.map((r) => [r, r.record_uuid]), ...ents.map((e) => [e, e.entry_uuid]), ...rows.map((r) => [r, r.row_uuid])]) {
    if (isChanged(o[0])) return false;
    if ((await db.photos.where('owner_uuid').equals(o[1]).toArray()).some((p) => p.exported_at == null)) return false;
  }
  return true;
}

// ---------------------------------------------------------------- records
export async function saveRecord(rec) {
  if (!rec.created_at) rec.created_at = localStamp();
  if (rec.exported_at === undefined) rec.exported_at = null;
  await db.records.put(touch(rec));
  return rec;
}

export async function newRecordBase(visit) {
  const now = new Date();
  return { record_uuid: uuid(), record_ref: await nextRef('record'), visit_uuid: visit.visit_uuid, device: visit.device,
    time: hhmm(now), trap_entry_uuid: '', trap_number: '', keep_flag: '', vice_county: '', vc_number: '', photo_seq: 0, exported_at: null };
}

// ---------------------------------------------------------------- photos
// The owner of a photo is a record, an entry (point, trap, emptying) or a row (sample); the file name
// uses the record ref, or the entry / sample label.
async function findOwner(id) {
  const rec = await db.records.get(id);
  if (rec) return { o: rec, type: 'record', table: db.records, name: rec.record_ref, visit_uuid: rec.visit_uuid, lat: rec.lat, lon: rec.lon };
  const ent = await db.entries.get(id);
  if (ent) return { o: ent, type: 'form_entry', table: db.entries, name: ent.entry_ref, visit_uuid: ent.visit_uuid, lat: ent.lat, lon: ent.lon };
  const row = await db.rows.get(id);
  if (!row) return null;
  const parent = await db.entries.get(row.parent_uuid);
  return { o: row, type: 'repeat_row', table: db.rows, name: row.label, visit_uuid: parent?.visit_uuid, lat: parent?.lat, lon: parent?.lon };
}

export async function addPhoto(ownerUuid, photo) {
  return db.transaction('rw', [db.records, db.entries, db.rows, db.visits, db.photos], async () => {
    const f = await findOwner(ownerUuid);
    if (!f) return null;
    const v = await db.visits.get(f.visit_uuid);
    const n = (f.o.photo_seq || 0) + 1;
    f.o.photo_seq = n;
    // a gallery picture keeps its own time and position (from the picture); a camera photo takes the item's
    const p = { ...photo, uuid: uuid(), owner_uuid: ownerUuid, owner_type: f.type, seq: n, exported_at: null,
      taken_at: photo.taken_at || localStamp(), lat: photo.gallery ? photo.lat ?? '' : f.lat, lon: photo.gallery ? photo.lon ?? '' : f.lon,
      file_name: `${v?.date || todayISO()}_${safeName(v?.site_name)}_${f.name}_${n}.jpg` };
    await db.photos.put(p);
    await f.table.put(touch(f.o));
    return p;
  });
}

export const recordPhotos = async (recUuid) => (await db.photos.where('owner_uuid').equals(recUuid).toArray()).sort((a, b) => a.seq - b.seq);

// ---------------------------------------------------------------- deletions (the phone's own deletes)
async function removeRecord(r, tombs) {
  for (const p of await db.photos.where('owner_uuid').equals(r.record_uuid).toArray()) await removePhoto(p, tombs);
  if (r.exported_at != null) tombs.push(tomb(r.record_uuid, 'record', r.record_ref));
  await db.records.delete(r.record_uuid);
}

export function deletePhoto(photoUuid) {
  return db.transaction('rw', [db.records, db.entries, db.rows, db.photos, db.deletions], async () => {
    const p = await db.photos.get(photoUuid);
    if (!p) return;
    const tombs = [];
    await removePhoto(p, tombs);
    const f = await findOwner(p.owner_uuid);
    if (f) await f.table.put(touch(f.o));
    await db.deletions.bulkPut(tombs);
  });
}

export function deleteRecord(recUuid) {
  return db.transaction('rw', db.records, db.photos, db.deletions, async () => {
    const r = await db.records.get(recUuid);
    const tombs = [];
    if (r) await removeRecord(r, tombs);
    await db.deletions.bulkPut(tombs);
  });
}

export async function deleteRecords(visitUuid) {
  for (const r of await db.records.where('visit_uuid').equals(visitUuid).toArray()) await deleteRecord(r.record_uuid);
}

export function deleteVisit(id) {
  return db.transaction('rw', [db.visits, db.records, db.entries, db.rows, db.photos, db.deletions, db.kv], async () => {
    const v = await db.visits.get(id);
    if (!v) return;
    const tombs = [];
    for (const r of await db.records.where('visit_uuid').equals(id).toArray()) await removeRecord(r, tombs);
    for (const e of await db.entries.where('visit_uuid').equals(id).toArray()) await entries.removeEntry(e, tombs);
    if (v.exported_at != null) tombs.push(tomb(v.visit_uuid, 'visit', v.visit_ref));
    await db.visits.delete(id);
    await db.deletions.bulkPut(tombs);
    if ((await db.kv.get('open_visit'))?.value === id) await db.kv.put({ key: 'open_visit', value: null });
  });
}

// ---------------------------------------------------------------- clearing from the phone (no deletions rows)
async function wipeVisits(ids) {
  await db.transaction('rw', [db.visits, db.records, db.entries, db.rows, db.photos, db.kv], async () => {
    for (const id of ids) {
      const { recs, ents, rows } = await visitItems(id);
      for (const o of [...recs.map((r) => r.record_uuid), ...ents.map((e) => e.entry_uuid), ...rows.map((r) => r.row_uuid)]) {
        await db.photos.where('owner_uuid').equals(o).delete();
      }
      await db.rows.bulkDelete(rows.map((r) => r.row_uuid));
      await db.entries.bulkDelete(ents.map((e) => e.entry_uuid));
      await db.records.where('visit_uuid').equals(id).delete();
      await db.visits.delete(id);
      await db.kv.bulkDelete([`gridlock_${id}`, `fieldlocks_${id}`]);
      if ((await db.kv.get('open_visit'))?.value === id) await db.kv.put({ key: 'open_visit', value: null });
    }
  });
}

// A Personal visit opened from the Record tab and left with nothing in it (no site name, no records,
// sample points or traps, never exported) is dropped: on app start, the Visits and Export screens and End visit.
export async function isEmptyRecordTabVisit(v) {
  if (!v || v.mode !== 'Personal' || v.site_name || v.exported_at != null) return false;
  const c = await visitCounts(v.visit_uuid);
  return !c.records && !c.entries;
}
export async function dropEmptyVisits() {
  const drop = [];
  for (const v of await db.visits.toArray()) if (await isEmptyRecordTabVisit(v)) drop.push(v);
  if (!drop.length) return 0;
  await wipeVisits(drop.map((v) => v.visit_uuid));
  // Hand back the visit numbers they took when they were the last ones issued, so refs stay without gaps
  const nums = new Set(drop.map((v) => Number(String(v.visit_ref).split('V')[1]) || 0));
  let n = await getKV('counter_visit', 0);
  while (n > 0 && nums.has(n)) n -= 1;
  await setKV('counter_visit', n);
  return drop.length;
}

// Visits fully exported and unchanged since (the one being recorded in is never offered).
// A visit that set a trap still out is not offered either: it is listed in `kept`.
export async function clearableVisits() {
  const open = await getKV('open_visit');
  const offer = [], kept = [];
  for (const v of await db.visits.orderBy('created_at').reverse().toArray()) {
    if (v.visit_uuid === open || !(await visitExported(v))) continue;
    const c = { visit: v, ...(await visitCounts(v.visit_uuid)) };
    (await entries.keepsTraps(v.visit_uuid) ? kept : offer).push(c);
  }
  return { offer, kept };
}

export async function clearExported(ids) {
  await noteCleared(ids);
  await wipeVisits(ids);
  await db.deletions.filter((d) => d.exported_at != null).delete();   // exported deletions need no keeping
}

// ---------------------------------------------------------------- old test data (recorded on 0.2 / 0.3)
export async function oldData() {
  const visits = await db.visits.filter((v) => v.old || v.visit_ref === 'TEST').toArray();
  const t = { visits: visits.length, records: 0, points: 0, samples: 0, traps: 0, emptyings: 0, photos: 0, ids: visits.map((v) => v.visit_uuid) };
  for (const v of visits) {
    const c = await visitCounts(v.visit_uuid);
    for (const k of ['records', 'points', 'samples', 'traps', 'emptyings', 'photos']) t[k] += c[k];
  }
  t.results = await db.results.count();
  t.deletions = await db.deletions.filter((d) => d.old).count();
  return t;
}

export async function clearTestData() {
  await wipeVisits((await oldData()).ids);
  await db.deletions.filter((d) => d.old).delete();
  await db.results.clear();
  await db.kv.bulkDelete(['test_visit', 'old_data', 'trap_max', 'usual_methods', 'last_stage', 'last_method', 'last_recorder', 'wait_for_8', 'show_site', 'clear_offer']);
}

// ---------------------------------------------------------------- what is waiting to be exported
export async function pending() {
  const visits = (await db.visits.toArray()).filter(isChanged).length;
  const records = (await db.records.toArray()).filter(isChanged).length;
  const photos = (await db.photos.toArray()).filter((p) => p.exported_at == null).length;
  const deletions = (await db.deletions.toArray()).filter((d) => d.exported_at == null).length;
  const ents = (await db.entries.toArray()).filter(isChanged).length;
  const rows = (await db.rows.toArray()).filter(isChanged).length;
  return { visits, records, photos, deletions, entries: ents, rows };
}

export async function storageBreakdown() {
  const recs = await db.records.toArray(), visits = await db.visits.toArray();
  let photoBytes = 0, photoCount = 0;
  await db.photos.each((p) => { photoBytes += p.blob?.size || 0; photoCount++; });
  const maps = await listMapPacks();
  const packText = ((await getKV('pack_species.json')) || '').length;
  return { records: recs.length, visits: visits.length, recordBytes: JSON.stringify(recs).length + JSON.stringify(visits).length,
    photos: photoCount, photoBytes, mapBytes: maps.reduce((a, m) => a + m.size, 0), mapCount: maps.length, packBytes: packText };
}
