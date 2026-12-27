// Packs view (under More): open the phone pack and map packs, remove map packs.
import { getKV, setKV, recordResult, listMapPacks, removeMapPack } from './db.js';
import * as packs from './packs.js';
import { header, sheet, closeSheet } from './ui.js';
import { esc } from './util.js';

export async function renderPacks(el, back) {
  const manifest = await getKV('pack_manifest');
  const maps = await listMapPacks();
  el.innerHTML = `
    ${header({ title: 'Packs', back: 'More' })}
    <div class="body">
    <p>Packs are made on the PC and opened here from OneDrive or Downloads. They are copied into the app, so they work with no signal.</p>
    <p><button class="primary wide" id="open-packs">Open pack files…</button></p>
    <div class="log" id="pack-log"></div>
    <div class="caps">Phone pack</div>
    <p>${manifest ? `Made ${esc(manifest.made)} · ${manifest.counts.taxa} taxa · ${manifest.counts.jobs} open jobs · ${manifest.counts.sites} sites`
      : '<span class="note">No phone pack yet. Make one on the PC (make_phone_pack.py) and open it here.</span>'}</p>
    <div class="caps">Map packs</div>
    ${maps.length ? maps.map((m) => `<p>${esc(m.name)} – ${(m.size / 1e6).toFixed(1)} MB
       <button data-del="${esc(m.name)}">Remove</button></p>`).join('') : '<p class="note">No map packs yet. Make one on the PC (make_map_pack.py) and open it here.</p>'}
    <p class="hint">To refresh, make a new pack on the PC (once a year when OS updates Zoomstack) and open it here.</p></div>`;
  el.querySelector('#back').onclick = back;
  const log = (t) => { el.querySelector('#pack-log').textContent = t; };
  const input = document.querySelector('#pack-input');
  el.querySelector('#open-packs').onclick = () => {
    input.value = '';
    input.onchange = async () => {
      try {
        if (await packs.openFiles([...input.files], log)) await askDevice();
      } catch (e) {
        log(`Could not open: ${e.message}`);
        await recordResult('pack opened', false, e.message);
      }
      renderPacks(el, back);
    };
    input.click();
  };
  el.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (confirm(`Remove map pack ${b.dataset.del} from this phone?`)) {
        await removeMapPack(b.dataset.del);
        renderPacks(el, back);
      }
    };
  });
}


// The device letter is asked once, when the first phone pack is opened (W = Wil, K = Katy)
async function askDevice() {
  if (await getKV('device_asked')) return;
  await new Promise((done) => {
    const s = sheet(`<b class="big">Whose phone is this?</b><p>The letter goes in every reference and export name. It is asked once.</p>
      <button type="button" class="primary wide" data-l="W">W (Wil)</button><button type="button" class="wide" data-l="K">K (Katy)</button>`);
    s.querySelectorAll('[data-l]').forEach((b) => {
      b.onclick = async () => {
        await setKV('device', b.dataset.l);
        await setKV('device_asked', true);
        closeSheet();
        done();
      };
    });
  });
}
