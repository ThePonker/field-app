// Export in the version-1 format (project doc 85), and the three routes to OneDrive tested in
// stage 1: A save straight into a folder, B share the files one by one, C save the zip to
// Downloads. Stage 1 exports only the test records; the full export comes with stage 2.
import { zipSync, strToU8 } from 'fflate';
import { db, getKV, setKV, recordResult } from './db.js';

const RECORD_COLS = ['record_uuid', 'record_ref', 'visit_uuid', 'device', 'mode', 'project_name', 'client',
  'site_name', 'date', 'time', 'species_name', 'species_tvk', 'common_name', 'order_name', 'family', 'taxon_rank',
  'unidentified', 'unidentified_note', 'quantity', 'sex', 'stage', 'method', 'certainty', 'sub_location',
  'trap_number', 'trap_entry_uuid', 'grid_ref', 'gridref_precision_m', 'gridref_source', 'lat', 'lon',
  'gps_accuracy_m', 'vice_county', 'vc_number', 'recorder', 'determiner', 'comment', 'keep_flag', 'photo_files',
  'created_at', 'updated_at'];
const VISIT_COLS = ['visit_uuid', 'visit_ref', 'device', 'mode', 'job_name', 'project_name', 'client', 'embargo_until',
  'site_name', 'site_gridref', 'date', 'start_time', 'end_time', 'recorder', 'notes', 'created_at', 'updated_at'];
const PHOTO_COLS = ['photo_uuid', 'file_name', 'owner_type', 'owner_uuid', 'question_name', 'taken_at', 'lat', 'lon'];

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(cols, rows) {
  const lines = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))];
  return new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(lines.join('\r\n') + '\r\n')]);
}

const pad = (n) => String(n).padStart(2, '0');
function localStamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    + `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

// Build the export as a set of named files (used by all three routes).
export async function buildFiles() {
  const device = await getKV('device', 'W');
  const records = await db.records.orderBy('created_at').toArray();
  const photos = await db.photos.toArray();
  const now = new Date();
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const visits = new Map();
  for (const r of records) if (!visits.has(r.visit_uuid)) visits.set(r.visit_uuid, r._visit);
  const files = {};
  const photoRows = [];
  for (const p of photos) {
    const owner = records.find((r) => r.record_uuid === p.owner_uuid);
    const name = `${(p.taken_at || '').slice(0, 10)}_test_${owner?.record_ref || 'unlinked'}_${p.uuid.slice(0, 6)}.jpg`;
    files[`photos/${name}`] = new Uint8Array(await p.blob.arrayBuffer());
    photoRows.push({ photo_uuid: p.uuid, file_name: name, owner_type: 'record', owner_uuid: p.owner_uuid,
      question_name: '', taken_at: p.taken_at, lat: owner?.lat, lon: owner?.lon });
    if (owner) owner.photo_files = owner.photo_files ? `${owner.photo_files}; ${name}` : name;
  }
  const manifest = { format: 'flauna-field-export', format_version: 1, app_version: __APP_VERSION__, device,
    export_uuid: crypto.randomUUID(), exported_at: localStamp(now), scope: 'stage-1 test records',
    uksi_pack_date: (await getKV('pack_manifest'))?.uksi_db_date || '', forms: [],
    counts: { visits: visits.size, records: records.length, form_entries: 0, repeat_rows: 0,
      photos: photoRows.length, deletions: 0 } };
  const results = await db.results.toArray();
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  files['visits.csv'] = csv(VISIT_COLS, [...visits.values()]);
  files['records.csv'] = csv(RECORD_COLS, records);
  files['photos.csv'] = csv(PHOTO_COLS, photoRows);
  files['points.geojson'] = strToU8(JSON.stringify({ type: 'FeatureCollection', features: records
    .filter((r) => r.lat).map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
      properties: { kind: 'record', ref: r.record_ref, name: r.species_name, grid_ref: r.grid_ref } })) }));
  files['stage1_test_results.txt'] = strToU8(results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.test}  ${r.detail}  (${r.at})`).join('\r\n'));
  return { name: `Field_${device}_${stamp}.zip`, files, counts: manifest.counts };
}

async function done(route, detail) {
  await setKV('last_exported', new Date().toISOString());
  await recordResult(`export route ${route}`, true, detail);
}

// A: save the zip straight into a folder the user picks (OneDrive, if its provider allows it)
export async function routeA(log) {
  if (!window.showSaveFilePicker) {
    await recordResult('export route A', false, 'showSaveFilePicker not available');
    return log('Route A is not available in this browser.');
  }
  const { name, files } = await buildFiles();
  const zip = zipSync(files, { level: 6 });
  try {
    const handle = await window.showSaveFilePicker({ suggestedName: name,
      types: [{ description: 'Field app export', accept: { 'application/zip': ['.zip'] } }] });
    const w = await handle.createWritable();
    await w.write(new Blob([zip], { type: 'application/zip' }));
    await w.close();
    await done('A', `${name}, ${(zip.length / 1e6).toFixed(2)} MB saved via the file picker`);
    log(`Saved ${name}. Check it arrived in OneDrive on the PC.`);
  } catch (e) {
    await recordResult('export route A', false, `${e.name}: ${e.message}`);
    log(`Route A failed: ${e.name}: ${e.message}`);
  }
}

// B: share the CSVs and photos as separate files (Chrome will not share a zip)
export async function routeB(log) {
  const { name, files } = await buildFiles();
  const base = name.replace('.zip', '');
  const shareFiles = Object.entries(files).map(([path, bytes]) => {
    let fname = `${base}__${path.replace(/\//g, '__')}`;
    if (fname.endsWith('.json') || fname.endsWith('.geojson')) fname += '.txt';    // json is not on Chrome's list
    const type = fname.endsWith('.jpg') ? 'image/jpeg' : fname.endsWith('.csv') ? 'text/csv' : 'text/plain';
    return new File([bytes], fname, { type });
  });
  if (!navigator.canShare?.({ files: shareFiles })) {
    await recordResult('export route B', false, 'canShare refused these files');
    return log('Route B: this phone will not share these files.');
  }
  try {
    await navigator.share({ files: shareFiles, title: base });
    await done('B', `${shareFiles.length} files shared`);
    log(`Shared ${shareFiles.length} files. Check they arrived in OneDrive.`);
  } catch (e) {
    await recordResult('export route B', false, `${e.name}: ${e.message}`);
    log(`Route B failed or was cancelled: ${e.name}`);
  }
}

// C: plain download of the zip (always works; then upload it in the OneDrive app)
export async function routeC(log) {
  const { name, files } = await buildFiles();
  const zip = zipSync(files, { level: 6 });
  const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  await done('C', `${name}, ${(zip.length / 1e6).toFixed(2)} MB downloaded`);
  log(`Downloaded ${name}. Upload it from Downloads in the OneDrive app.`);
}
