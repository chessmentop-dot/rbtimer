/* RBTimer — Analytics: hourly/weekday patterns, pause & edit behavior, adherence, compare ranges, insights */
import { el, btn, chip, kpi, segmented, modal } from '../components.js';
import { icon } from '../icons.js';
import { AppBus, State, storage, logger } from '../../state.js';
import {
  rangeStats, hourlyHistogram, weekdayHistogram, pauseStats, editStats,
  adherenceStats, insights as computeInsights, compareStats, dailyBuckets,
} from '../../core/analytics.js';
import { vHist, hBars } from '../charts.js';
import { downloadFile, toCSV } from '../../core/util.js';
import { EVENT_TYPES as EVENT_TYPE_LABELS } from '../../core/logger.js';
import {
  fmtDurCompact, fmtDurHuman, dayKey, startOfDay, DAY, fmtRangeLabel, fmtWeekday,
  WEEKDAY_SHORT, fmtStamp, faNum,
} from '../../core/time.js';

const DOW_NAMES = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه'];

const QUICK = [
  { id: '7d', label: '۷ روز', days: 7 },
  { id: '30d', label: '۳۰ روز', days: 30 },
  { id: '90d', label: '۳ ماه', days: 90 },
  { id: 'all', label: 'همه', days: 0 },
];

export function renderAnalyticsView(root) {
  const unsubs = [];
  const un = fn => unsubs.push(fn);
  root.innerHTML = '';

  let rangeId = '30d';

  const head = el('div', { class: 'page-head' },
    el('div', { class: 'page-head-text' },
      el('h2', { text: 'تحلیل رفتار' }),
      el('p', { class: 'muted', text: 'همهٔ تحلیل‌ها از رویدادها و جلسات واقعی ثبت‌شده در همین دستگاه محاسبه می‌شوند.' })));
  const chips = el('div', { class: 'range-chips' });
  const body = el('div', { class: 'analytics-body' });
  head.append(chips);
  root.append(head, body);

  QUICK.forEach(q => {
    chips.append(chip(q.label, {
      active: q.id === rangeId,
      onclick: () => {
        rangeId = q.id;
        chips.querySelectorAll('.chip').forEach(c => c.classList.remove('is-active'));
        chips.children[QUICK.findIndex(x => x.id === rangeId)].classList.add('is-active');
        render();
      },
    }));
  });

  function bounds() {
    const now = Date.now();
    const day0 = startOfDay(now);
    const q = QUICK.find(x => x.id === rangeId);
    if (q.days === 0) {
      const sessions = storage.read('sessions', []) || [];
      const first = sessions.length ? Math.min(...sessions.map(s => s.startedAt ?? Date.now())) : day0;
      return [first, day0 + DAY];
    }
    return [day0 - (q.days - 1) * DAY, day0 + DAY];
  }

  function render() {
    const [from, to] = bounds();
    const sessions = storage.read('sessions', []) || [];
    const events = storage.read('events', []) || [];
    const stats = rangeStats(sessions, from, to);
    const now = Date.now();
    body.innerHTML = '';

    if (stats.activeSessions === 0) {
      body.append(el('div', { class: 'card empty-analytics' },
        icon('analytics', 30),
        el('h3', { text: 'هنوز داده‌ای برای تحلیل نیست' }),
        el('p', { class: 'muted', text: 'چند جلسه اجرا کنید تا الگوهای زمانی شما اینجا نمایان شود. برای تجربهٔ سریع، از تنظیمات «دادهٔ نمونه» را بارگذاری کنید.' })));
      return;
    }

    /* ---------- insight cards ---------- */
    const ins = computeInsights(sessions, events, State.categories, from, to, now);
    const insightRow = el('div', { class: 'insight-row' });
    for (const item of ins) {
      let card = null;
      switch (item.type) {
        case 'peak_hour': card = mk('clock', 'ساعت پربازده', `بیشترین تمرکز شما بین ${faNum(item.hour)}:۰۰ تا ${faNum((item.hour + 1) % 24)}:۰۰ است (${fmtDurCompact(item.ms)} فعال).`); break;
        case 'peak_weekday': card = mk('calendar', 'روز پربازده', `${DOW_NAMES[item.dow]} پرکارترین روز هفتهٔ شماست (${fmtDurCompact(item.ms)} فعال).`); break;
        case 'top_category': card = mk('tag', 'فعالیت غالب', `«${item.name}» بیشترین سهم زمان را دارد (${Math.round(item.pct * 100)}٪ کل).`); break;
        case 'pause': card = mk('pause', 'الگوی وقفه‌ها', `${item.count} وقفه با میانگین ${fmtDurHuman(item.avgMs)} — مجموعاً ${fmtDurHuman(item.totalMs)}.`); break;
        case 'edits': card = mk('zap', 'مدیریت زندهٔ زمان', `${item.adds} بار افزودن و ${item.reduces} بار کاهش زمان (خالص ${(item.netMs >= 0 ? '+' : '−') + fmtDurCompact(Math.abs(item.netMs))}).`); break;
        case 'adherence': card = mk('target', 'پایبندی به برنامه', `میانگین اجرای برنامه: ${Math.round(item.avgRatio * 100)}٪ — میانگین اختلاف ${(item.avgDeltaMs >= 0 ? '+' : '−') + fmtDurCompact(Math.abs(item.avgDeltaMs))}.`); break;
        case 'completion': card = mk('check', 'نرخ تکمیل', `${Math.round(item.rate * 100)}٪ جلسات کامل شده (${item.completed} از ${item.total}).`); break;
        case 'streak': card = mk('flame', 'زنجیرهٔ روزها', `زنجیرهٔ فعلی ${item.current} روز — بهترین رکورد ${item.best} روز.`); break;
      }
      if (card) insightRow.append(card);
    }
    if (insightRow.children.length) {
      body.append(el('div', { class: 'sub-title' }, icon('sparkles', 16), ' بینش‌های خودکار'), insightRow);
    }

    /* ---------- hourly ---------- */
    const hours = hourlyHistogram(sessions, from, to);
    let peak = -1;
    for (let i = 0; i < 24; i++) if (hours[i] > 0 && (peak < 0 || hours[i] > hours[peak])) peak = i;
    const hourCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('clock', 16), el('span', { text: 'ساعات پرفعالیت روزانه' })));
    hourCard.append(vHist({
      values: hours,
      labels: hours.map((_, i) => faNum(i)),
      markIndex: peak,
      tipFmt: fmtDurCompact,
    }));
    body.append(hourCard);

    /* ---------- weekday ---------- */
    const dows = weekdayHistogram(sessions, from, to);
    // reorder for display: weekStart (Sat=6) first
    const ws = Number(State.settings.weekStart) || 6;
    const order = []; for (let i = 0; i < 7; i++) order.push((ws + i) % 7);
    let dPeak = -1;
    order.forEach((d, i) => { if (dows[d] > 0 && (dPeak < 0 || dows[d] > dows[order[dPeak]])) dPeak = i; });
    const dowCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('calendar', 16), el('span', { text: 'الگوی روزهای هفته' })));
    dowCard.append(vHist({
      values: order.map(d => dows[d]),
      labels: order.map(d => WEEKDAY_SHORT[d]),
      markIndex: dPeak,
    }));
    body.append(dowCard);

    /* ---------- pause analysis ---------- */
    const ps = pauseStats(sessions, from, to);
    const pauseCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('pause', 16), el('span', { text: 'تحلیل وقفه‌ها (Pause)' })));
    pauseCard.append(el('div', { class: 'mini-kpis' },
      kpi({ label: 'تعداد وقفه‌ها', value: String(ps.count) }),
      kpi({ label: 'میانگین هر وقفه', value: fmtDurCompact(ps.avgMs) }),
      kpi({ label: 'مجموع توقف', value: fmtDurCompact(ps.totalMs) }),
      kpi({ label: 'میانگین در هر جلسه', value: faNum(ps.avgPerSession.toFixed(1)) }),
    ));
    body.append(pauseCard);

    /* ---------- edit behavior ---------- */
    const es = editStats(events, from, to);
    const editCard = el('section', { class: 'card' },
      el('div', { class: 'card-head' }, icon('zap', 16), el('span', { text: 'ویرایش زندهٔ زمان' })));
    editCard.append(el('div', { class: 'mini-kpis' },
      kpi({ label: 'افزودن زمان', value: `${es.adds} بار`, sub: '+' + fmtDurCompact(es.addedMs), tone: 'good' }),
      kpi({ label: 'کاهش زمان', value: `${es.reduces} بار`, sub: '−' + fmtDurCompact(es.reducedMs), tone: 'warn' }),
      kpi({ label: 'خالص تغییر', value: (es.netMs >= 0 ? '+' : '−') + fmtDurCompact(Math.abs(es.netMs)) }),
      kpi({ label: 'میانگین هر تغییر', value: fmtDurCompact(es.count ? (es.addedMs + es.reducedMs) / es.count : 0) }),
    ));
    body.append(editCard);

    /* ---------- adherence per session ---------- */
    const ad = adherenceStats(sessions, from, to);
    if (ad.count) {
      const adCard = el('section', { class: 'card wide' },
        el('div', { class: 'card-head' }, icon('target', 16), el('span', { text: 'برنامه‌ریزی‌شده در برابر واقعی' })));
      adCard.append(hBars({
        items: ad.rows.slice(-15).map(r => ({
          label: r.name, value: r.actualMs,
          color: r.ratio >= 0.95 ? 'var(--ok)' : r.ratio >= 0.7 ? 'var(--warn)' : 'var(--danger)',
        })),
        fmt: fmtDurCompact,
      }));
      adCard.append(el('div', { class: 'muted tiny pad-h', text: 'سبز: ≥۹۵٪ برنامه · زرد: ۷۰–۹۵٪ · قرمز: کمتر' }));
      body.append(adCard);
    }

    /* ---------- compare two ranges ---------- */
    const cmpCard = el('section', { class: 'card wide' },
      el('div', { class: 'card-head' }, icon('analytics', 16), el('span', { text: 'مقایسهٔ دو بازه' })));
    let selA = '30d', selB = '30d';
    const mkSel = (label, val, onch) => {
      const s = el('select', { class: 'input select' });
      for (const d of [7, 14, 30, 60, 90]) s.append(el('option', { value: d, text: `${d} روز گذشته` }));
      s.value = val;
      s.addEventListener('change', () => onch(Number(s.value)));
      return el('label', { class: 'cr-field' }, label, s);
    };
    const tbody = el('div', { class: 'compare-table' });
    const renderCompare = () => {
      const now = Date.now();
      const day0 = startOfDay(now);
      const A = { from: day0 - (selA - 1) * DAY, to: day0 + DAY };
      const B = { from: day0 - selA - (selB - 1) * DAY, to: day0 - selA + DAY };
      const rows = compareStats(sessions, A, B);
      tbody.innerHTML = '';
      tbody.append(el('div', { class: 'cmp-row head' },
        el('span', { text: 'شاخص' }),
        el('span', { text: fmtRangeLabel(A.from, A.to - 1) }),
        el('span', { text: fmtRangeLabel(B.from, B.to - 1) }),
        el('span', { text: 'تغییر' }),
      ));
      rows.forEach(r => {
        const deltaTxt = r.delta == null ? '—' : `${r.delta >= 0 ? '+' : '−'}${Math.abs(Math.round(r.delta * 100))}٪`;
        tbody.append(el('div', { class: 'cmp-row' },
          el('span', { text: r.label }),
          el('span', { text: fmtVal(r, false) }),
          el('span', { text: fmtVal(r, true) }),
          el('span', { class: r.delta == null ? '' : r.delta >= 0 ? 'up' : 'down', text: deltaTxt }),
        ));
      });
    };
    const DUR_KEYS = ['activeMs', 'avgActiveMs', 'pausedMs'];
    function fmtVal(r, isB) {
      const v = isB ? r.b : r.a;
      if (r.fmtPct) return Math.round((v || 0) * 100) + '٪';
      if (r.key && DUR_KEYS.includes(r.key)) return fmtDurCompact(v || 0);
      return faNum(String(Math.round(v || 0)));
    }
    cmpCard.append(el('div', { class: 'compare-pickers' },
      mkSel('بازهٔ تازه', selA, v => { selA = v; renderCompare(); }),
      mkSel('بازهٔ مرجع', '30', v => { selB = v; renderCompare(); }),
    ));
    renderCompare();
    cmpCard.append(tbody);
    body.append(cmpCard);

    /* ---------- export events ---------- */
    const expRow = el('div', { class: 'export-row' },
      btn('خروجی CSV رویدادها', { kind: 'ghost', icon: 'download', onclick: () => exportEventsCSV(from, to) }),
      btn('خروجی CSV جلسات', { kind: 'ghost', icon: 'download', onclick: () => exportSessionsCSV(sessions, from, to) }),
    );
    body.append(expRow);

    function mk(ic, title, text) {
      return el('div', { class: 'insight-card' },
        el('div', { class: 'insight-head' }, icon(ic, 16), el('b', { text: title })),
        el('p', { text }));
    }
  }

  render();
  un(AppBus.on('timer:completed', render));
  un(AppBus.on('timer:stopped', render));
  un(AppBus.on('data:changed', render));
  un(AppBus.on('app:visible', render));
  un(AppBus.on('settings:changed', render));

  return () => unsubs.forEach(f => f());
}

/* ---------------- CSV exports ---------------- */
function exportSessionsCSV(sessions, from, to) {
  const rows = [['نام', 'نوع', 'دسته', 'تاریخ', 'شروع', 'پایان', 'برنامه‌ریزی‌شده(دقیقه)', 'فعال(دقیقه)', 'توقف(دقیقه)', 'سپری‌شده(دقیقه)', 'افزوده(دقیقه)', 'کاهش(دقیقه)', 'وقفه‌ها', 'ویرایش‌ها', 'وضعیت']];
  for (const s of sessions) {
    if (!s.startedAt || s.startedAt < from || s.startedAt >= to) continue;
    rows.push([
      s.name, s.mode === 'cycle' ? 'چرخه' : 'تایمر',
      (State.categories.find(c => c.id === s.categoryId) || {}).name || '—',
      dayKey(s.startedAt),
      new Date(s.startedAt).toLocaleTimeString('fa-IR'),
      s.endedAt ? new Date(s.endedAt).toLocaleTimeString('fa-IR') : '—',
      Math.round((s.plannedMs || 0) / 60000),
      Math.round((s.activeMs || 0) / 60000),
      Math.round((s.pausedMs || 0) / 60000),
      Math.round((s.elapsedMs || 0) / 60000),
      Math.round((s.addedMs || 0) / 60000),
      Math.round((s.reducedMs || 0) / 60000),
      s.pausesCount || 0, s.editsCount || 0, s.status,
    ]);
  }
  downloadFile(`rbtimer-sessions-${dayKey(Date.now())}.csv`, '\uFEFF' + toCSV(rows), 'text/csv');
  logger.log('data_exported', { meta: { kind: 'sessions-csv' } });
}

function exportEventsCSV(from, to) {
  const events = (storage.read('events', []) || []).filter(e => e.t >= from && e.t < to);
  const rows = [['زمان', 'رویداد', 'شناسه جلسه', 'مرحله', 'قبل', 'بعد', 'مقدار(دقیقه)', 'جزئیات']];
  for (const e of events) {
    rows.push([
      fmtStamp(e.t), EVENT_TYPE_LABELS[e.type] || e.type,
      e.sessionId || '', e.stepId || '',
      e.before ?? '', e.after ?? '',
      e.deltaMs != null ? Math.round(e.deltaMs / 60000 * 100) / 100 : '',
      e.meta ? JSON.stringify(e.meta) : '',
    ]);
  }
  downloadFile(`rbtimer-events-${dayKey(Date.now())}.csv`, '\uFEFF' + toCSV(rows), 'text/csv');
  logger.log('data_exported', { meta: { kind: 'events-csv' } });
}
