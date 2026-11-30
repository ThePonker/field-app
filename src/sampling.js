// Names and labels for sample points and traps (file format doc 85, section 3b).
export const SHORT = {
  'Suction Sample': 'Suction', 'Beating tray': 'Beating', 'Hand Search': 'Hand search', 'Direct Search': 'Direct search',
  Net: 'Sweep', Sieving: 'Sieving', Grubbing: 'Grubbing', 'Pitfall Trap': 'Pitfall', 'Flight Interception Trap': 'FIT',
  'Malaise Trap': 'Malaise', 'Water Trap': 'Water', 'Yellow Pan Trap': 'Pan', 'Light Trap': 'Light', 'Pheromone trap': 'Pheromone',
};
// Any other method: its list name with a final " Sample", " Trap", " trap" or " tray" removed.
export const shortName = (m) => SHORT[m] || String(m).replace(/ (Sample|Trap|trap|tray)$/, '');
export const isTrapMethod = (m) => /Trap|trap/.test(m);
export const CONDITIONS = ['OK', 'Flooded', 'Disturbed', 'Missing', 'Dried out', 'Eaten'];

export const ddmm = (iso) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;
export const sampleLabel = (m, point, n) => `${shortName(m)} ${point}.${n}`;
export const potLabel = (dateIso, label) => `${ddmm(dateIso)} ${label}`;
export const trapLabel = (m, n) => `${shortName(m)} ${n}`;
export const emptyLabel = (tLabel, dateIso) => `${tLabel} · ${ddmm(dateIso)}`;
