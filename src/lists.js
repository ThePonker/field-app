// Method list from the phone pack, the usual methods first (only values from the list can be picked).
import { getKV } from './db.js';

export async function methodList() {
  const t = await getKV('pack_lists.json');
  const all = (t ? JSON.parse(t).method : null) || ['Field Observation'];
  const usual = (await getKV('usual_methods', [])).filter((m) => all.includes(m));
  return [...usual, ...all.filter((m) => !usual.includes(m))];
}
