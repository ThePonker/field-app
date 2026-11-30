// Packs view (under More): open the phone pack and map packs, remove map packs.
import { getKV, recordResult, listMapPacks, removeMapPack } from './db.js';
import * as packs from './packs.js';
import { esc } from './util.js';

export async function renderPacks(el, back) {
  const manifest = await getKV('pack_manifest');
  const maps = await listMapPacks();
  el.innerHTML = `
    <p><button id="back">‹ More</button></p>
    <h2>Packs</h2>
    <p>Open the phone pack (<b>phone_pack_….zip</b>) and the map packs (<b>Zoomstack_….pmtiles</b>)
       from OneDrive or Downloads. They are copied into the app, so they work with no signal.</p>
    <p><button class="primary" id="open-packs">Open pack files…</button></p>
    <div class="log" id="pack-log"></div>
    <h3>Phone pack</h3>
    <p>${manifest ? `Made ${esc(manifest.made)} · ${manifest.counts.taxa} taxa · ${manifest.counts.jobs} open jobs · ${manifest.counts.sites} sites`
      : '<span class="note">None yet.</span>'}</p>
    <h3>Map packs</h3>
    ${maps.length ? maps.map((m) => `<p>${esc(m.name)} – ${(m.size / 1e6).toFixed(1)} MB
       <button data-del="${esc(m.name)}">Remove</button></p>`).join('') : '<p class="note">None yet.</p>'}`;
  el.querySelector('#back').onclick = back;
  const log = (t) => { el.querySelector('#pack-log').textContent = t; };
  const input = document.querySelector('#pack-input');
  el.querySelector('#open-packs').onclick = () => {
    input.value = '';
    input.onchange = async () => {
      try {
        await packs.openFiles([...input.files], log);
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

