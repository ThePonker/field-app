// The built-in forms (file format doc 85, section 3b): columns, order and form definitions.
// [name, type, label, choices list name]
const SRC = ['GPS', 'locked', 'site', 'typed', 'map'];
const FORMS = {
  sample_point: {
    title: 'Sample point',
    own: [['point_number', 'integer', 'Point number'], ['sub_location', 'text', 'Sub-location'], ['gridref_source', 'select_one', 'Grid ref source', 'gridref_source'],
      ['photo', 'photo', 'Photos'], ['notes', 'text', 'Notes']],
    repeat: { name: 'sample', title: 'Samples',
      own: [['method', 'select_one', 'Method', 'method'], ['method_short', 'text', 'Short method name'], ['sample_number', 'integer', 'Sample number'], ['label', 'text', 'Label'],
        ['pot_label', 'text', 'Pot label'], ['time', 'time', 'Time'], ['photo', 'photo', 'Photos'], ['notes', 'text', 'Notes']] },
  },
  trap: {
    title: 'Trap',
    own: [['trap_type', 'select_one', 'Trap type', 'trap_type'], ['trap_short', 'text', 'Short trap name'], ['trap_number', 'integer', 'Trap number'], ['trap_name', 'text', 'Trap name'],
      ['trap_label', 'text', 'Trap label'], ['cups', 'integer', 'Cups'], ['sub_location', 'text', 'Sub-location'], ['gridref_source', 'select_one', 'Grid ref source', 'gridref_source'],
      ['set_date', 'date', 'Set date'], ['photo', 'photo', 'Photos'], ['notes', 'text', 'Notes']],
  },
  trap_emptying: {
    title: 'Trap emptying',
    own: [['trap_uuid', 'text', 'Trap'], ['trap_label', 'text', 'Trap label'], ['trap_type', 'select_one', 'Trap type', 'trap_type'], ['sub_location', 'text', 'Sub-location'],
      ['set_date', 'date', 'Set date'], ['period_start', 'date', 'Period start'], ['condition', 'select_multiple', 'Condition', 'condition'], ['cups_recovered', 'integer', 'Cups recovered'],
      ['taken_up', 'tick', 'Taken up'], ['label', 'text', 'Label'], ['photo', 'photo', 'Photos'], ['notes', 'text', 'Notes']],
  },
};
export const FORM_IDS = Object.keys(FORMS);
export const VERSION = 1;

export const STD_COLS = ['entry_uuid', 'entry_ref', 'form_id', 'form_version', 'visit_uuid', 'device', 'project_name', 'client', 'site_name', 'date',
  'grid_ref', 'gridref_precision_m', 'lat', 'lon', 'gps_accuracy_m', 'created_at', 'updated_at'];
export const formCols = (id) => [...STD_COLS, ...FORMS[id].own.map((q) => q[0])];
export const repeatCols = (id) => ['row_uuid', 'parent_uuid', 'row_number', ...FORMS[id].repeat.own.map((q) => q[0])];

const question = ([name, type, label, choices]) => ({ type, name, label, ...(choices ? { choices } : {}) });

// lists = { method: [...], trap_type: [...], condition: [...] } at export time
export function definition(id, lists) {
  const f = FORMS[id];
  const questions = f.own.map(question);
  if (f.repeat) {
    const rep = f.repeat;
    questions.push({ type: 'begin_repeat', name: rep.name, label: rep.title }, ...rep.own.map(question), { type: 'end_repeat', name: rep.name });
  }
  const used = new Set([...f.own, ...(f.repeat?.own || [])].map((q) => q[3]).filter(Boolean));
  const all = { gridref_source: SRC, ...lists };
  const choices = {};
  for (const k of used) choices[k] = (all[k] || []).map((n) => ({ name: n, label: n }));
  return { form_id: id, title: f.title, version: VERSION, kind: 'point', needs_location: true, questions, choices };
}
