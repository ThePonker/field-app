// The lock chips of a visit (Sex, Stage, Method, Sub-location, Determiner): values held for new records
// (kv fieldlocks_<visit> = { field: value }). Cleared at End visit and when a new visit starts.
import { db, getKV, setKV } from './db.js';

const key = (visitUuid) => `fieldlocks_${visitUuid}`;
export const getFieldLocks = async (visitUuid) => ({ ...(await getKV(key(visitUuid), {})) });
export const setFieldLocks = (visitUuid, locks) => setKV(key(visitUuid), locks);
export const clearFieldLocks = (visitUuid) => db.kv.delete(key(visitUuid));
