// Opening packs on the phone: the phone pack (.zip from make_phone_pack.py) and map packs
// (.pmtiles from make_map_pack.py). Both arrive as files the user picks (from OneDrive or
// Downloads); nothing is fetched from the web.
import { unzipSync, strFromU8 } from 'fflate';
import { getKV, setKV, saveMapPack, recordResult } from './db.js';
import * as species from './species.js';

// Returns true if a phone pack was loaded
export async function openFiles(files, log) {
  let phone = false;
  for (const f of files) {
    if (f.name.toLowerCase().endsWith('.pmtiles')) {
      log(`Copying map pack ${f.name} (${(f.size / 1e6).toFixed(1)} MB)…`);
      const t0 = performance.now();
      await saveMapPack(f, (p) => log(`Copying ${f.name}: ${Math.round(p * 100)}%`));
      const s = ((performance.now() - t0) / 1000).toFixed(1);
      log(`Map pack ${f.name} stored in ${s} s.`);
      await recordResult('map pack stored', true, `${f.name}, ${(f.size / 1e6).toFixed(1)} MB in ${s} s`);
    } else if (f.name.toLowerCase().endsWith('.zip')) {
      phone = (await openPhonePack(f, log)) || phone;
    } else {
      log(`Not a pack: ${f.name}`);
    }
  }
  return phone;
}

async function openPhonePack(f, log) {
  log(`Opening phone pack ${f.name}…`);
  const files = unzipSync(new Uint8Array(await f.arrayBuffer()));
  if (!files['manifest.json']) {
    log('That zip is not a phone pack (no manifest.json).');
    return;
  }
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  if (manifest.format !== 'flauna-phone-pack') {
    log(`That zip is not a phone pack (format: ${manifest.format}).`);
    return;
  }
  for (const part of ['species.json', 'lists.json', 'people.json', 'jobs.json', 'sites.json', 'used.json']) {
    if (files[part]) await setKV(`pack_${part}`, strFromU8(files[part]));
  }
  await setKV('pack_manifest', manifest);
  const ms = await species.load(await getKV('pack_species.json'), await getKV('pack_used.json'));
  log(`Phone pack loaded: ${manifest.counts.taxa} taxa; search index built in ${ms} ms.`);
  await recordResult('phone pack opened', true, `${manifest.counts.taxa} taxa, index ${ms} ms`);
  return true;
}

// On start-up: rebuild the species index from the stored pack, if there is one.
export async function restore() {
  const text = await getKV('pack_species.json');
  if (text) return species.load(text, await getKV('pack_used.json'));
  return null;
}

