// Field padlocks: a locked field keeps its value for the next new records of this visit
// (kv fieldlocks_<visit> = { field: value }). Saving a new record updates each lock to the saved value.
import { db, getKV, setKV } from './db.js';
import { esc } from './util.js';

const key = (visitUuid) => `fieldlocks_${visitUuid}`;
export const getFieldLocks = async (visitUuid) => ({ ...(await getKV(key(visitUuid), {})) });
export const setFieldLocks = (visitUuid, locks) => setKV(key(visitUuid), locks);
export const clearFieldLocks = (visitUuid) => db.kv.delete(key(visitUuid));

// record field -> input on the record screen
export const PADS = { sex: '#sex', stage: '#stage', method: '#method', certainty: '#certainty',
  sub_location: '#subloc', determiner: '#determiner', comment: '#comment' };

// A field label with its padlock toggle (the toggle only on a new record)
export const padLabel = (text, field, forId, show) => `<div class="lbl"><label for="${forId}">${esc(text)}</label>${show
  ? `<button type="button" class="pad" id="pad-${field}" aria-label="Keep ${esc(text)} for the next records">🔓</button>` : ''}</div>`;
