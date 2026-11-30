// The photos block of the point, sample, trap and emptying screens: thumbnails, Add photo, Remove.
// The item is saved before the camera opens, so nothing is lost if Android closes the app.
import * as nav from './nav.js';
import * as store from './store.js';
import * as camera from './camera.js';
import { esc } from './util.js';

export const photosHtml = (photos) => `
    <h3>Photos</h3>
    <div class="photos" id="photos">${photos.map((p) => `<figure><img src="${URL.createObjectURL(p.blob)}" alt="${esc(p.file_name)}">
      <button data-del-photo="${esc(p.uuid)}">Remove</button></figure>`).join('')}</div>
    <p><button id="photo">Add photo</button><br><span class="note">Taking a photo saves this first.</span></p>`;

// persist() saves the item and returns its uuid (or null if something is missing);
// back(uuid) = { screen, params } for the same item afterwards.
export function wirePhotos(el, { photos, persist, back }) {
  const input = document.querySelector('#camera-input');
  el.querySelector('#photo').onclick = async () => {
    const id = await persist();
    if (id) await camera.openCamera(id, input, back(id));
  };
  input.onchange = async () => {
    try {
      const p = await camera.takePhotoFrom(input);
      if (p) { const b = back(p.owner_uuid); await nav.go(b.screen, { ...b.params, note: `Photo saved: ${p.w}×${p.h}, ${(p.bytes / 1e6).toFixed(2)} MB` }); }
    } catch (e) {
      const log = el.querySelector('#item-log');
      if (log) log.textContent = `Photo failed: ${e.message}`;
    }
  };
  el.querySelectorAll('[data-del-photo]').forEach((b) => {
    b.onclick = async () => {
      const p = photos.find((x) => x.uuid === b.dataset.delPhoto);
      const note = p.exported_at != null ? ' It was exported before, so the deletion will be listed in the next export.' : '';
      if (!confirm(`Remove photo ${p.file_name}?${note}`)) return;
      await store.deletePhoto(p.uuid);
      const t = back(p.owner_uuid);
      nav.go(t.screen, t.params);
    };
  });
}
