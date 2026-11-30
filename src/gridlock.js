// Lock the grid ref: the place is kept per visit (kv gridlock_<visit>) and used by every new record
// until Unlock or End visit. The far watch tells when the live position has stayed away from it.
import { db, getKV, setKV } from './db.js';
import { distM } from './bestfix.js';

const key = (visitUuid) => `gridlock_${visitUuid}`;
export const getLock = (visitUuid) => getKV(key(visitUuid), null);
export const setLock = (visitUuid, lock) => setKV(key(visitUuid), lock);
export const clearLock = (visitUuid) => db.kv.delete(key(visitUuid));

export const LOCK_FAR_M = 20;
export const LOCK_FAR_MS = 10000;

// Warns only when the live position has been more than 20 m from the locked point for 10 s running.
export function createFarWatch({ limitM = LOCK_FAR_M, holdMs = LOCK_FAR_MS, now = Date.now } = {}) {
  let since = null;
  let dist = 0;
  return {
    feed(live, lock) {
      if (!live || !lock) { since = null; return; }
      dist = distM(live, lock);
      if (dist > limitM) since ??= now(); else since = null;
    },
    // metres away if the warning should show now, else null
    warning() { return since !== null && now() - since >= holdMs ? Math.round(dist) : null; },
  };
}
