// Thumbnails of an item's photos; tap one to see it large or remove it.
import * as store from './store.js';
import { sheet, closeSheet } from './ui.js';
import { esc } from './util.js';

export const thumbsHtml = (photos) => `<div class="photos" id="photos">${photos.map((p) =>
  `<button type="button" class="thumb" data-photo="${esc(p.uuid)}"><img src="${URL.createObjectURL(p.blob)}" alt="${esc(p.file_name)}"></button>`).join('')}</div>`;

// after() redraws the screen once a photo has been removed
export function wireThumbs(el, photos, after) {
  el.querySelectorAll('[data-photo]').forEach((b) => {
    b.onclick = () => {
      const p = photos.find((x) => x.uuid === b.dataset.photo);
      const s = sheet(`<img class="large" src="${URL.createObjectURL(p.blob)}" alt="${esc(p.file_name)}">
        <p class="note">${esc(p.file_name)}${p.exported_at != null ? ' · exported before: removing it is listed in the next export' : ''}</p>
        <button type="button" class="danger" id="photo-remove">Remove photo</button><button type="button" class="cancel" id="photo-close">Close</button>`);
      s.querySelector('#photo-close').onclick = closeSheet;
      s.querySelector('#photo-remove').onclick = async () => { closeSheet(); await store.deletePhoto(p.uuid); after(); };
    };
  });
}
