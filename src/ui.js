// Pieces shared by the screens: the coloured header bar, the overlay sheet, the weather fields.
import { $, esc } from './util.js';

export const header = ({ title, sub = '', back = '', right = '', tone = '' }) => `
  <div class="head ${tone}">${back ? `<button type="button" class="headlink" id="back">‹ ${esc(back)}</button>` : ''}
    <div class="headtitle"><h2>${esc(title)}</h2>${sub ? `<div class="headsub">${esc(sub)}</div>` : ''}</div>${right}</div>`;

export function sheet(html) {
  const el = $('#overlay');
  el.innerHTML = `<div class="sheet">${html}</div>`;
  el.hidden = false;
  return el;
}
export function closeSheet() {
  const el = $('#overlay');
  el.innerHTML = '';
  el.hidden = true;
}

const WIND = ['Calm: smoke rises straight up', 'Light air: smoke drifts, vanes still', 'Light breeze: felt on face, leaves rustle',
  'Gentle: leaves and twigs moving, flags extend', 'Moderate: dust and paper lift, small branches move', 'Fresh: small trees sway',
  'Strong: large branches move, umbrellas hard', 'Near gale: whole trees move, hard to walk into'];
const CLOUD = ['Clear sky', 'Almost clear (1/8 covered)', '2/8 covered', '3/8', 'Half covered', '5/8', '6/8', 'Almost overcast, small gaps', 'Completely overcast'];

const pick = (id, n, value) => `<select id="${id}"><option value="">—</option>${Array.from({ length: n }, (_, i) =>
  `<option ${String(value) === String(i) ? 'selected' : ''}>${i}</option>`).join('')}</select>`;
const scale = (id, title, rows) => `<div class="scale" id="${id}" hidden><b>${title}</b>${rows.map((t, i) => `<div><b>${i}</b><span>${t}</span></div>`).join('')}</div>`;

export const weatherHtml = (p, v) => `
  <div class="grid2">
    <div><div class="lbl"><label for="${p}wind">Wind (Beaufort)</label><button type="button" class="info" id="${p}iwind" aria-label="What the Beaufort numbers mean">i</button></div>${pick(`${p}wind`, 8, v.wind)}</div>
    <div><div class="lbl"><label for="${p}cloud">Cloud (oktas)</label><button type="button" class="info" id="${p}icloud" aria-label="What the okta numbers mean">i</button></div>${pick(`${p}cloud`, 9, v.cloud)}</div>
    <div><label for="${p}temp">Temp (°C)</label><input id="${p}temp" type="number" inputmode="decimal" step="any" placeholder="e.g. 17" value="${esc(v.temp)}"></div>
  </div>
  <label for="${p}wnotes">Weather notes</label><input type="text" id="${p}wnotes" placeholder="e.g. ground wet from overnight rain" value="${esc(v.notes)}">
  ${scale(`${p}swind`, 'Beaufort wind scale', WIND)}${scale(`${p}scloud`, 'Cloud cover in oktas (eighths of the sky)', CLOUD)}`;

export function wireWeather(el, p) {
  const q = (s) => el.querySelector(`#${p}${s}`);
  q('iwind').onclick = () => { q('swind').hidden = !q('swind').hidden; q('scloud').hidden = true; };
  q('icloud').onclick = () => { q('scloud').hidden = !q('scloud').hidden; q('swind').hidden = true; };
}
export const readWeather = (el, p) => ({ temp: el.querySelector(`#${p}temp`).value.trim(), wind: el.querySelector(`#${p}wind`).value,
  cloud: el.querySelector(`#${p}cloud`).value, notes: el.querySelector(`#${p}wnotes`).value.trim() });

export const datalist = (id, values) => `<datalist id="${id}">${[...new Set(values.filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;

// A select with a "Most used" group above the full list
export function groupedSelect(id, values, used, selected, blank = null) {
  const opt = (v, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(v)}</option>`;
  const rest = values.filter((v) => !used.includes(v));
  const extra = selected && !values.includes(selected) ? opt(selected, true) : '';
  const body = used.length
    ? `<optgroup label="Most used">${used.map((v) => opt(v, v === selected)).join('')}</optgroup><optgroup label="All (Observatum list)">${rest.map((v) => opt(v, v === selected)).join('')}</optgroup>`
    : values.map((v) => opt(v, v === selected)).join('');
  return `<select id="${id}">${blank !== null ? `<option value="">${esc(blank)}</option>` : ''}${extra}${body}</select>`;
}
