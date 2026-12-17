/* RBTimer — bootstrap: shell init, views registration, audio unlock, PWA service worker */
import { Shell } from './ui/shell.js';
import { renderTimerView } from './ui/views/home.js';
import { renderCyclesView } from './ui/views/cycles.js';
import { renderDashboardView } from './ui/views/dashboard.js';
import { renderAnalyticsView } from './ui/views/analytics.js';
import { renderHistoryView } from './ui/views/history.js';
import { renderSettingsView } from './ui/views/settings.js';
import { alarm } from './runtime.js';
import { toast } from './ui/components.js';

const views = {
  timer: { title: 'تایمر', render: renderTimerView },
  cycles: { title: 'چرخه‌های زمانی', render: renderCyclesView },
  dashboard: { title: 'داشبورد', render: renderDashboardView },
  history: { title: 'تاریخچه جلسات', render: renderHistoryView },
  analytics: { title: 'تحلیل رفتار', render: renderAnalyticsView },
  settings: { title: 'تنظیمات', render: renderSettingsView },
};

Shell.init({ views });

/* browsers require a user gesture before audio; unlock on the first interaction */
const unlock = () => {
  alarm.ensureUnlocked();
  document.removeEventListener('pointerdown', unlock);
};
document.addEventListener('pointerdown', unlock);

/* storage quota warning */
document.addEventListener('rbtimer:quota', () => {
  toast('فضای ذخیره‌سازی پر است — خروجی بگیرید و داده‌های قدیمی را پاک کنید', { kind: 'warn', duration: 8000 });
});

/* PWA */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => {
      console.warn('[rbtimer] service worker registration skipped:', err.message);
    });
  });
}
