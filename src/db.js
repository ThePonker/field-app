// Storage: IndexedDB through Dexie (records, photos, settings, packs) + the browser's private
// file space (OPFS) for big map packs. Everything is saved as it happens.
import Dexie from 'dexie';

export const db = new Dexie('field_app');
db.version(1).stores({
  kv: 'key',                       // settings and small state
  records: 'record_uuid, created_at', // stage-1 test records
  photos: 'uuid, owner_uuid',      // resized JPEG blobs
  results: 'test',                 // stage-1 test results, shown on Status and exported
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

// Next readable reference with the device letter: W-0001 (records), W-V0001 (visits)
export async function nextRef(kind) {
  const letter = await getKV('device', 'W');
  const key = `counter_${kind}`;
  const n = (await getKV(key, 0)) + 1;
  await setKV(key, n);
  const prefix = kind === 'visit' ? 'V' : kind === 'entry' ? 'F' : '';
  return `${letter}-${prefix}${String(n).padStart(4, '0')}`;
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
