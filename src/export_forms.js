// Sample points, traps and emptyings in the export: forms/<id>_v1.csv, the sample repeat file,
// form_definitions/<id>_v1.json and the points.geojson features (file format doc 85, section 3b).
import { strToU8 } from 'fflate';
import { csv } from './exporter.js';
import { formCols, repeatCols, definition, FORM_IDS, VERSION } from './forms_builtin.js';
import { labelOf } from './entries.js';
import { potLabel, CONDITIONS, isTrapMethod, shortName } from './sampling.js';


const names = (photos, uuid) => (photos.get(uuid) || []).sort((a, b) => a.seq - b.seq).map((p) => p.file_name).join('; ');

// sel: { ents, rows, allEntries, allVisits }; photosOf: owner uuid -> every photo of it; lists: the phone pack's lists
export function formFiles(sel, photosOf, lists) {
  const visitBy = new Map(sel.allVisits.map((v) => [v.visit_uuid, v]));
  const parentOf = new Map(sel.allEntries.map((e) => [e.entry_uuid, e]));
  const files = {}, forms = [], geo = [];
  const trapTypes = (lists.method || []).filter(isTrapMethod);
  const defLists = { method: lists.method || [], trap_type: trapTypes, condition: CONDITIONS };
  for (const id of FORM_IDS) {
    const ents = sel.ents.filter((e) => e.form_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.entry_ref.localeCompare(b.entry_ref));
    const rows = id === 'sample_point' ? sel.rows.filter((r) => parentOf.get(r.parent_uuid)?.form_id === id) : [];
    if (!ents.length && !rows.length) continue;
    if (ents.length) {
      files[`forms/${id}_v${VERSION}.csv`] = csv(formCols(id), ents.map((e) => {
        const v = visitBy.get(e.visit_uuid) || {};
        return { ...e, device: v.device || e.device, project_name: v.project_name, client: v.client, site_name: v.site_name, date: v.date, trap_name: '',
          photo: names(photosOf, e.entry_uuid) };
      }));
      for (const e of ents) {
        if (e.lat !== '' && e.lat != null) {
          geo.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [e.lon, e.lat] }, properties: { kind: id, ref: e.entry_ref, name: labelOf(e), grid_ref: e.grid_ref } });
        }
      }
    }
    if (rows.length) {
      files[`forms/${id}_v${VERSION}__sample.csv`] = csv(repeatCols(id), rows.sort((a, b) => a.parent_uuid.localeCompare(b.parent_uuid) || a.row_number - b.row_number).map((r) => {
        const date = visitBy.get(parentOf.get(r.parent_uuid)?.visit_uuid)?.date || '';
        return { ...r, method_short: shortName(r.method), pot_label: potLabel(date, r.label), photo: '' };
      }));
    }
    files[`form_definitions/${id}_v${VERSION}.json`] = strToU8(JSON.stringify(definition(id, defLists), null, 2));
    forms.push({ form_id: id, version: VERSION });
  }
  return { files, forms, geo };
}
