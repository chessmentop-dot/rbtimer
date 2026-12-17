/* RBTimer — Analytics Dashboard: KPIs, daily bars, categories, heatmap, trends, goals */
import { el, btn, chip, kpi, segmented } from '../components.js';
import { icon } from '../icons.js';
import { AppBus, State, storage } from '../../state.js';
import {
  rangeStats, dailyBuckets, heatmap as heatmapGrid, streaks,
  categoryBreakdown, trendBuckets, goalsStatus, adherenceStats,
} from '../../core/analytics.js';
import { barChart, lineChart, donut, heatmapChart, goalRing, hBars } from '../charts.js';
import { fmtDurCompact, fmtDurHuman, dayKey, startOfDay, startOfWeek, startOfMonth, startOfYear, DAY, fmtRangeLabel, fmtWeekday } from '../../core/time.js';

const RANGES = [
  { id: 'today', label: 'امروز' },
  { id: 'yesterday', label: 'دیروز' },
  { id: '7d', label: '۷ روز' },
  { id: 'week', label: 'این هفته' },
  { id: '30d', label: '۳۰ روز' },
  { id: 'month', label: 'این ماه' },
  { id: 'year', label: 'امسال' },
  { id: 'custom', label: 'سفارشی' },
];

function rangeBounds(id, custom) {
  const now = Date.now();
  const day0 = startOfDay(now);
  switch (id) {
    case 'today': return [day0, day0 + DAY];
    case 'yesterday': return [day0 - DAY, day0];
    case '7d': return [day0 - 6 * DAY, day0 + DAY];
    case 'week': return [startOfWeek(now), startOfWeek(now) + 7 * DAY];
    case '30d': return [day0 - 29 * DAY, day0 + DAY];
    case 'month': return [startOfMonth(now), startOfMonth(now) + 31 * DAY];
    case 'year': return [startOfYear(now), startOfYear(now) + 366 * DAY];
    case 'custom': return [custom.from, custom.to + DAY];
    default: return [day0, day0 + DAY];
  }
}

export function renderDashboardView(root) {
  const unsubs = [];
  const un = fn => unsubs.push(fn);
  root.innerHTML = '';

  let rangeId = '7d';
  let custom = { from: startOfDay(Date.now()) - 6 * DAY, to: startOfDay(Date.now()) };

  const head = el('div', { class: 'page-head' },
    el('div', { class: 'page-head-text' }, el('h2', { text: 'داشبورد' })));
  const rangeChips = el('div', { class: 'range-chips' });
  RANGES.forEach(r => {
    rangeChips.append(chip(r.label, {
      active: r.id === rangeId,
      onclick: () => {
        rangeId = r.id;
        rangeChips.querySelectorAll('.chip').forEach(c => c.classList.remove('is-active'));
        rangeChips.children[RANGES.findIndex(x => x.id === rangeId)].classList.add('is-active');
        customRow.style.display = rangeId === 'custom' ? 'flex' : 'none';
        renderAll();
      },
    }));
  });
  head.append(rangeChips);

  const customRow = el('div', { class: 'custom-range', style: { display: 'none' } });
  let fromIn = el('input', { type: 'date', class: 'input date', value: dayKey(custom.from) });
  let toIn = el('input', { type: 'date', class: 'input date', value: dayKey(custom.to) });
  customRow.append(
    el('label', { class: 'cr-field' }, 'از:', fromIn),
    el('label', { class: 'cr-field' }, 'تا:', toIn),
    btn('اعمال', { kind: 'soft', size: 'sm', onclick: () => {
      if (fromIn.value && toIn.value) {
        custom = { from: new Date(fromIn.value + 'T00:00:00').getTime(), to: new Date(toIn.value + 'T00:00:00').getTime() };
        renderAll();
      }
    } }),
  );
  head.append(customRow);
  root.append(head);

  const body = el('div', { class: 'dash-grid' });
  root.append(body);

  function readSessions() { return storage.read('sessions', []) || []; }

  function renderAll() {
    const [from, to] = rangeBounds(rangeId, custom);
    const sessions = readSessions();
    const stats = rangeStats(sessions, from, to);
    const now = Date.now();

    /* ---- KPI row ---- */
    const kpis = el('div', { class: 'kpi-grid' });
    kpis.append(
      kpi({ label: 'زمان فعال', value: fmtDurCompact(stats.activeMs), sub: fmtDurHuman(stats.activeMs), ic: 'zap', tone: 'accent' }),
      kpi({ label: 'زمان سپری‌شده', value: fmtDurCompact(stats.elapsedMs), ic: 'clock' }),
      kpi({ label: 'زمان توقف', value: fmtDurCompact(stats.pausedMs), ic: 'pause', tone: 'warn' }),
      kpi({ label: 'جلسات', value: String(stats.sessions), sub: `${stats.completed} کامل · ${stats.stopped + stats.aborted} ناتمام`, ic: 'layers' }),
      kpi({ label: 'نرخ تکمیل', value: Math.round(stats.completionRate * 100) + '٪', ic: 'check', tone: stats.completionRate >= 0.7 ? 'good' : '' }),
      kpi({ label: 'میانگین جلسه', value: fmtDurCompact(stats.avgActiveMs), ic: 'analytics' }),
      kpi({ label: 'طولانی‌ترین', value: fmtDurCompact(stats.longestActiveMs), ic: 'trophy', tone: 'good' }),
      kpi({ label: 'چرخه‌های کامل', value: String(stats.cyclesCompleted), ic: 'cycles' }),
      kpi({
        label: 'اختلاف برنامه/واقعیت', ic: 'target',
        value: stats.plannedDeltaMs == null ? '—' : (stats.plannedDeltaMs >= 0 ? '+' : '−') + fmtDurCompact(Math.abs(stats.plannedDeltaMs)),
        sub: stats.adherence != null ? `پایبندی: ${Math.round(stats.adherence * 100)}٪` : 'بدون جلسهٔ کامل‌شده',
      }),
    );

    /* ---- daily bars ---- */
    const dailyCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('analytics', 16), el('span', { text: 'فعالیت روزانه (فعال / توقف)' })));
    const days = [];
    const span = Math.max(1, Math.min(60, Math.round((to - from) / DAY)));
    const stepD = span > 40 ? 7 : span > 20 ? 2 : 1;
    for (let i = 0; i < span; i += stepD) {
      const f = from + i * DAY;
      const t2 = Math.min(to, f + stepD * DAY);
      const st = rangeStats(sessions, f, t2);
      days.push({
        label: fmtWeekday(f) === 'جمعه' ? 'ج' : new Date(f).getDate() % 5 === 0 || i === 0 || stepD > 1 ? String(new Date(f).getDate()) : '',
        tip: fmtRangeLabel(f, Math.min(t2, to)),
        a: st.activeMs, b: st.pausedMs,
      });
    }
    if (days.length) dailyCard.append(barChart({ items: days, height: 210, series: ['a', 'b'], names: { a: 'فعال', b: 'توقف' }, labelEvery: 1 }));
    else dailyCard.append(el('div', { class: 'muted pad', text: 'داده‌ای در این بازه نیست' }));

    /* ---- categories ---- */
    const catCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('tag', 16), el('span', { text: 'توزیع دسته‌بندی‌ها' })));
    const cats = categoryBreakdown(sessions, from, to, State.categories);
    if (cats.items.length) {
      catCard.append(donut({
        items: cats.items.map(c => ({ label: c.name, value: c.ms, color: c.color })),
        centerValue: fmtDurCompact(cats.total), centerLabel: 'مجموع',
      }));
    } else catCard.append(el('div', { class: 'muted pad', text: 'داده‌ای نیست' }));

    /* ---- heatmap + streaks ---- */
    const heatCard = el('section', { class: 'card wide' },
      el('div', { class: 'card-head' }, icon('calendar', 16), el('span', { text: 'تقویم حرارتی فعالیت (۲۶ هفته)' })));
    heatCard.append(heatmapChart(heatmapGrid(sessions, now, 26)));
    const allDays = dailyBuckets(sessions, from - 120 * DAY, to);
    const streak = streaks(allDays, now);
    heatCard.append(el('div', { class: 'streak-row' },
      el('span', { class: 'streak-chip' }, icon('flame', 15), ` زنجیرهٔ فعلی: ${streak.current} روز`),
      el('span', { class: 'streak-chip' }, icon('trophy', 15), ` بهترین زنجیره: ${streak.best} روز`),
    ));

    /* ---- goals ---- */
    const goalCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('target', 16), el('span', { text: 'اهداف' })));
    const goals = goalsStatus(sessions, State.settings.goals, now, State.categories);
    const goalBox = el('div', { class: 'goal-box' });
    if (goals.dailyGoal > 0) goalBox.append(goalRing({ label: 'هدف روزانه', value: goals.todayActive, goal: goals.dailyGoal, color: 'var(--accent)' }));
    if (goals.weeklyGoal > 0) goalBox.append(goalRing({ label: 'هدف هفتگی', value: goals.weekActive, goal: goals.weeklyGoal, color: 'var(--accent2)' }));
    if (!goalBox.children.length) goalBox.append(el('div', { class: 'muted pad', text: 'هدفی تعریف نشده — از تنظیمات اضافه کنید' }));
    goalCard.append(goalBox);
    if (goals.perCategory.length) {
      goalCard.append(el('div', { class: 'sub-title', text: 'اهداف هفتگی دسته‌ها' }));
      goalCard.append(hBars({ items: goals.perCategory.map(p => ({ label: p.name, value: p.ms, color: p.color })), fmt: fmtDurCompact }));
    }

    /* ---- trend ---- */
    const trendCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('analytics', 16), el('span', { text: 'روند هفتگی (۸ هفته)' })));
    const weeks = trendBuckets(dailyBuckets(sessions, now - 56 * DAY, now + DAY), 'week', 8, now);
    trendCard.append(lineChart({ items: weeks.map(w => ({ label: fmtRangeLabel(w.from, w.from + 6 * DAY), tip: fmtRangeLabel(w.from, w.from + 6 * DAY), value: w.activeMs })) }));

    /* ---- adherence quick ---- */
    const ad = adherenceStats(sessions, from, to);
    const adCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('check', 16), el('span', { text: 'پایبندی به برنامه' })));
    if (ad.count) {
      adCard.append(el('div', { class: 'adher-summary' },
        el('span', { class: 'big-num', text: Math.round(ad.avgRatio * 100) + '٪' }),
        el('span', { class: 'muted', text: `میانگین نسبت زمان واقعی به برنامه‌ریزی‌شده (${ad.count} جلسهٔ کامل)` }),
      ));
      adCard.append(hBars({
        items: ad.rows.slice(-12).map(r => ({
          label: r.name.length > 18 ? r.name.slice(0, 18) + '…' : r.name,
          value: r.actualMs, color: r.ratio >= 0.9 ? 'var(--ok)' : r.ratio >= 0.6 ? 'var(--warn)' : 'var(--danger)',
        })),
      }));
    } else adCard.append(el('div', { class: 'muted pad', text: 'جلسهٔ کامل‌شده‌ای در این بازه نیست' }));

    body.innerHTML = '';
    body.append(kpis, dailyCard, catCard, heatCard, goalCard, trendCard, adCard);
  }

  renderAll();
  un(AppBus.on('timer:completed', renderAll));
  un(AppBus.on('timer:stopped', renderAll));
  un(AppBus.on('data:changed', renderAll));
  un(AppBus.on('settings:changed', renderAll));
  un(AppBus.on('app:visible', renderAll));

  return () => unsubs.forEach(f => f());
}
