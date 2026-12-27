// Phone check (the stage-1 status list) under More.
import { db, getKV, recordResult, opfsDir } from './db.js';
import * as gps from './gps.js';
import { header } from './ui.js';
import { esc } from './util.js';

const mark = (ok) => (ok === true ? '<span class="mark ok">✓</span>' : ok === false ? '<span class="mark bad">✗</span>' : '<span class="mark warn">?</span>');

export async function renderCheck(el, back) {
  const installed = matchMedia('(display-mode: standalone)').matches;
  const persisted = await navigator.storage?.persisted?.();
  const est = await navigator.storage?.estimate?.();
  const opfs = !!(await opfsDir().catch(() => null));
  const sw = !!navigator.serviceWorker?.controller;
  const shareOk = !!navigator.canShare?.({ files: [new File(['a,b'], 't.csv', { type: 'text/csv' })] });
  const gridTests = gps.selfTest();
  const manifest = await getKV('pack_manifest');
  const results = await db.results.toArray();
  const usedMB = est ? (est.usage / 1e6).toFixed(1) : '?';
  const quotaGB = est ? (est.quota / 1e9).toFixed(1) : '?';
  el.innerHTML = `
    ${header({ title: 'Phone check', back: 'More' })}
    <div class="body">
    <ul class="checks">
      <li>${mark(installed)}<div>Installed as an app${installed ? '' : ' – <b>Chrome menu ⋮ → Add to Home screen → Install</b>, then open it from the icon'}</div></li>
      <li>${mark(persisted)}<div>Storage kept permanently${persisted ? '' : ' – <button id="ask-persist">Ask again</button>'}</div></li>
      <li>${mark(sw)}<div>Works offline (app stored on the phone)${sw ? '' : ' – reload once with signal'}</div></li>
      <li>${mark(opfs)}<div>Private file space for map packs</div></li>
      <li>${mark(shareOk)}<div>Share files (export to OneDrive)</div></li>
      <li>${mark(gridTests.every((t) => t.ok))}<div>Grid ref sums (${gridTests.map((t) => t.got).join(', ')})</div></li>
      <li>${mark(!!manifest)}<div>Phone pack ${manifest ? `loaded (${manifest.counts.taxa} taxa, UKSI ${esc(manifest.uksi_db_date)})` : 'not opened yet – More → Packs'}</div></li>
      <li>${mark(null)}<div>Storage used ${usedMB} MB of about ${quotaGB} GB allowed</div></li>
    </ul>
    <h3>Results so far</h3>
    <table class="results">${results.map((r) => `<tr><td>${mark(r.ok)}</td><td>${esc(r.test)}<br><span class="note">${esc(r.detail)}</span></td></tr>`).join('') || '<tr><td class="note">None yet</td></tr>'}</table>
    <p><button id="clear-results">Clear results</button></p></div>`;
  el.querySelector('#back').onclick = back;
  el.querySelector('#ask-persist')?.addEventListener('click', async () => {
    const ok = await navigator.storage.persist();
    await recordResult('storage kept permanently', ok, ok ? 'granted' : 'refused');
    renderCheck(el, back);
  });
  el.querySelector('#clear-results').onclick = async () => { await db.results.clear(); renderCheck(el, back); };
  await recordResult('installed as an app', installed, installed ? 'standalone' : 'opened in a browser tab');
  if (persisted !== undefined) await recordResult('storage kept permanently', !!persisted, persisted ? 'granted' : 'not granted');
  await recordResult('grid ref sums', gridTests.every((t) => t.ok), gridTests.map((t) => `${t.got} (want ${t.want})`).join('; '));
}
