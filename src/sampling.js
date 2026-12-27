// Names and labels for sample points and traps (file format doc 85, section 3b). No method list is held
// here: methods come from the phone pack. The table below is only the short names (and the order used
// for the sample buttons when the pack carries no usage counts).
export const SHORT = {
  'Suction Sample': 'Suction', 'Beating tray': 'Beating', Sieving: 'Sieving', Net: 'Sweep', 'Hand Search': 'Hand search',
  Grubbing: 'Grubbing', 'Direct Search': 'Direct search', 'Pitfall Trap': 'Pitfall', 'Flight Interception Trap': 'FIT',
  'Malaise Trap': 'Malaise', 'Water Trap': 'Water', 'Yellow Pan Trap': 'Pan', 'Light Trap': 'Light', 'Pheromone trap': 'Pheromone',
};
// Any other method: its list name with a final " Sample", " Trap", " trap" or " tray" removed.
export const shortName = (m) => SHORT[m] || String(m).replace(/ (Sample|Trap|trap|tray)$/, '');
export const isTrapMethod = (m) => /Trap|trap/.test(m) && m !== 'Light Trap';
export const TRAP_BUTTONS = ['Pitfall', 'FIT', 'Malaise', 'Water', 'Pan'];
export const hasCups = (m) => ['Pitfall', 'Pan'].includes(shortName(m));
export const cupsWord = (m) => (shortName(m) === 'Pan' ? 'Pans' : 'Cups');
export const CONDITIONS = ['OK', 'Flooded', 'Disturbed', 'Missing', 'Dried out', 'Eaten'];

export const ddmm = (iso) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;
const withSub = (sub, text) => (sub ? `${sub}, ${text}` : text);
// <sub_location>, <visit>.<point> <method_short>; on a phone other than Wil's the device letter goes in front of the visit
export const visitTag = (visit) => `${visit.device && visit.device !== 'W' ? visit.device : ''}${visit.job_visit_number}`;
export const sampleLabel = (visit, point, method, sub) => withSub(sub, `${visitTag(visit)}.${point} ${shortName(method)}`);
export const potLabel = (dateIso, label) => `${ddmm(dateIso)} ${label}`;
export const trapLabel = (m, n) => `${shortName(m)} ${n}`;
export const tagText = (sub, label) => withSub(sub, label);
export const emptyLabel = (sub, tLabel, dateIso) => `${withSub(sub, tLabel)} · ${ddmm(dateIso)}`;
