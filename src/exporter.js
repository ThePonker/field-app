// Builds the export package in the version-1 format (project doc 85) from what is new or changed
// since the last export (or one whole visit again), and marks things exported once they have left.
import { zipSync, strToU8 } from 'fflate';
import { db, getKV, setKV, recordResult } from './db.js';
import { isChanged } from './store.js';
import { localStamp, offsetStamp, fileStamp } from './util.js';
import { formFiles } from './export_forms.js';
import { settlePending } from './locate.js';

const RECORD_COLS = ['record_uuid', 'record_ref', 'visit_uuid', 'device', 'mode', 'project_name', 'client',
  'site_name', 'date', 'time', 'species_name', 'species_tvk', 'common_name', 'order_name', 'family', 'taxon_rank',
  'unidentified', 'unidentified_note', 'quantity', 'sex', 'stage', 'method', 'certainty', 'sub_location',
  'trap_number', 'trap_entry_uuid', 'grid_ref', 'gridref_precision_m', 'gridref_source', 'lat', 'lon',
  'gps_accuracy_m', 'vice_county', 'vc_number', 'recorder', 'determiner', 'comment', 'keep_flag', 'photo_files',
  'created_at', 'updated_at'];
const VISIT_COLS = ['visit_uuid', 'visit_ref', 'device', 'mode', 'job_id', 'job_name', 'project_name', 'client', 'embargo_until',
  'site_name', 'site_gridref', 'date', 'start_time', 'end_time', 'recorder', 'notes', 'created_at', 'updated_at', 'weather_temp_start',
  'weather_wind_start', 'weather_cloud_start', 'weather_temp_end', 'weather_wind_end', 'weather_cloud_end', 'weather_notes', 'job_visit_number'];

// Personal visits have no weather
const visitRow = (v) => (v.mode === 'Commercial' ? v : { ...v, ...Object.fromEntries(VISIT_COLS.filter((c) => c.startsWith('weather_')).map((c) => [c, ''])) });
const PHOTO_COLS = ['photo_uuid', 'file_name', 'owner_type', 'owner_uuid', 'question_name', 'taken_at', 'lat', 'lon'];
const DELETION_COLS = ['item_uuid', 'item_type', 'item_ref', 'deleted_at'];
export const COLUMNS = { records: RECORD_COLS, visits: VISIT_COLS, photos: PHOTO_COLS, deletions: DELETION_COLS };

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(cols, rows) {
  const lines = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))];
  return new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(lines.join('\r\n') + '\r\n')]);
}

const asLocal = (t) => (/Z$|\.\d+/.test(t || '') ? localStamp(new Date(t)) : t || '');   // stage-1 photos had UTC stamps

// What would go: scope null = everything new or changed since the last export; otherwise { visit: uuid }.
// Records, entries (points, traps, emptyings) and rows (samples) follow the same rules.
export async function select(scope = null) {
  const allVisits = await db.visits.toArray(), allRecs = await db.records.toArray(), allPhotos = await db.photos.toArray();
  const allEntries = await db.entries.toArray(), allRows = await db.rows.toArray();
  const rowVisit = new Map(allEntries.map((e) => [e.entry_uuid, e.visit_uuid]));
  let recs, ents, rows, photos, deletions, visitIds;
  if (scope?.visit) {
    recs = allRecs.filter((r) => r.visit_uuid === scope.visit);
    ents = allEntries.filter((e) => e.visit_uuid === scope.visit);
    rows = allRows.filter((r) => rowVisit.get(r.parent_uuid) === scope.visit);
    const ids = new Set([...recs.map((r) => r.record_uuid), ...ents.map((e) => e.entry_uuid), ...rows.map((r) => r.row_uuid)]);
    photos = allPhotos.filter((p) => ids.has(p.owner_uuid));
    deletions = [];
    visitIds = new Set([scope.visit]);
  } else {
    photos = allPhotos.filter((p) => p.exported_at == null);
    const owners = new Set(photos.map((p) => p.owner_uuid));
    recs = allRecs.filter((r) => isChanged(r) || owners.has(r.record_uuid));
    ents = allEntries.filter((e) => isChanged(e) || owners.has(e.entry_uuid));
    rows = allRows.filter((r) => isChanged(r) || owners.has(r.row_uuid));
    deletions = (await db.deletions.toArray()).filter((d) => d.exported_at == null);
    visitIds = new Set([...allVisits.filter(isChanged).map((v) => v.visit_uuid), ...recs.map((r) => r.visit_uuid), ...ents.map((e) => e.visit_uuid),
      ...rows.map((r) => rowVisit.get(r.parent_uuid))]);
  }
  const visits = allVisits.filter((v) => visitIds.has(v.visit_uuid));
  return { visits, recs, ents, rows, photos, deletions, allPhotos, allEntries, allVisits };
}

export const isEmpty = (s) => !s.visits.length && !s.recs.length && !s.ents.length && !s.rows.length && !s.photos.length && !s.deletions.length;

// Build the package as a set of named files.
export async function buildFiles(scope = null) {
  await settlePending(true);
  const device = await getKV('device', 'W');
  const sel = await select(scope);
  const { visits, recs, photos, deletions } = sel;
  const visitBy = new Map(visits.map((v) => [v.visit_uuid, v]));
  const recBy = new Map(recs.map((r) => [r.record_uuid, r]));
  const photosOf = new Map();                                   // every photo of a record, for photo_files
  for (const p of sel.allPhotos) photosOf.set(p.owner_uuid, [...(photosOf.get(p.owner_uuid) || []), p]);
  const now = new Date();
  const files = {};
  const entBy = new Map(sel.allEntries.map((e) => [e.entry_uuid, e]));
  const rowBy = new Map(sel.rows.map((r) => [r.row_uuid, entBy.get(r.parent_uuid)]));
  const placeOf = (p) => recBy.get(p.owner_uuid) || entBy.get(p.owner_uuid) || rowBy.get(p.owner_uuid);
  const photoRows = photos.map((p) => ({ photo_uuid: p.uuid, file_name: p.file_name, owner_type: p.owner_type || 'record', owner_uuid: p.owner_uuid,
    question_name: p.owner_type && p.owner_type !== 'record' ? 'photo' : '', taken_at: asLocal(p.taken_at),
    lat: p.gallery ? p.lat : placeOf(p)?.lat, lon: p.gallery ? p.lon : placeOf(p)?.lon }));
  for (const p of photos) files[`photos/${p.file_name}`] = new Uint8Array(await p.blob.arrayBuffer());
  const recRows = recs.sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => {
    const v = visitBy.get(r.visit_uuid) || {};
    const own = (photosOf.get(r.record_uuid) || []).sort((a, b) => a.seq - b.seq);
    return { ...r, device: v.device || r.device, mode: v.mode, project_name: v.project_name, client: v.client,
      site_name: v.site_name, date: v.date, certainty: '', trap_number: '', trap_entry_uuid: '', keep_flag: '', vice_county: '', vc_number: '', photo_files: own.map((p) => p.file_name).join('; ') };
  });
  const scopeText = scope?.visit ? `re-export of visit ${visitBy.get(scope.visit)?.visit_ref}` : 'since last export';
  const lists = JSON.parse((await getKV('pack_lists.json')) || '{}');
  const forms = formFiles(sel, photosOf, lists);
  Object.assign(files, forms.files);
  const counts = { visits: visits.length, records: recs.length, form_entries: sel.ents.length, repeat_rows: sel.rows.length, photos: photoRows.length, deletions: deletions.length };
  const manifest = { format: 'excursio-export', format_version: 1, app_version: __APP_VERSION__, device,
    export_uuid: crypto.randomUUID(), exported_at: offsetStamp(now), scope: scopeText,
    uksi_pack_date: (await getKV('pack_manifest'))?.uksi_db_date || '', forms: forms.forms, counts };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  files['visits.csv'] = csv(VISIT_COLS, visits.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(visitRow));
  files['records.csv'] = csv(RECORD_COLS, recRows);
  files['photos.csv'] = csv(PHOTO_COLS, photoRows);
  if (deletions.length) files['deletions.csv'] = csv(DELETION_COLS, deletions);
  files['points.geojson'] = strToU8(JSON.stringify({ type: 'FeatureCollection', features: [...recRows
    .filter((r) => r.lat !== '' && r.lat != null).map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
      properties: { kind: 'record', ref: r.record_ref, name: r.species_name, grid_ref: r.grid_ref } })), ...forms.geo] }));
  return { name: `Excursio_${device}_${fileStamp(now)}.zip`, files, counts, scope: scopeText, builtAt: now.getTime(),
    marks: { visits: visits.map((v) => v.visit_uuid), records: recs.map((r) => r.record_uuid), entries: sel.ents.map((e) => e.entry_uuid), rows: sel.rows.map((r) => r.row_uuid),
      photos: photos.map((p) => p.uuid), deletions: deletions.map((d) => d.item_uuid) } };
}

// Mark what was exported (called only when the share or download has gone through).
export async function markExported(b) {
  const at = b.builtAt;
  await db.visits.where('visit_uuid').anyOf(b.marks.visits).modify({ exported_at: at });
  await db.records.where('record_uuid').anyOf(b.marks.records).modify({ exported_at: at });
  await db.entries.where('entry_uuid').anyOf(b.marks.entries).modify({ exported_at: at });
  await db.rows.where('row_uuid').anyOf(b.marks.rows).modify({ exported_at: at });
  await db.photos.where('uuid').anyOf(b.marks.photos).modify({ exported_at: at });
  await db.deletions.where('item_uuid').anyOf(b.marks.deletions).modify({ exported_at: at });
  await setKV('last_exported', new Date(at).toISOString());
  await setKV('clear_offer', true);
}

// Route B: share the files one by one (Chrome will not share a zip; JSON goes as .txt).
export async function routeB(b, log) {
  const base = b.name.replace('.zip', '');
  const shareFiles = Object.entries(b.files).map(([path, bytes]) => {
    let fname = `${base}__${path.replace(/\//g, '__')}`;
    if (fname.endsWith('.json') || fname.endsWith('.geojson')) fname += '.txt';
    const type = fname.endsWith('.jpg') ? 'image/jpeg' : fname.endsWith('.csv') ? 'text/csv' : 'text/plain';
    return new File([bytes], fname, { type });
  });
  if (!navigator.canShare?.({ files: shareFiles })) {
    await recordResult('export route B', false, 'canShare refused these files');
    log('This phone will not share these files. Use Download instead.');
    return false;
  }
  try {
    await navigator.share({ files: shareFiles, title: base });
  } catch (e) {
    await recordResult('export route B', false, `${e.name}: ${e.message}`);
    log(e.name === 'AbortError' ? 'Share cancelled. Nothing was marked as exported.' : `Share failed: ${e.name}. Nothing was marked as exported.`);
    return false;
  }
  await markExported(b);
  await recordResult('export route B', true, `${shareFiles.length} files shared`);
  log(`Shared ${shareFiles.length} files. Check they arrived in OneDrive.`);
  return true;
}

// Route C: plain download of the zip (always works; then upload it in the OneDrive app).
export async function routeC(b, log) {
  const zip = zipSync(b.files, { level: 6 });
  const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: b.name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  await markExported(b);
  await recordResult('export route C', true, `${b.name}, ${(zip.length / 1e6).toFixed(2)} MB downloaded`);
  log(`Downloaded ${b.name}. Upload it from Downloads in the OneDrive app.`);
  return true;
}
