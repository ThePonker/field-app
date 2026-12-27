// The "Where" card of record details, sample points and traps: the grid ref, Lock, On map and Type ref.
// st.loc = the place held for this item (saved, locked, typed or from the map); null = follow the GPS.
import * as locate from './locate.js';
import { parseTyped } from './typedref.js';
import { placeOnMap } from './pinmap.js';
import { esc, spacedRef } from './util.js';

export const whereHtml = ({ lockable = true, extra = '' } = {}) => `
  <div class="card where">
    <div class="between"><b class="caps">Where</b><span class="locked-tag" id="locked-tag" hidden>LOCKED</span></div>
    <div class="ref" id="ref">–</div>
    <div class="note" id="ref-note">GPS · waiting for a fix</div>
    ${extra}
    <div class="btnrow">
      ${lockable ? '<button type="button" id="lock" disabled>Lock</button>' : ''}
      <button type="button" id="on-map">On map</button>
      <button type="button" id="type-ref">Type ref</button>
    </div>
    <div id="type-box" hidden>
      <label for="typed">Grid reference (letters + 4, 6, 8 or 10 figures)</label>
      <input type="text" id="typed" autocomplete="off" autocapitalize="characters" placeholder="e.g. SX 7393 8812">
      <div class="note" id="typed-msg"></div>
      <div class="btnrow"><button type="button" class="primary" id="use-typed">Use this ref</button><button type="button" class="cancel" id="cancel-typed">Cancel</button></div>
    </div>
  </div>`;

const SOURCE = { GPS: 'GPS', locked: 'Locked', typed: 'Typed', map: 'Placed on the map', site: 'Site grid ref' };

// loc = the item's stored place; follow = show the live fix while there is none; onSet(loc) is called when
// the user locks, types or picks a place
export function initWhere(el, { loc = null, onSet = null, follow = true } = {}) {
  const q = (s) => el.querySelector(s);
  const st = { loc };
  const current = () => st.loc || (follow ? locate.locOf(locate.current()) : null);
  const show = () => {
    if (!q('#ref')) return;
    const c = current();
    q('#ref').textContent = c ? spacedRef(c.gridref) : follow ? 'Finding position…' : 'No grid ref';
    q('#ref-note').textContent = c ? `${SOURCE[c.source] || c.source}${c.acc !== '' && c.acc != null ? ` · ±${c.acc} m` : ''} · ${c.precision} m square` : follow ? 'GPS · waiting for a fix' : 'Use On map or Type ref to give it one';
    q('#locked-tag').hidden = st.loc?.source !== 'locked';
    if (q('#lock')) {
      const on = st.loc?.source === 'locked';
      q('#lock').textContent = on ? 'Unlock' : 'Lock';
      q('#lock').disabled = !on && !locate.current();
    }
  };
  const set = async (next) => { st.loc = next; show(); await onSet?.(next); show(); };
  if (q('#lock')) {
    q('#lock').onclick = () => {
      if (st.loc?.source === 'locked') { st.loc = null; show(); return; }
      const f = locate.locOf(locate.current());
      if (f) set({ ...f, source: 'locked' });
    };
  }
  q('#on-map').onclick = () => placeOnMap(current(), set);
  const closeType = () => { q('#type-box').hidden = true; q('#typed').value = ''; q('#typed-msg').textContent = ''; };
  const typed = () => (q('#typed').value.trim() ? parseTyped(q('#typed').value) : null);
  q('#type-ref').onclick = () => { q('#type-box').hidden = !q('#type-box').hidden; };
  q('#cancel-typed').onclick = closeType;
  q('#typed').oninput = () => {
    const t = typed();
    q('#typed-msg').innerHTML = !t ? '' : t.error ? `<span class="bad">${esc(t.error)}</span>` : `${t.precision} m square`;
  };
  q('#use-typed').onclick = () => {
    const t = typed();
    if (!t || t.error) { q('#typed-msg').innerHTML = `<span class="bad">${esc(t?.error || 'Type a grid ref.')}</span>`; return; }
    closeType();
    set({ gridref: t.gridref, precision: t.precision, source: 'typed', lat: t.lat, lon: t.lon, acc: '' });
  };
  show();
  if (!follow) return { st, current, show };
  locate.watch(show, (err) => { if (q('#ref-note')) q('#ref-note').textContent = `GPS: ${err.message}`; }, (fix) => {
    if (q('#ref-note')) q('#ref-note').innerHTML = `<b class="bad">Location is set to Approximate (±${fix.acc} m). Grid refs are refused. Turn on “Use precise location”.</b>`;
  });
  return { st, current, show };
}
