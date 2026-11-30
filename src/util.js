// Small shared helpers: HTML escaping, dates and time stamps, file-name-safe text.
export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const pad = (n) => String(n).padStart(2, '0');
export const todayISO = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hhmm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
// Local time stamp as the file format wants it: yyyy-mm-ddThh:mm:ss
export const localStamp = (d = new Date()) => `${todayISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
// The same with the UTC offset (manifest exported_at)
export function offsetStamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  return `${localStamp(d)}${off >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
export const fileStamp = (d = new Date()) => `${todayISO(d).replace(/-/g, '')}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

// Screen dates are dd/mm/yyyy; stored and exported dates are ISO.
export function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
}
export function fmtWhen(ms) {
  const d = new Date(ms);
  return `${fmtDate(todayISO(d))} ${hhmm(d)}`;
}

// Text safe to put in a file name (letters, digits, underscores)
export function safeName(s, max = 30) {
  const t = String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (t || 'site').slice(0, max).replace(/_+$/, '') || 'site';
}

// A <datalist> for a text input
export const datalist = (id, values) => `<datalist id="${id}">${[...new Set(values.filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;
export const options = (values, selected = '', blank = null) => (blank !== null ? `<option value="">${esc(blank)}</option>` : '')
  + values.map((v) => `<option${v === selected ? ' selected' : ''}>${esc(v)}</option>`).join('');
