// Export tracking shared by every stored item: exported_at (ms, null until exported), updated_at
// (file-format time stamp) with mod (ms) beside it, deletions rows, and removing a photo.
import { db } from './db.js';
import { localStamp } from './util.js';

export const touch = (o) => { o.updated_at = localStamp(); o.mod = Date.now(); return o; };
export const isChanged = (o) => o.exported_at == null || (o.mod || 0) > o.exported_at;
export const tomb = (item_uuid, item_type, item_ref) => ({ item_uuid, item_type, item_ref, deleted_at: localStamp(), exported_at: null });

// Remove a photo; one that was exported leaves a deletions row in `tombs`.
export async function removePhoto(p, tombs) {
  if (p.exported_at != null) tombs.push(tomb(p.uuid, 'photo', p.file_name));
  await db.photos.delete(p.uuid);
}
