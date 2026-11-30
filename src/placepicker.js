// The "Where" block shared by records, sample points and traps: the best live GPS fix, Lock grid ref,
// the 20 m "far from the lock" warning and a typed grid ref. It reads and writes nothing but the
// per-visit lock (gridlock.js); the screen decides what to do with the place it gets from resolve().
import * as gps from './gps.js';
import { createBestFix } from './bestfix.js';
import * as gridlock from './gridlock.js';
import { parseTyped } from './typedref.js';

export const placeHtml = () => `
    <div class="fixrow"><div class="fix" id="fix">–</div><button type="button" id="lock" disabled>🔒 Lock</button></div>
    <p class="note" id="fix-note">Waiting for GPS…</p>
    <p class="note" id="best-note"></p>
    <p class="same" id="same-note" hidden></p>
    <p><button id="use-gps" hidden>Change to where I am now</button></p>
    <div class="lockbox" id="locked-box" hidden><span id="locked-text"></span><button type="button" id="unlock">Unlock</button></div>
    <div class="far-warn" id="far-warn" hidden><span id="far-text"></span><button type="button" id="unlock-far">Unlock</button></div>
    <label>Or type a grid ref</label>
    <input type="text" id="typed" autocomplete="off" autocapitalize="characters" placeholder="e.g. SU7453 or SU74235385">
    <p class="bad" id="typed-msg"></p>`;

// opts: visit; fixed = a place already fixed (saved, or carried over); fromRef = "Same place as …";
// useLock = false when editing something that has its own place; onChange = called after every refresh.
export async function initPlace(el, { visit, fixed = null, fromRef = '', useLock = true, onChange = null }) {
  const q = (s) => el.querySelector(s);
  const st = { fixed, fromRef, fix: null, best: null, lock: useLock ? await gridlock.getLock(visit.visit_uuid) : null };
  const bestFix = createBestFix();
  const far = gridlock.createFarWatch();
  const usedPlace = () => st.fixed || (useLock && st.lock) || null;

  const showPlace = () => {
    const f = usedPlace() || st.best;
    q('#fix').textContent = f?.gridref || (st.best && !st.best.gridref ? 'no grid ref' : '–');
    q('#use-gps').hidden = !st.fixed;
    q('#same-note').hidden = !(st.fixed && st.fromRef);
    q('#same-note').textContent = `Same place as ${st.fromRef || ''}`;
    if (st.fixed) q('#fix-note').textContent = `${st.fixed.source === 'GPS' ? 'GPS' : st.fixed.source} · ${st.fixed.precision} m square`;
    else if (useLock && st.lock) q('#fix-note').textContent = `Using the locked place · ${st.lock.precision} m square`;
    else if (st.best) q('#fix-note').textContent = `±${st.best.acc} m · ${st.best.precision} m square · ${st.best.lat}, ${st.best.lon}`;
    q('#best-note').textContent = st.best ? `best of last 30 s: ±${st.best.acc} m` : '';
    const ok = !!st.best?.gridref;
    q('#lock').hidden = !!st.lock;
    q('#lock').disabled = !ok;
    q('#lock').classList.toggle('primary', ok && st.best.precision <= 10);
    q('#locked-box').hidden = !st.lock;
    if (st.lock) q('#locked-text').textContent = `🔒 Locked: ${st.lock.gridref} (±${st.lock.acc} m)`;
  };
  const showFar = () => {
    const n = far.warning();
    q('#far-warn').hidden = !st.lock || n === null;
    if (n !== null) q('#far-text').textContent = `You're ${n} m from the locked point`;
  };
  const refresh = () => { showPlace(); showFar(); onChange?.(); };

  const unlock = async () => { st.lock = null; far.feed(null, null); refresh(); await gridlock.clearLock(visit.visit_uuid); };
  q('#typed').oninput = () => onChange?.();
  q('#use-gps').onclick = () => { st.fixed = null; st.fromRef = ''; refresh(); };
  q('#lock').onclick = async () => {
    const b = st.best;
    if (!b?.gridref) return;
    st.lock = { gridref: b.gridref, precision: b.precision, lat: b.lat, lon: b.lon, acc: b.acc, source: 'GPS' };
    await gridlock.setLock(visit.visit_uuid, st.lock);
    far.feed(st.fix, st.lock);
    refresh();
  };
  q('#unlock').onclick = unlock;
  q('#unlock-far').onclick = unlock;

  return {
    st,
    refresh,
    start() {
      gps.start((fix) => {
        st.fix = fix;
        st.best = bestFix.add(fix);
        far.feed(fix, st.lock);
        refresh();
      }, (err) => { q('#fix-note').textContent = `GPS: ${err.message}`; }, (fix) => {
        q('#fix-note').innerHTML = `<b class="bad">Location is set to Approximate (±${fix.acc} m).</b>
      Grid refs are refused. Long-press the app icon → App info → Permissions → Location → turn on “Use precise location”.`;
      });
      const farWarn = q('#far-warn');
      const farTimer = setInterval(() => { if (farWarn.isConnected) showFar(); else clearInterval(farTimer); }, 1000);
    },
    clearMsg() { q('#typed-msg').textContent = ''; },
    // { loc } = { gridref, precision, source, lat, lon, acc }, or { error } (the typed-ref message is shown here)
    resolve() {
      q('#typed-msg').textContent = '';
      const typed = q('#typed').value.trim();
      let loc = null;
      if (typed) {
        const t = parseTyped(typed);
        if (t.error) { q('#typed-msg').textContent = t.error; return { error: 'Fix the grid ref.' }; }
        loc = { gridref: t.gridref, precision: t.precision, source: 'typed', lat: t.lat, lon: t.lon, acc: '' };
      } else if (st.fixed) {
        loc = st.fixed;
      } else if (useLock && st.lock) {
        loc = st.lock;
      } else if (st.best?.gridref) {
        loc = { gridref: st.best.gridref, precision: st.best.precision, source: 'GPS', lat: st.best.lat, lon: st.best.lon, acc: st.best.acc };
      }
      return loc ? { loc } : { error: 'No grid ref yet: wait for the GPS, or type one.' };
    },
  };
}
