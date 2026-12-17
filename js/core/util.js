/* RBTimer — utilities & event bus (no dependencies) */

/* Native Element.append(null) inserts the literal text "null" — filter nullable
 * children once, globally, so conditional children are safe everywhere. */
if (typeof Element !== 'undefined' && !Element.prototype.__appendSafe) {
  const origAppend = Element.prototype.append;
  Element.prototype.append = function (...nodes) {
    origAppend.call(this, ...nodes.filter(n => n != null && n !== false));
  };
  Element.prototype.__appendSafe = true;
}

let _uidCounter = 0;
export function uid() {
  _uidCounter = (_uidCounter + 1) % 46656;
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + _uidCounter.toString(36);
}

export function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
export function sum(arr) { let t = 0; for (const x of arr) t += x; return t; }
export function groupBy(arr, fn) {
  const m = new Map();
  for (const it of arr) { const k = fn(it); if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
  return m;
}
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function pct(part, whole) { return whole > 0 ? clamp(part / whole, 0, 1) : 0; }
export function throttle(fn, ms) {
  let last = 0, timer = null, lastArgs = null;
  return (...args) => {
    lastArgs = args;
    const run = () => { last = Date.now(); timer = null; fn(...lastArgs); };
    const delta = Date.now() - last;
    if (delta >= ms) run();
    else if (!timer) timer = setTimeout(run, ms - delta);
  };
}
export function debounce(fn, ms) {
  let timer = null;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}
export function downloadFile(name, content, mime = 'application/json') {
  const blob = new Blob([content], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function toCSV(rows) {
  // rows: array of arrays; returns RFC4180 CSV string with BOM-friendly output handled by caller
  return rows.map(r => r.map(cell => {
    const s = String(cell ?? '');
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');
}

export class EventBus {
  constructor() { this._m = new Map(); }
  on(ev, fn) {
    if (!this._m.has(ev)) this._m.set(ev, new Set());
    this._m.get(ev).add(fn);
    return () => this.off(ev, fn);
  }
  off(ev, fn) { const s = this._m.get(ev); if (s) s.delete(fn); }
  emit(ev, payload) {
    const s = this._m.get(ev);
    if (!s) return;
    for (const fn of [...s]) { try { fn(payload); } catch (e) { console.error('[bus]', ev, e); } }
  }
}
