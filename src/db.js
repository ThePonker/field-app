// Storage: IndexedDB through Dexie (records, photos, settings, packs) + the browser's private
// file space (OPFS) for big map packs. Everything is saved as it happens.
import Dexie from 'dexie';

export const db = new Dexie('field_app');
db.version(1).stores({
  kv: 'key',                       // settings and small state
  records: 'record_uuid, created_at', // stage-1 test records
  photos: 'uuid, owner_uuid',      // resized JPEG blobs
  results: 'test',                 // phone-check results
});
// Version 2 (stage 2): visits, deletions, and export tracking (exported_at, updated_at, mod).
// exported_at = when it last went into an export (ms, null if never); mod = last change (ms).
db.version(2).stores({
  kv: 'key',
  visits: 'visit_uuid, created_at',
  deletions: 'item_uuid',
  records: 'record_uuid, created_at, visit_uuid',
  photos: 'uuid, owner_uuid',
  results: 'test',
}).upgrade(async (tx) => {
  const now = Date.now();
  const visits = tx.table('visits'), records = tx.table('records'), photos = tx.table('photos');
  const refs = new Map(), site = new Map(), seq = new Map();
  for (const r of await records.toArray()) {
    const v = r._visit || {};
    if (!(await visits.get(r.visit_uuid))) {       // the stage-1 test visit becomes a visit with ref TEST
      await visits.put({ visit_uuid: r.visit_uuid, visit_ref: 'TEST', device: r.device || 'W', mode: 'Personal', job_name: '',
        project_name: '', client: '', embargo_until: '', site_name: v.site_name || r.site_name || 'Stage 1 test',
        site_gridref: '', date: v.date || r.date || '', start_time: '', end_time: '', recorder: '', notes: 'Stage 1 test data',
        created_at: v.created_at || r.created_at || '', updated_at: v.updated_at || r.updated_at || '', mod: now, exported_at: null });
    }
    refs.set(r.record_uuid, r);
    site.set(r.record_uuid, v.site_name || r.site_name || 'Stage 1 test');
    delete r._visit;
    Object.assign(r, { exported_at: null, mod: now, photo_seq: 0 });
    await records.put(r);
  }
  for (const p of (await photos.toArray()).sort((a, b) => String(a.taken_at).localeCompare(String(b.taken_at)))) {
    const r = refs.get(p.owner_uuid);
    const n = (seq.get(p.owner_uuid) || 0) + 1;
    seq.set(p.owner_uuid, n);
    p.file_name = `${String(p.taken_at || r?.date || '').slice(0, 10)}_${site.get(p.owner_uuid) ? site.get(p.owner_uuid).replace(/[^A-Za-z0-9]+/g, '_') : 'test'}_${r?.record_ref || 'unlinked'}_${n}.jpg`;
    p.exported_at = null;
    p.seq = n;
    await photos.put(p);
    if (r) r.photo_seq = n;
  }
  for (const r of refs.values()) await records.put(r);
});

// Version 3 (stage 3a): sample points, traps and trap emptyings (entries) and the samples of a point (rows).
db.version(3).stores({
  kv: 'key',
  visits: 'visit_uuid, created_at',
  deletions: 'item_uuid',
  records: 'record_uuid, created_at, visit_uuid',
  photos: 'uuid, owner_uuid',
  results: 'test',
  entries: 'entry_uuid, visit_uuid, form_id, created_at, trap_uuid',
  rows: 'row_uuid, parent_uuid',
});

// Version 4 (Excursio 0.4.0): same stores. Anything already on the phone was recorded on 0.2 or 0.3 (test
// data): it is marked old, so it can be offered for clearing (never cleared without a tap), and old visits
// get the new fields. mod is not changed, so nothing is re-exported because of the upgrade.
db.version(4).stores({
  kv: 'key',
  visits: 'visit_uuid, created_at',
  deletions: 'item_uuid',
  records: 'record_uuid, created_at, visit_uuid',
  photos: 'uuid, owner_uuid',
  results: 'test',
  entries: 'entry_uuid, visit_uuid, form_id, created_at, trap_uuid',
  rows: 'row_uuid, parent_uuid',
}).upgrade(async (tx) => {
  let n = 0;
  await tx.table('visits').toCollection().modify((v) => {
    n++;
    Object.assign(v, { old: true, job_id: v.job_id ?? '', job_visit_number: v.job_visit_number || 1 });
  });
  await tx.table('deletions').toCollection().modify((d) => { n++; d.old = true; });
  if (n) await tx.table('kv').put({ key: 'old_data', value: true });
});

export async function getKV(key, fallback = null) {
  const row = await db.kv.get(key);
  return row ? row.value : fallback;
}

export async function setKV(key, value) {
  await db.kv.put({ key, value });
}

export async function recordResult(test, ok, detail = '') {
  await db.results.put({ test, ok, detail, at: new Date().toISOString() });
  document.dispatchEvent(new CustomEvent('results-changed'));
}

export function uuid() {
  return crypto.randomUUID();
}

// Next readable reference with the device letter: W-0001 (records), W-V0001 (visits), W-F0001 (form entries)
export function nextRef(kind) {
  return db.transaction('rw', db.kv, async () => {          // one at a time, so two quick taps never share a number
    const letter = await getKV('device', 'W');
    const key = `counter_${kind}`;
    const n = (await getKV(key, 0)) + 1;
    await setKV(key, n);
    const prefix = kind === 'visit' ? 'V' : kind === 'form' ? 'F' : '';
    return `${letter}-${prefix}${String(n).padStart(4, '0')}`;
  });
}

// ---- private file space (OPFS) for map packs ---------------------------------------------
export async function opfsDir() {
  if (!navigator.storage?.getDirectory) return null;
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('mappacks', { create: true });
}

export async function listMapPacks() {
  const dir = await opfsDir();
  if (!dir) return [];
  const out = [];
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === 'file' && name.endsWith('.pmtiles')) {
      const f = await handle.getFile();
      out.push({ name, size: f.size, file: f });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveMapPack(file, onProgress) {
  const dir = await opfsDir();
  if (!dir) throw new Error('This browser has no private file space (OPFS)');
  const handle = await dir.getFileHandle(file.name, { create: true });
  const writable = await handle.createWritable();
  const reader = file.stream().getReader();
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    await writable.write(value);
    done += value.byteLength;
    onProgress?.(done / file.size);
  }
  await writable.close();
}

export async function removeMapPack(name) {
  const dir = await opfsDir();
  if (dir) await dir.removeEntry(name);
}
