/* RBTimer — shared Persian strings & dynamic-label maps (single place, extensible to more locales) */

export const T = {
  appName: 'RB تایمر',
  tagline: 'مدیریت زمان، تایمر و تحلیل رفتار',
  // nav
  nav_timer: 'تایمر',
  nav_cycles: 'چرخه‌ها',
  nav_dashboard: 'داشبورد',
  nav_history: 'تاریخچه',
  nav_analytics: 'تحلیل‌ها',
  nav_settings: 'تنظیمات',
  // statuses
  st_created: 'آماده شروع',
  st_running: 'در حال اجرا',
  st_paused: 'متوقف موقت',
  st_awaiting: 'در انتظار تأیید',
  st_completed: 'تکمیل‌شده',
  st_stopped: 'متوقف‌شده',
  st_aborted: 'لغو‌شده',
  // session end reasons
  reason_user: 'توقف دستی',
  reason_reset: 'بازنشانی',
  reason_auto_stale: 'توقف خودکار (غیبت طولانی)',
  // step kinds (kept in sync with defaults.STEP_KINDS)
  kind_work: 'کار',
  kind_study: 'مطالعه',
  kind_focus: 'تمرکز',
  kind_break: 'استراحت',
  kind_exercise: 'ورزش',
  kind_other: 'سایر',
  // event type labels are in core/logger.js (EVENT_TYPES)
  // misc
  activeTime: 'زمان فعال',
  pausedTime: 'زمان توقف',
  elapsed: 'زمان سپری‌شده',
  planned: 'برنامه‌ریزی‌شده',
  estEnd: 'پایان تخمینی',
  startedAt: 'شروع',
  remaining: 'زمان باقی‌مانده',
  none: 'بدون دسته',
};

export function t(key) {
  return T[key] ?? key;
}

const STATUS_CLASS = {
  created: 'is-created', running: 'is-running', paused: 'is-paused',
  awaiting: 'is-awaiting', completed: 'is-completed', stopped: 'is-stopped', aborted: 'is-aborted',
};
export function statusChip(status) { return STATUS_CLASS[status] || 'is-created'; }
export function statusLabel(status) { return t('st_' + status) || status; }
