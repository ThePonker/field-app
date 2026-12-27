// Quick entry at the top of the visit page: Lock here, the species box, the lock chips and the Added line.
// Type a name and tap it: the record is saved at once, with its own fix, and the box clears.
import { db } from './db.js';
import * as nav from './nav.js';
import * as store from './store.js';
import * as species from './species.js';
import * as P from './pack.js';
import * as locate from './locate.js';
import * as gridlock from './gridlock.js';
import { openCamera } from './camera.js';
import { initChips } from './chips.js';
import { esc, spacedRef } from './util.js';

// the Added line's buttons; each shows only if the pack's sex list holds its value
const SEX_BUTTONS = [['♂ Male', 'Male'], ['♀ Female', 'Female'], ['Mixed', 'Mixed']];

export const quickHtml = `
  <div class="quick">
    <div class="between"><div class="hint" id="where-line">Each record takes its own GPS fix · waiting for a fix</div>
      <button type="button" class="small" id="lock-here" disabled>Lock here</button></div>
    <div class="far-warn" id="far-warn" hidden><span id="far-text"></span><button type="button" id="unlock-far">Unlock</button></div>
    <input type="search" id="sp-q" placeholder="Species name: type, then tap" autocomplete="off">
    <div class="chips" id="chips"></div>
    <div class="picker card" id="picker" hidden></div>
    <div id="sp-hits"></div>
    <button type="button" class="dashed wide" id="add-unident" hidden></button>
    <div class="toast" id="toast" hidden></div>
    <div class="hint" id="help" hidden>Tap a name to save it at once with the 🔒 values. ✎ = add and open details. 📷 = photo for that record.
      No match = save as unidentified. Locks clear at a new visit. (This help hides after the first record.)</div>
  </div>`;

// added(record) is called after each save; returns { onFix(best, newest), refresh() }
export async function initQuick(el, visit, added, lastAdded) {
  const q = (s) => el.querySelector(s);
  const chips = await initChips(q('#chips'), q('#picker'), visit);
  const L = await P.lists(), sexes = L.sex;
  const far = gridlock.createFarWatch();
  let lock = await gridlock.getLock(visit.visit_uuid);
  let newest = null, last = lastAdded || null, turn = 0, queue = Promise.resolve();

  const where = () => {
    const fix = locate.current();
    q('#where-line').innerHTML = lock ? `Locked at <b>${esc(spacedRef(lock.gridref))}</b> (±${lock.acc} m): every record uses it until you unlock.`
      : `Each record takes its own GPS fix · ${fix ? `now ${esc(spacedRef(fix.gridref))} ±${fix.acc} m` : newest?.approximate ? `<b class="bad">location is set to Approximate (±${newest.acc} m): turn on precise location</b>` : 'waiting for a fix'}`;
    q('#lock-here').textContent = lock ? 'Unlock' : 'Lock here';
    q('#lock-here').classList.toggle('primary', !!lock);
    q('#lock-here').disabled = !lock && !fix;
    const n = far.warning();
    q('#far-warn').hidden = !lock || n === null;
    if (n !== null) q('#far-text').textContent = `You're ${n} m from the locked point`;
  };
  const unlock = async () => { lock = null; far.feed(null, null); await gridlock.clearLock(visit.visit_uuid); where(); };
  q('#lock-here').onclick = async () => {
    if (lock) return unlock();
    const f = locate.current();
    if (!f) return;
    lock = { gridref: f.gridref, precision: f.precision, lat: f.lat, lon: f.lon, acc: f.acc, source: 'locked' };
    await gridlock.setLock(visit.visit_uuid, lock);
    far.feed(newest, lock);
    return where();
  };
  q('#unlock-far').onclick = unlock;
  const farTimer = setInterval(() => { if (q('#far-warn')?.isConnected) where(); else clearInterval(farTimer); }, 1000);

  // ---- the Added line: these change that record only
  async function toast() {
    const r = last && (await db.records.get(last));
    const box = q('#toast');
    if (!box) return;
    box.hidden = !r;
    if (!r) return;
    const name = r.unidentified ? `Unidentified: ${r.unidentified_note}` : r.species_name;
    const photos = await db.photos.where('owner_uuid').equals(r.record_uuid).count();
    box.innerHTML = `<span>✓ Added <i>${esc(name)}</i></span>${SEX_BUTTONS.filter(([, sex]) => sexes.includes(sex)).map(([text, sex]) => {
      return `<button type="button" class="chip ${r.sex === sex ? 'on' : ''}" data-sex="${sex}">${text}</button>`;
    }).join('')}<button type="button" class="chip" id="toast-photo" aria-label="Photo for this record">📷${photos || ''}</button>`;
    box.querySelectorAll('[data-sex]').forEach((b) => {
      b.onclick = async () => {
        const now = await db.records.get(r.record_uuid);
        now.sex = now.sex === b.dataset.sex ? P.defaultSex(L) : b.dataset.sex;
        await store.saveRecord(now);
        await toast();
        added(now, false);
      };
    });
    box.querySelector('#toast-photo').onclick = () => openCamera(r.record_uuid, { screen: 'visit', params: { uuid: visit.visit_uuid, last: r.record_uuid } });
  }

  // ---- adding
  async function save(sp, note, details) {
    const loc = lock || locate.locOf(locate.current());
    const rec = { ...(await store.newRecordBase(visit)), species_name: sp?.name || '', species_tvk: sp?.tvk || '', common_name: sp?.common || '',
      order_name: sp?.order || '', family: sp?.family || '', taxon_rank: sp?.rank || '', unidentified: sp ? '' : 'yes', unidentified_note: sp ? '' : note,
      quantity: '', certainty: '', comment: '', recorder: visit.recorder || '', ...chips.values(), ...locate.recordLoc(loc),
      locating_until: loc ? 0 : Date.now() + locate.WAIT_MS };
    await store.saveRecord(rec);
    if (sp) await species.remember(sp.tvk);
    if (!loc) setTimeout(async () => { if (await locate.settlePending()) added(null, false); }, locate.WAIT_MS + 100);
    if (details) return nav.go('details', { record_uuid: rec.record_uuid });
    last = rec.record_uuid;
    await toast();
    return added(rec, true);
  }
  // taps are saved one after another (no double-tap guard: the same name twice is two records)
  function add(sp, note, details = false) {
    q('#sp-q').value = '';
    q('#sp-hits').innerHTML = '';
    q('#add-unident').hidden = true;
    turn++;
    if (!details) q('#sp-q').focus({ preventScroll: true });
    queue = queue.then(() => save(sp, note, details));
  }

  q('#sp-q').oninput = async () => {
    const text = q('#sp-q').value.trim(), mine = ++turn;
    chips.close();
    q('#toast').hidden = true;
    if (text.length < 2) { q('#sp-hits').innerHTML = ''; q('#add-unident').hidden = true; return; }
    const { hits } = await species.search(text, 6);
    if (mine !== turn) return;
    const done = new Set((await db.records.where('visit_uuid').equals(visit.visit_uuid).toArray()).map((r) => r.species_tvk));
    if (mine !== turn) return;
    q('#sp-hits').innerHTML = hits.map((h, i) => `<div class="hitrow"><button type="button" class="hit" data-i="${i}"><span><i>${esc(h.label)}</i>${done.has(h.tvk) ? '  ✓ recorded' : ''}</span>
      <small>${esc(h.common)}</small></button><button type="button" class="pencil" data-edit="${i}" aria-label="Add ${esc(h.label)} and open details">✎</button></div>`).join('');
    q('#add-unident').hidden = hits.length > 0;
    q('#add-unident').innerHTML = `No match. <b>Save as unidentified:</b> "${esc(text)}" (To check; tap 📷 on it to add a photo)`;
    q('#add-unident').onclick = () => add(null, text);
    el.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => add(hits[+b.dataset.i]); });
    el.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => add(hits[+b.dataset.edit], '', true); });
  };
  if (!species.loaded()) q('#sp-q').placeholder = `Open the phone pack first (More → Packs)`;

  where();
  await toast();
  return {
    onFix(best, fix) { newest = fix; far.feed(fix, lock); where(); },
    refresh: toast,
  };
}
