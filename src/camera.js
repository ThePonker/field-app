// Photos: through the phone's own camera app (one shot per opening) or chosen from the gallery, resized to
// about 2,000 px on the phone. The item is saved before the camera opens, so if Android closes the app
// while the camera is up, nothing is lost and the same screen reopens.
import { setKV, getKV } from './db.js';
import { addPhoto } from './store.js';
import { readExif } from './exif.js';
import * as nav from './nav.js';
import { $ } from './util.js';

const LONG_SIDE = 2000;

export async function resize(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, LONG_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
  return { blob, w, h, originalBytes: file.size };
}

async function add(owner, file, extra = {}) {
  const { blob, w, h, originalBytes } = await resize(file);
  return addPhoto(owner, { blob, w, h, bytes: blob.size, original_bytes: originalBytes, ...extra });
}

async function back(to, note) {
  if (to) await nav.go(to.screen, { ...to.params, note });
}

async function fromCamera(input) {
  const file = input.files?.[0];
  const pending = await getKV('camera_pending');
  await setKV('camera_pending', null);
  if (!file || !pending) return;
  try {
    const p = await add(pending.owner, file);
    await back(pending, p ? 'Photo saved.' : '');       // no photo if the item was deleted while the camera was open
  } catch (e) {
    await back(pending, `Photo failed: ${e.message}`);
  }
}

export const listen = () => { $('#camera-input').onchange = () => fromCamera($('#camera-input')); };

// `to` = { screen, params } to come back to
export async function openCamera(ownerUuid, to) {
  await setKV('camera_pending', { owner: ownerUuid, at: Date.now(), ...to });
  const input = $('#camera-input');
  listen();
  input.value = '';
  input.click();
}

export function openGallery(ownerUuid, to) {
  const input = $('#gallery-input');
  input.value = '';
  input.onchange = async () => {
    let note = 'Photo saved.';
    for (const file of [...input.files]) {
      try {
        await add(ownerUuid, file, { gallery: true, ...(await readExif(file)) });
      } catch (e) {
        note = `Photo failed: ${e.message}`;
      }
    }
    await back(to, note);
  };
  input.click();
}

// True if the page was reloaded while the camera was open (Android closed the app).
export async function cameBackAfterReload() {
  const pending = await getKV('camera_pending');
  return pending?.screen && Date.now() - pending.at < 10 * 60 * 1000 ? pending : null;
}
