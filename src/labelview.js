// The large label shown after a sample or an emptying, for copying onto the pot.
// "Show site" (kv show_site, remembered) puts the site name in front on screen only; it is never stored or exported.
import { getKV, setKV } from './db.js';
import { esc } from './util.js';

// actions: [{ id, text, primary, run }]
export async function renderLabelView(el, { heading, label, site, note, actions }) {
  const show = !!(await getKV('show_site', false));
  el.innerHTML = `
    <h2>${esc(heading)}</h2>
    <div class="biglabel" id="biglabel"></div>
    <label class="check"><input type="checkbox" id="show-site" ${show ? 'checked' : ''}> Show site</label>
    <p class="note">${esc(note || 'Copy this onto the pot.')}</p>
    <p>${actions.map((a) => `<button id="${a.id}" class="${a.primary ? 'primary' : ''}">${esc(a.text)}</button>`).join('')}</p>`;
  const paint = (on) => { el.querySelector('#biglabel').textContent = on && site ? `${site} ${label}` : label; };
  paint(show);
  el.querySelector('#show-site').onchange = async (e) => { await setKV('show_site', e.target.checked); paint(e.target.checked); };
  for (const a of actions) el.querySelector(`#${a.id}`).onclick = a.run;
}
