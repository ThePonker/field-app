// The lock chips under the species box (Sex, Stage, Method, Sub-location, Determiner): one sideways row,
// the only place locks are set.
import * as P from './pack.js';
import { getFieldLocks, setFieldLocks } from './fieldlocks.js';
import { esc } from './util.js';

export async function initChips(box, pickerBox, visit) {
  const L = await P.lists();
  const people = await P.packJSON('people', { recorders: [], determiners: [] });
  let locks = await getFieldLocks(visit.visit_uuid);
  let open = null;
  const FIELDS = {
    sex: { title: 'Sex', none: P.defaultSex(L) || '–', hint: 'Unlocked = Not recorded.', values: () => L.sex, used: () => P.mostUsed(L, 'sex') },
    stage: { title: 'Stage', none: '–', hint: 'Unlocked = left blank (not set).', values: () => L.stage, used: () => P.mostUsed(L, 'stage') },
    method: { title: 'Method', none: P.defaultMethod(L) || '–', hint: 'Unlocked = Hand Search. Lock another to hold it for the visit; it clears at a new visit like the other locks.',
      values: () => L.method, used: () => P.mostUsed(L, 'method') },
    sub_location: { title: 'Sub-location', none: '–', typed: 'New sub-location', hint: 'This job\'s sub-locations (from the phone pack and this phone). Type a new one only if it is not listed.',
      values: () => P.subLocations(visit), used: () => [] },
    determiner: { title: 'Determiner', none: 'recorder', typed: 'Surname, I.N.', hint: 'Unlocked = the visit\'s recorder.',
      values: () => [...new Set([...(people.determiners || []), ...(people.recorders || [])])], used: () => [] },
  };

  const row = () => {
    box.innerHTML = `<span title="Locked for new records">🔒</span>${Object.entries(FIELDS).map(([k, f]) =>
      `<button type="button" class="chip ${locks[k] ? 'on' : ''} ${open === k ? 'picking' : ''}" id="chip-${k}">${f.title}: ${locks[k] ? `${esc(locks[k])} 🔒` : esc(f.none)}</button>`).join('')}`;
    for (const k of Object.keys(FIELDS)) box.querySelector(`#chip-${k}`).onclick = () => { open = open === k ? null : k; draw(); };
  };
  const set = async (k, value) => {
    if (value) locks[k] = value; else delete locks[k];
    await setFieldLocks(visit.visit_uuid, locks);
    open = null;
    draw();
  };
  async function picker() {
    pickerBox.hidden = !open;
    if (!open) { pickerBox.innerHTML = ''; return; }
    const k = open, f = FIELDS[k];
    const values = await f.values(), used = f.used();
    if (open !== k) return;
    const chip = (v) => `<button type="button" class="chip ${locks[k] === v ? 'on' : ''}" data-v="${esc(v)}">${esc(v)}</button>`;
    pickerBox.innerHTML = `
      <div class="between"><b>Lock ${f.title} for new records</b><button type="button" class="linkbtn" id="pick-close">Close</button></div>
      <div class="hint">${f.hint}</div>
      ${used.length ? `<div class="caps">Most used</div><div class="wrap" id="pick-used">${used.map(chip).join('')}</div><div class="caps">All</div>` : ''}
      <div class="wrap scroll" id="pick-all">${values.filter((v) => !used.includes(v)).map(chip).join('')}</div>
      ${f.typed ? `<div class="btnrow"><input type="text" id="pickin" placeholder="${f.typed}" autocomplete="off"><button type="button" class="primary" id="pick-use">Lock</button></div>` : ''}
      <button type="button" class="cancel" id="pick-clear">Clear (unlock)</button>`;
    pickerBox.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => set(k, b.dataset.v); });
    pickerBox.querySelector('#pick-close').onclick = () => { open = null; draw(); };
    pickerBox.querySelector('#pick-clear').onclick = () => set(k, '');
    pickerBox.querySelector('#pick-use')?.addEventListener('click', async () => {
      let v = pickerBox.querySelector('#pickin').value.trim();
      if (!v) return;
      if (k === 'sub_location') v = await P.confirmSub(visit, v);
      if (v) set(k, v);
    });
  }
  const draw = () => { row(); picker(); };
  draw();

  // the values a new record gets
  return {
    values: () => ({ sex: locks.sex || P.defaultSex(L), stage: locks.stage || '', method: locks.method || P.defaultMethod(L),
      sub_location: locks.sub_location || '', determiner: locks.determiner || visit.recorder || '' }),
    close: () => { if (open) { open = null; draw(); } },
  };
}
