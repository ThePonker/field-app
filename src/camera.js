// Photos through the phone's own camera app (one shot per opening), resized to about 2,000 px
// on the phone. The record is saved before the camera opens, so if Android closes the app while
// the camera is up, nothing is lost and the same record reopens.
import { setKV, getKV } from './db.js';
import { addPhoto } from './store.js';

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

// Remember which record (or point, trap, sample) the camera is for, then open the camera.
// `back` = { screen, params } is where to return to if the app is reopened (a record by default).
export async function openCamera(ownerUuid, input, back = null) {
  await setKV('camera_pending', { owner: ownerUuid, at: Date.now(), ...(back || {}) });
  input.value = '';
  input.click();
}

export async function takePhotoFrom(input) {
  const file = input.files?.[0];
  const pending = await getKV('camera_pending');
  await setKV('camera_pending', null);
  if (!file) return null;
  const { blob, w, h, originalBytes } = await resize(file);
  const photo = await addPhoto(pending?.owner, { blob, w, h, bytes: blob.size, original_bytes: originalBytes });
  if (!photo) return null;       // the record was deleted while the camera was open
  return photo;
}

// True if the page was reloaded while the camera was open (Android closed the app).
export async function cameBackAfterReload() {
  const pending = await getKV('camera_pending');
  return pending && Date.now() - pending.at < 10 * 60 * 1000 ? pending : null;
}
