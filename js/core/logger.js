/* RBTimer — behavior event logger: append-only, deduped, capped, flushed to storage */
import { uid } from './util.js';

export const MAX_EVENTS = 20000;

/**
 * All event types used by the app. Kept in one place so analytics & UI stay in sync.
 * Nothing personal (keystrokes, notes content, clipboard...) is ever logged — only
 * timer/app interactions, exactly as documented in the privacy section.
 */
export const EVENT_TYPES = {
  session_created: 'ساخت جلسه',
  session_started: 'شروع جلسه',
  session_paused: 'توقف موقت',
  session_resumed: 'ادامه جلسه',
  session_completed: 'پایان موفق جلسه',
  session_stopped: 'توقف دستی جلسه',
  session_reset: 'بازنشانی تایمر',
  session_restored: 'بازیابی جلسه پس از بارگذاری',
  session_note: 'ویرایش یادداشت',
  step_started: 'شروع مرحله',
  step_completed: 'پایان مرحله',
  step_skipped: 'رد کردن مرحله',
  awaiting_started: 'انتظار برای تأیید',
  awaiting_confirmed: 'تأیید و شروع مرحله بعد',
  repeat_completed: 'پایان یک تکرار چرخه',
  cycle_completed: 'تکمیل چرخه',
  time_added: 'افزودن زمان',
  time_reduced: 'کاهش زمان',
  time_set: 'تنظیم مستقیم زمان',
  lock_on: 'قفل تایمر',
  lock_off: 'باز کردن قفل',
  warning_fired: 'هشدار نزدیک به پایان',
  alarm_fired: 'اجرای آلارم',
  alarm_snoozed: 'به‌تعویق انداختن آلارم',
  alarm_stopped: 'قطع آلارم',
  settings_changed: 'تغییر تنظیمات',
  alarm_toggled: 'فعال/غیرفعال کردن آلارم',
  data_exported: 'خروجی گرفتن داده‌ها',
  data_imported: 'ورود داده‌ها',
  data_cleared: 'حذف داده‌ها',
  sample_created: 'درج داده نمونه',
  break_reminder: 'یادآوری استراحت',
};

export function createLogger(storage, now = () => Date.now()) {
  let cache = null;

  function all() {
    if (!cache) cache = storage.read('events', []) || [];
    return cache;
  }
  function flush() {
    if (cache) storage.write('events', cache);
  }

  /**
   * log(type, info) → record | null (null = deduped)
   * info: { sessionId, stepId, before, after, deltaMs, meta }
   */
  function log(type, info = {}) {
    const t = now();
    const rec = {
      id: uid(), t, type,
      sessionId: info.sessionId ?? null,
      stepId: info.stepId ?? null,
      before: info.before ?? null,
      after: info.after ?? null,
      deltaMs: info.deltaMs ?? null,
      meta: info.meta ?? null,
    };
    const arr = all();
    const last = arr[arr.length - 1];
    // exact-duplicate guard (same kind of action on the same target within 1.2s)
    if (last && last.type === rec.type && last.sessionId === rec.sessionId && last.stepId === rec.stepId
      && last.deltaMs === rec.deltaMs && last.before === rec.before && (t - last.t) < 1200) return null;
    arr.push(rec);
    if (arr.length > MAX_EVENTS) arr.splice(0, arr.length - MAX_EVENTS);
    flush();
    return rec;
  }

  function query(fn) { return all().filter(fn); }
  function forSession(sessionId) { return all().filter(e => e.sessionId === sessionId); }
  function clear() { cache = []; flush(); }
  function size() { return all().length; }
  function replaceAll(list) { cache = (list || []).slice(-MAX_EVENTS); flush(); }

  return { log, all, flush, query, forSession, clear, size, replaceAll };
}
