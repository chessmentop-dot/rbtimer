/* RBTimer — default data: categories, presets, cycle templates, step kinds */

export const DEFAULT_CATEGORIES = [
  { id: 'cat-study', name: 'مطالعه', color: '#8b8cf6', icon: 'book' },
  { id: 'cat-computer', name: 'کار با کامپیوتر', color: '#38bdf8', icon: 'monitor' },
  { id: 'cat-silence', name: 'سکوت و مدیتیشن', color: '#a78bfa', icon: 'sparkles' },
  { id: 'cat-exercise', name: 'ورزش', color: '#34d399', icon: 'activity' },
  { id: 'cat-rest', name: 'استراحت', color: '#fbbf24', icon: 'coffee' },
  { id: 'cat-office', name: 'کار اداری', color: '#22d3ee', icon: 'briefcase' },
  { id: 'cat-learning', name: 'یادگیری', color: '#f472b6', icon: 'graduation' },
  { id: 'cat-other', name: 'سایر', color: '#94a3b8', icon: 'tag' },
];

export const DEFAULT_PRESETS = [
  { id: 'p-25', name: 'پومودورو ۲۵ دقیقه', ms: 25 * 60000, categoryId: 'cat-study' },
  { id: 'p-45', name: 'تمرکز ۴۵ دقیقه', ms: 45 * 60000, categoryId: 'cat-study' },
  { id: 'p-60', name: 'کار ۶۰ دقیقه', ms: 60 * 60000, categoryId: 'cat-computer' },
  { id: 'p-90', name: 'عمیق ۹۰ دقیقه', ms: 90 * 60000, categoryId: 'cat-learning' },
  { id: 'p-b5', name: 'استراحت ۵ دقیقه', ms: 5 * 60000, categoryId: 'cat-rest' },
  { id: 'p-b15', name: 'استراحت ۱۵ دقیقه', ms: 15 * 60000, categoryId: 'cat-rest' },
];

function step(id, name, kind, minutes, transition) {
  return { id, name, kind, durationMs: minutes * 60000, transition };
}

export const DEFAULT_CYCLES = [
  {
    id: 'c-pomodoro', name: 'پومودورو کلاسیک', repeats: 4, transitionDefault: 'auto',
    steps: [step('st1', 'تمرکز', 'focus', 25, 'auto'), step('st2', 'استراحت کوتاه', 'break', 5, 'auto')],
  },
  {
    id: 'c-5217', name: '۵۲ / ۱۷', repeats: 1, transitionDefault: 'auto',
    steps: [step('st1', 'کار عمیق', 'work', 52, 'auto'), step('st2', 'استراحت کامل', 'break', 17, 'auto')],
  },
  {
    id: 'c-dayplan', name: 'برنامه روز کار', repeats: 1, transitionDefault: 'manual',
    steps: [
      step('st1', 'کار با کامپیوتر', 'work', 60, 'auto'),
      step('st2', 'سکوت و استراحت', 'break', 5, 'manual'),
      step('st3', 'مطالعه', 'study', 60, 'auto'),
      step('st4', 'استراحت', 'break', 10, 'manual'),
    ],
  },
];

export const STEP_KINDS = [
  { id: 'work', name: 'کار', color: '#38bdf8' },
  { id: 'study', name: 'مطالعه', color: '#8b8cf6' },
  { id: 'focus', name: 'تمرکز', color: '#22d3ee' },
  { id: 'break', name: 'استراحت', color: '#fbbf24' },
  { id: 'exercise', name: 'ورزش', color: '#34d399' },
  { id: 'other', name: 'سایر', color: '#94a3b8' },
];

export const CATEGORY_COLORS = [
  '#8b8cf6', '#38bdf8', '#22d3ee', '#34d399', '#a3e635', '#fbbf24', '#fb923c', '#f8717f', '#f472b6', '#c084fc', '#94a3b8',
];

export const DEFAULT_SETTINGS = {
  theme: 'dark',              // 'dark' | 'light' | 'auto'
  digits: 'fa',               // 'fa' | 'latn'
  calendar: 'persian',        // 'persian' | 'gregory'
  weekStart: 6,               // Saturday
  confirmStop: true,
  allowPauseWhileLocked: true,
  defaultTransition: 'auto',
  quickAdjust: [1, 5, 10, 15], // minutes
  restReminderMin: 60,
  warnThresholds: [5, 1],      // minutes before deadline
  alarm: {
    enabled: true,
    volume: 0.8,
    repeats: 2,            // legacy (unused) — alarms now loop until stopped
    maxAlarmMin: 20,       // loop auto-expiry cap, configurable in settings
    snoozeMin: 5,
    endSound: 'chime',
    stepSound: 'soft',
    warnSound: 'digital',
    notify: true,
  },
  goals: {
    dailyMin: 240,
    weeklyMin: 1200,
    perCategory: {},          // categoryId → minutes/week
  },
};

export const SOUNDS = [
  { id: 'chime', name: 'چایم دو نتی' },
  { id: 'bell', name: 'زنگ کلاسیک' },
  { id: 'digital', name: 'دیجیتال' },
  { id: 'soft', name: 'آرام' },
  { id: 'arp', name: 'آرپژ صعودی' },
  { id: 'gong', name: 'گانگ' },
];
