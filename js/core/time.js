/* RBTimer — time helpers: local-day math, Persian/Jalali formatting, digit modes */

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
let _digitsMode = 'fa';           // 'fa' | 'latn'
let _calendar = 'persian';        // 'persian' | 'gregory'
let _weekStart = 6;               // 6 = Saturday (Iran) — 0=Sun..6=Sat

export function setTimePrefs({ digits, calendar, weekStart } = {}) {
  if (digits === 'fa' || digits === 'latn') _digitsMode = digits;
  if (calendar === 'persian' || calendar === 'gregory') _calendar = calendar;
  if (Number.isInteger(weekStart) && weekStart >= 0 && weekStart <= 6) _weekStart = weekStart;
}
export function getWeekStart() { return _weekStart; }

export function faNum(v) {
  const s = String(v);
  return _digitsMode === 'fa' ? s.replace(/[0-9]/g, d => FA_DIGITS[+d]) : s;
}

function locale() {
  let ext = '';
  if (_calendar !== 'persian') ext += '-u-ca-gregory';
  if (_digitsMode === 'latn') ext += (ext ? '-nu-latn' : '-u-nu-latn');
  return 'fa-IR' + ext;
}

/* ---------- local day math (all keys are Gregorian ISO 'YYYY-MM-DD' of LOCAL time) ---------- */
export function dayKey(ts) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
export function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(ts, n) { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }
export function startOfWeek(ts) {
  const soD = startOfDay(ts);
  const dow = new Date(soD).getDay();              // 0=Sun..6=Sat
  const back = (dow - _weekStart + 7) % 7;
  return soD - back * DAY;
}
export function startOfMonth(ts) { const d = new Date(ts); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function startOfYear(ts) { const d = new Date(ts); d.setMonth(0, 1); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function daysBetween(keyA, keyB) {
  const a = new Date(keyA + 'T00:00:00').getTime();
  const b = new Date(keyB + 'T00:00:00').getTime();
  return Math.round((b - a) / DAY);
}
export function dayOfWeek(ts) { return new Date(ts).getDay(); } // 0=Sun..6=Sat
export const WEEKDAY_SHORT = ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش']; // index by getDay(): Sun..Sat
export function weekdayShort(ts) { return WEEKDAY_SHORT[new Date(ts).getDay()]; }

/* ---------- formatting ---------- */
export function pad2(n) { return String(n).padStart(2, '0'); }

/** Countdown text: h:mm:ss (h omitted when 0 unless forceHours). Seconds are CEILED so the display hits 00:00 exactly at deadline. */
export function fmtCountdown(ms, { forceHours = false } = {}) {
  if (!isFinite(ms) || ms <= 0) return faNum(forceHours ? '00:00:00' : '00:00');
  const totalSec = Math.ceil(ms / SEC);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0 || forceHours) return faNum(`${pad2(h)}:${pad2(m)}:${pad2(s)}`);
  return faNum(`${pad2(m)}:${pad2(s)}`);
}

/** Human duration: ۲ ساعت و ۵ دقیقه */
export function fmtDurHuman(ms) {
  if (!isFinite(ms) || ms <= 0) return faNum('۰ دقیقه');
  const totalSec = Math.round(ms / SEC);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts = [];
  if (h > 0) parts.push(faNum(h) + ' ساعت');
  if (m > 0) parts.push(faNum(m) + ' دقیقه');
  if (h === 0 && m === 0) parts.push(faNum(s) + ' ثانیه');
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join(' و ') + ' و ' + parts[parts.length - 1];
}

/** Compact duration for charts/tables: ۲س ۳۰د */
export function fmtDurCompact(ms) {
  if (!isFinite(ms) || ms <= 0) return faNum('۰');
  const totalMin = Math.round(ms / MIN);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (totalMin < 1) return faNum(Math.max(1, Math.round(ms / SEC)) + 'ث');
  if (h === 0) return faNum(m + 'د');
  if (m === 0) return faNum(h + 'س');
  return faNum(`${h}س ${m}د`);
}

export function fmtTime(ts, { withSeconds = false } = {}) {
  const d = new Date(ts);
  const opt = { hour: '2-digit', minute: '2-digit', hour12: false };
  if (withSeconds) opt.second = '2-digit';
  try { return new Intl.DateTimeFormat(locale(), opt).format(d); }
  catch { return faNum(`${pad2(d.getHours())}:${pad2(d.getMinutes())}`); }
}

export function fmtDate(ts, { style = 'medium' } = {}) {
  try {
    return new Intl.DateTimeFormat(locale(), { dateStyle: style }).format(new Date(ts));
  } catch { return dayKey(ts); }
}
export function fmtDateShort(ts) {
  try {
    return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(new Date(ts));
  } catch { return dayKey(ts); }
}
export function fmtWeekday(ts) {
  try { return new Intl.DateTimeFormat(locale(), { weekday: 'long' }).format(new Date(ts)); }
  catch { return ''; }
}
export function fmtMonthShort(ts) {
  try { return new Intl.DateTimeFormat(locale(), { month: 'short' }).format(new Date(ts)); }
  catch { return ''; }
}
/** Full stamp for logs: چهارشنبه ۲۷ دی، ۱۴:۳۵:۰۲ */
export function fmtStamp(ts) {
  return fmtWeekday(ts) + ' ' + fmtDateShort(ts) + '، ' + fmtTime(ts, { withSeconds: true });
}

/** Range label for a [from,to) window */
export function fmtRangeLabel(from, to) {
  const sameDay = dayKey(from) === dayKey(to - 1);
  if (sameDay) return fmtDate(from);
  return fmtDateShort(from) + ' تا ' + fmtDateShort(to - 1);
}
