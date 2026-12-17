/* RBTimer — History: searchable/filterable session list + full session details with event timeline */
import { el, btn, iconBtn, modal, confirmDialog, toast, chip, statusBadge, emptyState, kpi } from '../components.js';
import { icon } from '../icons.js';
import { Shell } from '../shell.js';
import { engine } from '../../runtime.js';
import { AppBus, State, storage, logger } from '../../state.js';
import { fmtDurCompact, fmtDurHuman, fmtTime, fmtDate, fmtStamp, dayKey, startOfDay, DAY, faNum } from '../../core/time.js';
import { downloadFile, toCSV, escapeHtml } from '../../core/util.js';
import { EVENT_TYPES } from '../../core/logger.js';
import { rangeStats } from '../../core/analytics.js';

const PAGE_SIZE = 25;

export function renderHistoryView(root) {
  const unsubs = [];
  const un = fn => unsubs.push(fn);
  root.innerHTML = '';

  const state = {
    q: '', status: 'all', type: 'all', cat: 'all',
    from: null, to: null, sort: 'new', page: 0,
  };

  const head = el('div', { class: 'page-head' },
    el('div', { class: 'page-head-text' },
      el('h2', { text: 'تاریخچه جلسات' }),
      el('p', { class: 'muted', text: 'روی هر جلسه بزنید تا جزئیات کامل و تایم‌لاین رویدادها را ببینید.' })),
    el('div', { class: 'head-actions' },
      btn('خروجی CSV', { kind: 'ghost', icon: 'download', onclick: () => exportCSV() }),
    ));

  /* ---- filters ---- */
  const searchIn = el('input', { class: 'input search', placeholder: 'جست‌وجو در نام جلسه…' });
  searchIn.addEventListener('input', () => { state.q = searchIn.value.trim(); state.page = 0; renderList(); });
  const statusSel = el('select', { class: 'input select' },
    el('option', { value: 'all', text: 'همهٔ وضعیت‌ها' }),
    el('option', { value: 'completed', text: 'تکمیل‌شده' }),
    el('option', { value: 'stopped', text: 'متوقف‌شده' }),
    el('option', { value: 'aborted', text: 'لغو‌شده' }));
  statusSel.value = state.status;
  statusSel.addEventListener('change', () => { state.status = statusSel.value; state.page = 0; renderList(); });
  const typeSel = el('select', { class: 'input select' },
    el('option', { value: 'all', text: 'همهٔ انواع' }),
    el('option', { value: 'standalone', text: 'تایمر ساده' }),
    el('option', { value: 'cycle', text: 'چرخه' }));
  typeSel.addEventListener('change', () => { state.type = typeSel.value; state.page = 0; renderList(); });
  const catSel = el('select', { class: 'input select' },
    el('option', { value: 'all', text: 'همهٔ دسته‌ها' }));
  State.categories.forEach(c => catSel.append(el('option', { value: c.id, text: c.name })));
  catSel.addEventListener('change', () => { state.cat = catSel.value; state.page = 0; renderList(); });
  const fromIn = el('input', { type: 'date', class: 'input date' });
  const toIn = el('input', { type: 'date', class: 'input date' });
  fromIn.addEventListener('change', () => { state.from = fromIn.value ? new Date(fromIn.value + 'T00:00:00').getTime() : null; state.page = 0; renderList(); });
  toIn.addEventListener('change', () => { state.to = toIn.value ? new Date(toIn.value + 'T00:00:00').getTime() + DAY : null; state.page = 0; renderList(); });
  const sortSel = el('select', { class: 'input select' },
    el('option', { value: 'new', text: 'جدیدترین' }),
    el('option', { value: 'old', text: 'قدیمی‌ترین' }),
    el('option', { value: 'long', text: 'طولانی‌ترین (فعال)' }),
    el('option', { value: 'short', text: 'کوتاه‌ترین (فعال)' }));
  sortSel.addEventListener('change', () => { state.sort = sortSel.value; renderList(); });
  const quickChips = el('div', { class: 'range-chips' },
    chip('امروز', { onclick: () => { setQuick(0, 0); } }),
    chip('۷ روز', { onclick: () => { setQuick(6, 0); } }),
    chip('۳۰ روز', { onclick: () => { setQuick(29, 0); } }),
    chip('پاک کردن بازه', { onclick: () => { state.from = state.to = null; fromIn.value = toIn.value = ''; state.page = 0; renderList(); } }),
  );
  function setQuick(back, fwd) {
    state.from = startOfDay(Date.now()) - back * DAY;
    state.to = startOfDay(Date.now()) + (fwd + 1) * DAY;
    fromIn.value = dayKey(state.from);
    toIn.value = dayKey(startOfDay(Date.now()) + fwd * DAY);
    state.page = 0;
    renderList();
  }

  const filters = el('div', { class: 'filters card' },
    el('div', { class: 'filters-row' }, searchIn, statusSel, typeSel, catSel, sortSel),
    el('div', { class: 'filters-row' }, quickChips, el('span', { class: 'muted tiny', text: 'از' }), fromIn, el('span', { class: 'muted tiny', text: 'تا' }), toIn),
  );

  const statsBar = el('div', { class: 'mini-kpis history-stats' });
  const listWrap = el('div', { class: 'history-list' });
  const pager = el('div', { class: 'pager' });

  root.append(head, filters, statsBar, listWrap, pager);

  function readSessions() { return storage.read('sessions', []) || []; }

  function filtered() {
    let list = readSessions().filter(s => s.startedAt != null);
    if (state.q) list = list.filter(s => (s.name || '').includes(state.q) || (s.tags || []).some(tg => tg.includes(state.q)));
    if (state.status !== 'all') list = list.filter(s => s.status === state.status);
    if (state.type !== 'all') list = list.filter(s => s.mode === state.type);
    if (state.cat !== 'all') list = list.filter(s => s.categoryId === state.cat);
    if (state.from != null) list = list.filter(s => s.startedAt >= state.from);
    if (state.to != null) list = list.filter(s => s.startedAt < state.to);
    const active = s => s.activeMs || 0;
    list.sort((a, b) =>
      state.sort === 'new' ? b.startedAt - a.startedAt :
      state.sort === 'old' ? a.startedAt - b.startedAt :
      state.sort === 'long' ? active(b) - active(a) : active(a) - active(b));
    return list;
  }

  function renderList() {
    const list = filtered();
    const stats = rangeStats(list, 0, Infinity);
    statsBar.innerHTML = '';
    statsBar.append(
      kpi({ label: 'نتیجه', value: faNum(String(list.length)), ic: 'history' }),
      kpi({ label: 'مجموع فعال', value: fmtDurCompact(stats.activeMs), ic: 'zap' }),
      kpi({ label: 'کامل‌شده', value: faNum(String(stats.completed)), ic: 'check' }),
      kpi({ label: 'نرخ تکمیل', value: Math.round(stats.completionRate * 100) + '٪', ic: 'target' }),
    );

    listWrap.innerHTML = '';
    if (!list.length) {
      listWrap.append(emptyState('history', 'جلسه‌ای یافت نشد', state.q || state.status !== 'all' ? 'فیلترها را تغییر دهید' : 'با شروع یک تایمر، جلسات اینجا ثبت می‌شوند'));
      pager.innerHTML = '';
      return;
    }
    const pages = Math.ceil(list.length / PAGE_SIZE);
    state.page = Math.min(state.page, pages - 1);
    const slice = list.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

    const table = el('div', { class: 'htable' });
    const headRow = el('div', { class: 'hrow hhead' },
      el('span', { text: 'نام' }), el('span', { text: 'نوع' }), el('span', { text: 'دسته' }),
      el('span', { text: 'تاریخ' }), el('span', { text: 'شروع' }), el('span', { text: 'پایان' }),
      el('span', { text: 'فعال' }), el('span', { text: 'توقف' }), el('span', { text: 'وضعیت' }));
    table.append(headRow);
    slice.forEach(s => {
      const cat = State.categories.find(c => c.id === s.categoryId);
      const row = el('button', { class: 'hrow', type: 'button', onclick: () => openSessionDetail(s.id) },
        el('span', { class: 'h-name' }, s.name, s.notes ? icon('note', 12) : null),
        el('span', { text: s.mode === 'cycle' ? 'چرخه' : 'تایمر' }),
        el('span', { class: 'h-cat' }, cat ? el('i', { class: 'dot small', style: { background: cat.color } }) : null, cat ? cat.name : '—'),
        el('span', { text: fmtDate(s.startedAt, { style: 'short' }) }),
        el('span', { text: fmtTime(s.startedAt) }),
        el('span', { text: s.endedAt ? fmtTime(s.endedAt) : '—' }),
        el('span', { class: 'h-strong', text: fmtDurCompact(s.activeMs) }),
        el('span', { text: fmtDurCompact(s.pausedMs) }),
        statusBadge(s.status, statusLabelOf(s)),
      );
      table.append(row);
    });
    listWrap.append(table);

    pager.innerHTML = '';
    if (pages > 1) {
      pager.append(
        btn('قبلی', { size: 'sm', disabled: state.page === 0, onclick: () => { state.page--; renderList(); } }),
        el('span', { class: 'muted', text: `صفحه ${state.page + 1} از ${pages}` }),
        btn('بعدی', { size: 'sm', disabled: state.page >= pages - 1, onclick: () => { state.page++; renderList(); } }),
      );
    }
  }
  function statusLabelOf(s) {
    return { completed: 'تکمیل', stopped: 'متوقف', aborted: 'لغو' }[s.status] || s.status;
  }

  function exportCSV() {
    const list = filtered();
    const rows = [['نام', 'نوع', 'دسته', 'تاریخ', 'شروع', 'پایان', 'برنامه(دقیقه)', 'فعال(دقیقه)', 'توقف(دقیقه)', 'سپری(دقیقه)', 'افزوده', 'کاهش', 'وقفه‌ها', 'ویرایش‌ها', 'وضعیت', 'برچسب‌ها']];
    for (const s of list) {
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
        s.pausesCount || 0, s.editsCount || 0,
        { completed: 'تکمیل', stopped: 'متوقف', aborted: 'لغو' }[s.status] || s.status,
        (s.tags || []).join(' '),
      ]);
    }
    downloadFile(`rbtimer-sessions-${dayKey(Date.now())}.csv`, '\uFEFF' + toCSV(rows), 'text/csv');
    logger.log('data_exported', { meta: { kind: 'sessions-csv' } });
    toast('CSV جلسات دانلود شد', { kind: 'success' });
  }

  renderList();
  un(AppBus.on('timer:completed', renderList));
  un(AppBus.on('timer:stopped', renderList));
  un(AppBus.on('data:changed', () => renderList()));

  return () => unsubs.forEach(f => f());
}

/* ---------------- session detail modal (shared with other views) ---------------- */
export function openSessionDetail(sessionId) {
  const s = (storage.read('sessions', []) || []).find(x => x.id === sessionId);
  if (!s) { toast('جلسه یافت نشد', { kind: 'warn' }); return; }
  const cat = State.categories.find(c => c.id === s.categoryId);

  const stats = el('div', { class: 'detail-stats' });
  const cell = (label, val) => el('div', { class: 'info-cell' }, el('span', { class: 'info-label', text: label }), el('span', { class: 'info-val', text: val }));
  stats.append(
    cell('مدت اولیه', fmtDurCompact(s.plannedMs || 0)),
    cell('زمان فعال', fmtDurCompact(s.activeMs)),
    cell('زمان توقف', fmtDurCompact(s.pausedMs)),
    cell('سپری‌شده', fmtDurCompact(s.elapsedMs)),
    cell('افزوده‌شده', '+' + fmtDurCompact(s.addedMs || 0)),
    cell('کاهش‌یافته', '−' + fmtDurCompact(s.reducedMs || 0)),
    cell('تعداد وقفه‌ها', faNum(String(s.pausesCount || 0))),
    cell('تعداد تغییرات', faNum(String(s.editsCount || 0))),
  );

  /* timeline */
  const events = (storage.read('events', []) || []).filter(e => e.sessionId === s.id).sort((a, b) => a.t - b.t);
  const tl = el('div', { class: 'timeline' });
  if (!events.length) {
    tl.append(el('div', { class: 'muted pad', text: 'رویدادی ثبت نشده (مثلاً دادهٔ نمونه)' }));
  }
  for (const e of events) {
    const desc = describeEvent(e, s);
    tl.append(el('div', { class: 'tl-row' },
      el('span', { class: 'tl-dot ' + (e.type || '').replace(/_/g, '-') }),
      el('div', { class: 'tl-body' },
        el('div', { class: 'tl-title' }, desc.title, desc.detail ? el('span', { class: 'tl-detail', text: desc.detail }) : null),
        el('div', { class: 'tl-time muted tiny', text: fmtStamp(e.t) })),
    ));
  }

  /* notes editor */
  const notesArea = el('textarea', { class: 'input textarea', rows: 3, placeholder: 'یادداشت…' });
  notesArea.value = s.notes || '';
  const saveNote = () => {
    const sessions = storage.read('sessions', []);
    const idx = sessions.findIndex(x => x.id === s.id);
    if (idx >= 0) {
      sessions[idx].notes = notesArea.value.slice(0, 4000);
      sessions[idx].updatedAt = Date.now();
      storage.write('sessions', sessions);
      toast('یادداشت ذخیره شد', { duration: 1500 });
    }
  };

  /* cycle steps summary */
  let cycleSummary = null;
  if (s.mode === 'cycle' && s.cy) {
    const runs = s.cy.runLog || [];
    const box = el('div', { class: 'cycle-runs' });
    runs.forEach(r => {
      box.append(el('div', { class: 'run-row' },
        el('span', { class: 'run-name' }, r.stepName),
        el('span', { class: 'muted tiny', text: `تکرار ${r.rep + 1} · ${fmtTime(r.startedAt)}` }),
        el('span', { class: 'run-dur', text: fmtDurCompact(r.activeMs) }),
        statusBadge(r.status, { completed: 'کامل', skipped: 'رد‌شده', aborted: 'ناتمام' }[r.status] || r.status),
      ));
    });
    if (!runs.length) box.append(el('div', { class: 'muted tiny', text: '—' }));
    cycleSummary = el('div', { class: 'detail-section' },
      el('h4', { class: 'detail-h', text: 'مراحل اجرا‌شده' }), box);
  }

  const body = el('div', { class: 'session-detail' });
  body.append(
    el('div', { class: 'detail-head' },
      el('h3', { text: s.name }),
      el('div', { class: 'detail-chips' },
        statusBadge(s.status, { completed: 'تکمیل', stopped: 'متوقف', aborted: 'لغو' }[s.status] || s.status),
        cat ? el('span', { class: 'badge' }, el('i', { class: 'dot small', style: { background: cat.color } }), cat.name) : null,
        s.mode === 'cycle' ? el('span', { class: 'badge' }, 'چرخه') : el('span', { class: 'badge' }, 'تایمر'),
        (s.tags || []).map(tg => el('span', { class: 'tag static', text: tg })),
      ),
      el('div', { class: 'muted tiny', text: `${fmtDate(s.startedAt)} · ${fmtTime(s.startedAt)} تا ${s.endedAt ? fmtTime(s.endedAt) : '—'}` }),
    ),
    stats,
    cycleSummary,
    el('div', { class: 'detail-section' },
      el('div', { class: 'detail-h-row' }, el('h4', { class: 'detail-h', text: 'تایم‌لاین رویدادها' }),
        el('span', { class: 'muted tiny', text: faNum(String(events.length)) + ' رویداد' })),
      tl),
    el('div', { class: 'detail-section' },
      el('h4', { class: 'detail-h', text: 'یادداشت' }),
      notesArea,
      el('div', { class: 'detail-actions' },
        btn('ذخیره یادداشت', { kind: 'soft', size: 'sm', icon: 'check', onclick: saveNote }),
        btn('حذف جلسه', { kind: 'danger', size: 'sm', icon: 'trash', onclick: async (close) => {
          if (await confirmDialog({ title: 'حذف جلسه', message: 'جلسه و رویدادهای آن برای همیشه حذف شود؟', danger: true, confirmLabel: 'حذف' })) {
            const sessions = storage.read('sessions', []).filter(x => x.id !== s.id);
            storage.write('sessions', sessions);
            const evs = storage.read('events', []).filter(e => e.sessionId !== s.id);
            storage.write('events', evs);
            logger.log('data_cleared', { meta: { kind: 'session', id: s.id } });
            AppBus.emit('data:changed', { kind: 'sessions' });
            close();
            toast('جلسه حذف شد', { kind: 'info' });
          }
          return false; // keep modal open until user confirmed
        } }),
      )),
  );

  modal({ title: 'جزئیات جلسه', body, wide: true });
}

function describeEvent(e, s) {
  const label = EVENT_TYPES[e.type] || e.type;
  let detail = '';
  switch (e.type) {
    case 'time_added': detail = `+${fmtDurCompact(e.deltaMs || 0)}`; break;
    case 'time_reduced': detail = `−${fmtDurCompact(e.deltaMs || 0)}`; break;
    case 'time_set': detail = 'تنظیم مستقیم'; break;
    case 'warning_fired': detail = e.deltaMs ? `${Math.round(e.deltaMs / 60000)} دقیقه مانده` : ''; break;
    case 'lock_on': detail = 'قفل فعال شد'; break;
    case 'lock_off': detail = 'قفل برداشته شد'; break;
    case 'step_completed': detail = e.meta?.name ? `«${e.meta.name}»` : ''; break;
    case 'step_started': detail = e.meta?.name ? `«${e.meta.name}»` : ''; break;
    case 'step_skipped': detail = e.meta?.name ? `«${e.meta.name}»` : ''; break;
    case 'session_created': detail = e.meta?.mode === 'cycle' ? 'چرخه' : 'تایمر'; break;
    default: break;
  }
  return { title: label, detail };
}
