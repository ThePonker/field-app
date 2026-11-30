// Photos through the phone's own camera app (one shot per opening), resized to about 2,000 px
// on the phone. The record is saved before the camera opens, so if Android closes the app while
// the camera is up, nothing is lost and the same record reopens.
import { db, setKV, getKV, uuid } from './db.js';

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

// Remember which record the camera is for, then open the camera.
export async function openCamera(ownerUuid, input) {
  await setKV('camera_pending', { owner: ownerUuid, at: Date.now() });
  input.value = '';
  input.click();
}

export async function takePhotoFrom(input) {
  const file = input.files?.[0];
  const pending = await getKV('camera_pending');
  await setKV('camera_pending', null);
  if (!file) return null;
  const { blob, w, h, originalBytes } = await resize(file);
  const photo = { uuid: uuid(), owner_uuid: pending?.owner || null, blob, w, h,
    bytes: blob.size, original_bytes: originalBytes, taken_at: new Date().toISOString() };
  await db.photos.put(photo);
  return photo;
}

// True if the page was reloaded while the camera was open (Android closed the app).
export async function cameBackAfterReload() {
  const pending = await getKV('camera_pending');
  return pending && Date.now() - pending.at < 10 * 60 * 1000 ? pending : null;
}
