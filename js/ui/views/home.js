/* RBTimer — Timer view: run environment (live edit, lock, quick adjust, cycle progress) + quick start */
import { el, btn, iconBtn, modal, confirmDialog, toast, chip, badge, statusBadge, timeStepper, tagInput, ringProgress, emptyState, kpi, fitCountdown } from '../components.js';
import { icon } from '../icons.js';
import { Shell } from '../shell.js';
import { engine, alarm } from '../../runtime.js';
import { State, AppBus, savePresets, logger, storage } from '../../state.js';
import { fmtDurHuman, fmtCountdown, fmtTime, fmtDurCompact, MIN, SEC } from '../../core/time.js';
import { rangeStats, goalsStatus, streaks, dailyBuckets } from '../../core/analytics.js';
import { STEP_KINDS } from '../../data/defaults.js';
import { t, statusLabel } from '../../i18n.js';
import { openSessionDetail } from './history.js';

function kindBadge(kind) {
  const info = STEP_KINDS.find(k => k.id === kind) || STEP_KINDS[STEP_KINDS.length - 1];
  return el('span', { class: 'badge', style: { background: info.color + '22', color: info.color, border: `1px solid ${info.color}44` } },
    info.name);
}

function estEndText(snap) {
  const est = snap.estEnd;
  if (!snap.hasSession || !snap.startedAt) return null;
  switch (est.kind) {
    case 'exact': return { icon: 'check', text: `پایان تخمینی: ${fmtTime(est.ts)}`, cls: 'ok' };
    case 'manual': return { icon: 'info', text: `پایان تخمینی (بدون وقفه): ${fmtTime(est.ts)} — بسته به تأییدهای دستی ممکن است بیشتر شود`, cls: 'warn' };
    case 'infinite': return { icon: 'cycles', text: `پایان این دور: ${fmtTime(est.ts)} — چرخه نامحدود`, cls: 'ok' };
    case 'paused': return { icon: 'pause', text: `در حال توقف — پس از ادامه، پایان ≈ ${est.tsIfResumed ? fmtTime(est.tsIfResumed) : '—'}`, cls: 'paused' };
    case 'awaiting': return { icon: 'bell', text: 'در انتظار تأیید شما برای مرحله بعد', cls: 'warn' };
    case 'created': return { icon: 'info', text: 'پس از شروع، زمان پایان محاسبه می‌شود', cls: 'dim' };
    default: return null;
  }
}

export function renderTimerView(root) {
  const unsubs = [];
  const un = fn => unsubs.push(fn);
  root.innerHTML = '';

  const wrap = el('div', { class: 'timer-view' });
  root.append(wrap);

  let mode = null; // 'run' | 'idle'
  let runEls = null;
  let idleEls = null;
  let ring = null;
  let digits = null;
  let liveRefs = {};

  function build() {
    const snap = engine.snapshot();
    wrap.innerHTML = '';
    if (snap.hasSession) { mode = 'run'; buildRun(snap); }
    else { mode = 'idle'; buildIdle(); }
  }

  /* =================== RUN VIEW =================== */
  function buildRun(snap) {
    runEls = {};
    const main = el('section', { class: 'card timer-main' });
    const side = el('div', { class: 'timer-side' });

    /* --- ring + digits --- */
    ring = ringProgress({ size: 320, stroke: 17 });
    digits = el('div', { class: 'countdown big', text: fmtCountdown(0, { forceHours: true }) });
    const center = el('div', { class: 'ring-center' }, digits);
    const ringBox = el('div', { class: 'ring-holder' }, ring.el, center);
    runEls.ringBox = ringBox;
    runEls.digits = digits;

    runEls.statusRow = el('div', { class: 'run-status' });
    runEls.metaLine = el('div', { class: 'run-meta' });
    runEls.estLine = el('div', { class: 'est-line' });

    main.append(ringBox, runEls.statusRow, runEls.metaLine, runEls.estLine);

    /* --- controls --- */
    runEls.controls = el('div', { class: 'run-controls' });
    main.append(runEls.controls);

    /* --- quick adjust --- */
    runEls.adjust = el('div', { class: 'adjust-row' });
    main.append(runEls.adjust);

    /* --- cycle panel --- */
    runEls.cyclePanel = snap.mode === 'cycle' ? el('section', { class: 'card cycle-run' }) : null;
    if (runEls.cyclePanel) side.append(runEls.cyclePanel);

    /* --- info + live stats --- */
    const infoCard = el('section', { class: 'card info-card' });
    runEls.infoGrid = el('div', { class: 'info-grid' });
    infoCard.append(runEls.infoGrid);
    side.append(infoCard);

    /* --- notes --- */
    const notesCard = el('section', { class: 'card notes-card' });
    const notesArea = el('textarea', { class: 'input textarea', placeholder: 'یادداشت این جلسه…', rows: 3 });
    notesArea.value = snap.notes || '';
    let notesTimer = null;
    notesArea.addEventListener('input', () => {
      clearTimeout(notesTimer);
      notesTimer = setTimeout(() => engine.setNotes(notesArea.value), 500);
    });
    notesCard.append(
      el('div', { class: 'card-head' }, icon('note', 16), el('span', { text: 'یادداشت' })),
      notesArea);
    side.append(notesCard);

    wrap.append(main, side);
    fitCountdown(digits, ringBox);   // keep digits inside the ring on any width
    renderRun(snap);
  }

  function renderRun(snap) {
    if (!runEls) return;
    /* status row */
    const st = runEls.statusRow;
    st.innerHTML = '';
    st.append(statusBadge(snap.status, statusLabel(snap.status)));
    st.append(el('span', { class: 'run-name', text: snap.name }));
    if (snap.locked) st.append(badge('قفل‌شده', 'badge-locked'));

    /* meta line */
    const cat = State.categories.find(c => c.id === snap.categoryId);
    const meta = runEls.metaLine;
    meta.innerHTML = '';
    if (cat) meta.append(el('span', { class: 'meta-chip' }, el('i', { class: 'dot', style: { background: cat.color } }), cat.name));
    if (snap.startedAt) meta.append(el('span', { class: 'meta-item', text: `شروع: ${fmtTime(snap.startedAt)}` }));
    if (snap.mode === 'cycle' && snap.repeats) meta.append(el('span', { class: 'meta-item', text: `تکرار ${(snap.curStep?.rep ?? 0) + 1} از ${snap.repeats}` }));
    else if (snap.mode === 'cycle' && !snap.repeats) meta.append(el('span', { class: 'meta-item', text: 'چرخه نامحدود' }));

    /* est line */
    const est = estEndText(snap);
    const estLine = runEls.estLine;
    estLine.innerHTML = '';
    if (est) {
      estLine.append(el('span', { class: `est-chip est-${est.cls}` }, icon(est.icon, 14), el('span', { text: est.text })));
    }

    /* digits & ring */
    const target = snap.mode === 'cycle' ? (snap.curStep?.targetMs ?? 0) : snap.targetMs;
    const remaining = snap.mode === 'cycle' ? (snap.curStep?.remainingMs ?? 0) : snap.remainingMs;
    digits.textContent = fmtCountdown(remaining, { forceHours: true });
    digits.classList.toggle('is-zero', remaining <= 0);
    ring.set(target > 0 ? 1 - remaining / target : 0);

    /* controls */
    renderControls(snap);

    /* quick adjust */
    renderAdjust(snap);

    /* cycle panel */
    if (runEls.cyclePanel) renderCyclePanel(snap);

    /* info grid */
    renderInfoGrid(snap);
  }

  function renderControls(snap) {
    const c = runEls.controls;
    c.innerHTML = '';
    if (snap.locked) {
      c.append(el('div', { class: 'lock-banner' }, icon('lock', 16),
        el('span', { text: 'تایمر قفل است — ویرایش زمان و کنترل‌های حساس غیرفعال‌اند' })));
    }
    const row = el('div', { class: 'controls-row' });
    const add = (label, ic, fn, kind = 'ghost', disabled = false) =>
      row.append(btn(label, { kind, icon: ic, onclick: fn, disabled }));
    if (snap.status === 'created') {
      add('شروع', 'play', () => engine.start(), 'primary');
      add('ویرایش مدت', 'edit', () => openSetTimeModal(snap), '', snap.locked);
      add('انصراف', 'trash', async () => {
        if (await confirmDialog({ title: 'انصراف', message: 'این جلسهٔ آماده حذف شود؟', confirmLabel: 'حذف', danger: true })) engine.stop();
      }, 'danger');
    } else if (snap.status === 'running') {
      add('توقف موقت', 'pause', () => engine.pause(), 'soft');
      add('پایان جلسه', 'stop', stopFlow, 'danger', snap.locked);
      add('بازنشانی', 'rotate', resetFlow, '', snap.locked);
    } else if (snap.status === 'paused') {
      add('ادامه', 'play', () => engine.resume(), 'primary');
      add('پایان جلسه', 'stop', stopFlow, 'danger', snap.locked);
      add('بازنشانی', 'rotate', resetFlow, '', snap.locked);
    } else if (snap.status === 'awaiting') {
      add('شروع مرحله بعد', 'next', () => engine.confirmNext(), 'primary', snap.locked);
      add('پایان جلسه', 'stop', stopFlow, 'danger', snap.locked);
    }
    add(snap.locked ? 'باز کردن قفل' : 'قفل تایمر', snap.locked ? 'unlock' : 'lock',
      () => { snap.locked ? engine.unlock() : engine.lock(); toast(snap.locked ? 'قفل باز شد' : 'تایمر قفل شد', { duration: 1800 }); }, 'soft');
    row.append(el('span', { class: 'spacer' }));
    row.append(btn('فوکوس', { kind: 'soft', icon: 'focus', onclick: () => Shell.openFocus() }));
    c.append(row);
  }

  async function stopFlow() {
    if (State.settings.confirmStop !== false) {
      const ok = await confirmDialog({
        title: 'پایان جلسه',
        message: 'جلسهٔ فعال متوقف و در تاریخچه ذخیره شود؟',
        confirmLabel: 'پایان جلسه',
      });
      if (!ok) return;
    }
    engine.stop();
    toast('جلسه متوقف و ذخیره شد', { kind: 'info' });
  }
  async function resetFlow() {
    const ok = await confirmDialog({
      title: 'بازنشانی تایمر',
      message: 'زمان واقعیِ ثبت‌شده ذخیره می‌شود و تایمر با همان تنظیمات، آمادهٔ شروع دوباره ساخته می‌شود.',
      confirmLabel: 'بازنشانی',
    });
    if (!ok) return;
    engine.reset();
    toast('بازنشانی شد — آماده شروع', { kind: 'info' });
  }

  function renderAdjust(snap) {
    const box = runEls.adjust;
    box.innerHTML = '';
    box.append(el('div', { class: 'adjust-title' }, icon('zap', 14), el('span', { text: snap.mode === 'cycle' ? 'ویرایش زندهٔ مرحله فعلی' : 'ویرایش زنده زمان' })));
    const row = el('div', { class: 'adjust-btns' });
    const quick = (State.settings.quickAdjust || [1, 5, 10, 15]).map(Number).filter(n => n > 0).sort((a, b) => a - b);
    const locked = snap.locked || !['running', 'paused', 'created'].includes(snap.status);
    quick.forEach(n => {
      row.append(btn('−' + n, {
        kind: 'adjust', disabled: locked || snap.status === 'created',
        onclick: () => doAdjust(-n * MIN),
      }));
    });
    row.append(el('span', { class: 'adjust-sep' }));
    quick.forEach(n => {
      row.append(btn('+' + n, {
        kind: 'adjust add', disabled: locked,
        onclick: () => doAdjust(n * MIN),
      }));
    });
    row.append(btn('دلخواه', { kind: 'adjust custom', icon: 'edit', disabled: locked, onclick: () => openSetTimeModal(snap) }));
    box.append(row);
  }

  function doAdjust(deltaMs) {
    const snap = engine.snapshot();
    const r = deltaMs > 0 ? engine.addTime(deltaMs) : engine.reduceTime(-deltaMs);
    if (!r.ok) {
      const msg = {
        locked: 'تایمر قفل است؛ ابتدا قفل را باز کنید',
        nothing_running: 'چیزی برای ویرایش در حال اجرا نیست',
        too_long: 'بیشتر از سقف ۲۴ ساعت نمی‌توانید زمان اضافه کنید',
      }[r.error] || 'اعمال تغییر ممکن نشد';
      toast(msg, { kind: 'warn' });
      return;
    }
    if (r.completed) toast('زمان به صفر رسید — مرحله/جلسه پایان یافت', { kind: 'warn' });
  }

  function openSetTimeModal(snap) {
    const isCycle = snap.mode === 'cycle';
    const body = el('div', { class: 'settime-body' });
    body.append(el('p', { class: 'hint-text', text: isCycle
      ? 'مقدار دلخواه به زمان باقی‌ماندهٔ مرحلهٔ فعلی اضافه یا از آن کم می‌شود.'
      : 'مقدار دلخواه به‌عنوان زمان باقی‌ماندهٔ تایمر تنظیم می‌شود.' }));
    if (!isCycle) {
      const st = timeStepper({ ms: snap.remainingMs, minMs: 5 * SEC, maxMs: 24 * 60 * MIN });
      body.append(st.el);
      modal({
        title: 'تنظیم زمان باقی‌مانده',
        body,
        actions: [{
          label: 'اعمال', kind: 'primary', onClick: () => {
            const r = engine.setTime(st.value);
            if (!r.ok) toast('تنظیم زمان ممکن نشد', { kind: 'warn' });
            else toast('زمان باقی‌مانده تنظیم شد', { duration: 1600 });
          },
        }],
      });
    } else {
      const st = timeStepper({ ms: 5 * MIN, minMs: 5 * SEC, maxMs: 24 * 60 * MIN });
      body.append(st.el);
      modal({
        title: 'افزودن زمان دلخواه',
        body,
        actions: [{
          label: 'افزودن', kind: 'primary', onClick: () => {
            const r = engine.addTime(st.value);
            if (!r.ok) toast('افزودن زمان ممکن نشد', { kind: 'warn' });
            else toast('زمان اضافه شد', { duration: 1600 });
          },
        }],
      });
    }
  }

  function renderCyclePanel(snap) {
    const p = runEls.cyclePanel;
    p.innerHTML = '';
    p.append(el('div', { class: 'card-head' }, icon('cycles', 16), el('span', { text: 'مراحل چرخه' })));
    if (snap.status === 'awaiting') {
      const nextName = snap.nextUp ? snap.nextUp.name : '—';
      p.append(el('div', { class: 'await-box' }, icon('bell', 18),
        el('div', {},
          el('div', { class: 'await-title', text: 'مرحله تمام شد — در انتظار تأیید' }),
          el('div', { class: 'await-next', text: `مرحلهٔ بعدی: ${nextName}` }),
        ),
        btn('شروع مرحله بعد', { kind: 'primary', icon: 'next', onclick: () => engine.confirmNext() }),
      ));
    } else if (snap.curStep) {
      const cs = snap.curStep;
      p.append(el('div', { class: 'cur-step' },
        el('div', { class: 'cur-step-top' },
          el('span', { class: 'cur-step-name', text: cs.name }),
          kindBadge(cs.kind),
          cs.transition === 'manual' ? badge('انتقال دستی', 'badge-manual') : badge('انتقال خودکار', 'badge-auto'),
        ),
        el('div', { class: 'step-progress' },
          el('div', { class: 'step-progress-fill', style: { width: ((cs.progressPct || 0) * 100) + '%' } })),
      ));
    }
    /* upcoming */
    const list = el('div', { class: 'upcoming-list' });
    (snap.upcoming || []).forEach((u, i) => {
      list.append(el('div', { class: 'upcoming-row' + (i === 0 ? ' next' : '') },
        i === 0 ? icon('next', 14) : el('span', { class: 'up-num', text: i + 1 }),
        el('span', { class: 'up-name', text: u.name }),
        kindBadge(u.kind),
        el('span', { class: 'up-dur', text: fmtDurCompact(u.durationMs) }),
        u.transition === 'manual' ? icon('bell', 12) : null,
      ));
    });
    if (list.children.length) p.append(el('div', { class: 'upcoming-title', text: 'مراحل بعدی' }), list);
    /* overall progress */
    if (snap.repeats > 0) {
      p.append(el('div', { class: 'cycle-progress-row' },
        el('span', { class: 'muted', text: `پیشرفت کل چرخه: ${Math.round((snap.cycleProgressPct || 0) * 100)}٪` }),
      ));
    }
    if (snap.status === 'running' && snap.curStep) {
      p.append(el('div', { class: 'cycle-actions' },
        btn('رد کردن مرحله', { kind: 'soft', icon: 'skip', onclick: async () => {
          if (await confirmDialog({ title: 'رد کردن مرحله', message: 'مرحلهٔ فعلی رد و به مرحلهٔ بعد برویم؟', confirmLabel: 'رد کردن' })) engine.skipStep();
        } }),
      ));
    }
  }

  function renderInfoGrid(snap) {
    const g = runEls.infoGrid;
    g.innerHTML = '';
    const cell = (label, val, id) => el('div', { class: 'info-cell' },
      el('span', { class: 'info-label', text: label }),
      el('span', { class: 'info-val', dataset: { live: id || '' }, text: val }));
    g.append(
      cell(t('activeTime'), fmtDurCompact(snap.activeMs), 'active'),
      cell(t('pausedTime'), fmtDurCompact(snap.pausedMs), 'paused'),
      cell(t('elapsed'), fmtDurCompact(snap.elapsedMs), 'elapsed'),
      cell(t('planned'), fmtDurCompact(snap.plannedMs || 0)),
      snap.addedMs > 0 ? cell('افزوده‌شده', '+' + fmtDurCompact(snap.addedMs)) : null,
      snap.reducedMs > 0 ? cell('کاهش‌یافته', '−' + fmtDurCompact(snap.reducedMs)) : null,
      cell('وقفه‌ها', String(snap.pausesCount)),
      cell('ویرایش‌ها', String(snap.editsCount)),
    );
  }

  /* =================== IDLE VIEW =================== */
  function buildIdle() {
    idleEls = {};
    const createCard = el('section', { class: 'card create-card' });
    const side = el('div', { class: 'idle-side' });

    /* --- quick presets --- */
    const presetsBox = el('div', { class: 'preset-chips' });
    State.presets.forEach(p => {
      presetsBox.append(chip(p.name, {
        kind: 'preset', title: fmtDurHuman(p.ms),
        onclick: () => {
          idleEls.stepper.set(p.ms);
          idleEls.nameInput.value = p.name;
          idleEls.catVal = p.categoryId || idleEls.catVal;
          renderCatChips();
        },
      }));
    });
    presetsBox.append(chip('＋ آمادهٔ جدید', { kind: 'preset add', onclick: openPresetManager }));

    /* --- form --- */
    idleEls.nameInput = el('input', { class: 'input', placeholder: 'نام جلسه (مطالعه، کار با کامپیوتر…)', value: '' });
    idleEls.catVal = State.categories[0]?.id || null;
    idleEls.catChips = el('div', { class: 'cat-chips' });
    function renderCatChips() {
      idleEls.catChips.innerHTML = '';
      State.categories.forEach(c => {
        idleEls.catChips.append(chip(c.name, {
          active: c.id === idleEls.catVal,
          onclick: () => { idleEls.catVal = c.id; renderCatChips(); },
        }));
      });
    }
    renderCatChips();
    idleEls.tags = tagInput({});
    idleEls.stepper = timeStepper({ ms: 25 * MIN });

    const formBtns = el('div', { class: 'form-btns' },
      btn('شروع تایمر', { kind: 'primary', icon: 'play', onclick: startFromForm }),
      btn('ذخیره به‌عنوان آماده', { kind: 'ghost', icon: 'copy', onclick: savePresetFromForm }),
    );
    createCard.append(
      el('div', { class: 'card-head' }, icon('timer', 17), el('span', { text: 'تایمر جدید' })),
      presetsBox,
      el('div', { class: 'form-grid' },
        el('label', { class: 'f-label', text: 'نام جلسه' }), idleEls.nameInput,
        el('label', { class: 'f-label', text: 'دسته‌بندی' }), idleEls.catChips,
        el('label', { class: 'f-label', text: 'مدت‌زمان' }), idleEls.stepper.el,
        el('label', { class: 'f-label', text: 'برچسب‌ها' }), idleEls.tags.el,
      ),
      formBtns,
    );

    /* --- today summary --- */
    const todayCard = el('section', { class: 'card today-card' });
    idleEls.todayBody = el('div', { class: 'today-body' });
    todayCard.append(el('div', { class: 'card-head' }, icon('target', 16), el('span', { text: 'امروز' })), idleEls.todayBody);
    renderToday();

    /* --- cycles quick --- */
    const cyclesCard = el('section', { class: 'card cycles-quick' });
    const cyclesBody = el('div', { class: 'cycles-quick-body' });
    if (State.cycles.length === 0) {
      cyclesBody.append(emptyState('cycles', 'چرخه‌ای ساخته نشده', 'از صفحهٔ چرخه‌ها یک چرخه بسازید',
        btn('ساخت چرخه', { kind: 'soft', icon: 'plus', onclick: () => Shell.navigate('cycles') })));
    } else {
      State.cycles.slice(0, 4).forEach(cy => {
        const totalMs = cy.steps.reduce((a, b) => a + b.durationMs, 0) * (cy.repeats || 1);
        cyclesBody.append(el('div', { class: 'cycle-card' },
          el('div', { class: 'cycle-card-main' },
            el('div', { class: 'cycle-name', text: cy.name }),
            el('div', { class: 'cycle-sub', text: `${cy.steps.length} مرحله · ${cy.repeats ? cy.repeats + ' تکرار' : 'نامحدود'} · ${fmtDurCompact(totalMs)}` })),
          btn('شروع', { kind: 'primary', size: 'sm', icon: 'play', onclick: () => startCycle(cy) }),
        ));
      });
      cyclesBody.append(el('div', { class: 'cycles-more' },
        btn('همهٔ چرخه‌ها و ساخت جدید', { kind: 'ghost', icon: 'cycles', onclick: () => Shell.navigate('cycles') })));
    }
    cyclesCard.append(el('div', { class: 'card-head' }, icon('cycles', 16), el('span', { text: 'شروع سریع چرخه' })), cyclesBody);

    /* --- recent sessions --- */
    const recentCard = el('section', { class: 'card recent-card' });
    const sessions = (storage.read('sessions', []) || []).slice(-6).reverse();
    const recentBody = el('div', { class: 'recent-body' });
    if (!sessions.length) {
      recentBody.append(emptyState('history', 'هنوز جلسه‌ای ثبت نشده', 'اولین تایمر خود را شروع کنید!'));
    } else {
      sessions.forEach(s => {
        const cat = State.categories.find(c => c.id === s.categoryId);
        recentBody.append(el('button', { class: 'recent-row', type: 'button', onclick: () => openSessionDetail(s.id) },
          el('div', { class: 'recent-main' },
            el('span', { class: 'recent-name', text: s.name }),
            cat ? el('span', { class: 'dot small', style: { background: cat.color } }) : null,
            el('span', { class: 'muted tiny', text: fmtTime(s.startedAt) })),
          el('div', { class: 'recent-side' },
            el('span', { class: 'recent-dur', text: fmtDurCompact(s.activeMs) }),
            statusBadge(s.status, statusLabel(s.status))),
        ));
      });
      recentBody.append(el('div', { class: 'recent-more' },
        btn('تاریخچهٔ کامل', { kind: 'ghost', icon: 'history', onclick: () => Shell.navigate('history') })));
    }
    recentCard.append(el('div', { class: 'card-head' }, icon('history', 16), el('span', { text: 'آخرین جلسات' })), recentBody);

    wrap.append(createCard, side);
    side.append(todayCard, cyclesCard, recentCard);
  }

  function startFromForm() {
    const ms = idleEls.stepper.value;
    if (!ms || ms < 5 * SEC) { toast('مدت‌زمان نامعتبر است', { kind: 'warn' }); return; }
    const r = engine.createStandalone({
      name: idleEls.nameInput.value || 'جلسه بدون نام',
      ms,
      categoryId: idleEls.catVal,
      tags: idleEls.tags.value,
    });
    if (!r.ok) { toast('ساخت تایمر ممکن نشد', { kind: 'warn' }); return; }
    engine.start();
    alarm.ensureUnlocked();
    toast('تایمر شروع شد — موفق باشی!', { kind: 'success' });
  }

  function savePresetFromForm() {
    const ms = idleEls.stepper.value;
    const name = idleEls.nameInput.value.trim();
    if (!name) { toast('برای ذخیره، نام جلسه را وارد کنید', { kind: 'warn' }); return; }
    savePresets([...State.presets, { id: 'p-' + Date.now().toString(36), name, ms, categoryId: idleEls.catVal }]);
    toast('به آماده‌ها اضافه شد', { kind: 'success' });
  }

  function startCycle(cy) {
    const r = engine.createCycle({
      name: cy.name,
      steps: cy.steps.map(s => ({ ...s })),
      repeats: cy.repeats,
      transitionDefault: cy.transitionDefault,
      categoryId: cy.categoryId || null,
      tags: cy.tags || [],
    });
    if (!r.ok) { toast('شروع چرخه ممکن نشد', { kind: 'warn' }); return; }
    engine.start();
    alarm.ensureUnlocked();
    toast(`چرخه «${cy.name}» شروع شد`, { kind: 'success' });
  }

  function renderToday() {
    const box = idleEls.todayBody;
    box.innerHTML = '';
    const todayTs = Date.now();
    const sessions = storage.read('sessions', []) || [];
    const dayStart = new Date(todayTs); dayStart.setHours(0, 0, 0, 0);
    const stats = rangeStats(sessions, dayStart.getTime(), todayTs + 1);
    const goals = goalsStatus(sessions, State.settings.goals, todayTs, State.categories);
    const dMap = dailyBuckets(sessions, todayTs - 90 * 86400000, todayTs + 86400000);
    const streak = streaks(dMap, todayTs);
    box.append(
      el('div', { class: 'today-rings' },
        goals.dailyGoal > 0
          ? el('div', { class: 'goal-mini' }, icon('target', 15), el('span', { text: `هدف روز: ${Math.round((goals.dailyPct || 0) * 100)}٪` }))
          : null,
        el('div', { class: 'goal-mini' }, icon('flame', 15), el('span', { text: `زنجیره: ${streak.current} روز` })),
        el('div', { class: 'goal-mini' }, icon('layers', 15), el('span', { text: `${stats.sessions} جلسه` })),
      ),
      el('div', { class: 'today-nums' },
        el('div', { class: 'today-num' }, el('b', { text: fmtDurCompact(stats.activeMs) }), el('span', { text: 'فعال' })),
        el('div', { class: 'today-num' }, el('b', { text: fmtDurCompact(stats.pausedMs) }), el('span', { text: 'توقف' })),
        el('div', { class: 'today-num' }, el('b', { text: String(stats.completed) }), el('span', { text: 'تکمیل' })),
      ),
    );
  }

  function openPresetManager() {
    const body = el('div', { class: 'preset-manager' });
    const renderList = () => {
      body.innerHTML = '';
      State.presets.forEach((p, i) => {
        const st = timeStepper({ ms: p.ms, compact: true });
        const nameIn = el('input', { class: 'input', value: p.name });
        body.append(el('div', { class: 'preset-row' },
          nameIn,
          st.el,
          iconBtn('trash', { title: 'حذف', onclick: async () => {
            if (await confirmDialog({ title: 'حذف آماده', message: `«${p.name}» حذف شود؟`, danger: true, confirmLabel: 'حذف' })) {
              const list = [...State.presets]; list.splice(i, 1); savePresets(list); renderList();
            }
          } }),
          btn('ذخیره', { kind: 'soft', size: 'sm', onclick: () => {
            const list = [...State.presets];
            list[i] = { ...p, name: nameIn.value.trim() || p.name, ms: st.value };
            savePresets(list); renderList(); toast('ذخیره شد', { duration: 1200 });
          } }),
        ));
      });
      body.append(el('div', { class: 'preset-add' },
        btn('افزودن آمادهٔ جدید', { kind: 'primary', icon: 'plus', onclick: () => {
          savePresets([...State.presets, { id: 'p-' + Date.now().toString(36), name: 'آمادهٔ جدید', ms: 25 * MIN, categoryId: State.categories[0]?.id || null }]);
          renderList();
        } })));
    };
    renderList();
    modal({ title: 'مدیریت تایمرهای آماده', body, wide: true });
  }

  /* =================== wiring =================== */
  build();
  un(AppBus.on('timer:tick', snap => {
    if (mode !== 'run' || !runEls) return;
    /* light-weight live update: digits, ring, est, live stats, cycle progress */
    if (!snap.hasSession) { build(); return; }
    const target = snap.mode === 'cycle' ? (snap.curStep?.targetMs ?? 0) : snap.targetMs;
    const remaining = snap.mode === 'cycle' ? (snap.curStep?.remainingMs ?? 0) : snap.remainingMs;
    if (snap.status !== 'awaiting') digits.textContent = fmtCountdown(remaining, { forceHours: true });
    digits.classList.toggle('is-zero', remaining <= 0 && snap.status === 'running');
    ring.set(target > 0 ? 1 - remaining / target : 0);
    const est = estEndText(snap);
    const estLine = runEls.estLine;
    if (est) {
      estLine.innerHTML = '';
      estLine.append(el('span', { class: `est-chip est-${est.cls}` }, icon(est.icon, 14), el('span', { text: est.text })));
    }
    liveRefs = runEls.infoGrid.querySelectorAll('[data-live]');
    if (liveRefs.length) {
      const map = { active: fmtDurCompact(snap.activeMs), paused: fmtDurCompact(snap.pausedMs), elapsed: fmtDurCompact(snap.elapsedMs) };
      liveRefs.forEach(n => { if (map[n.dataset.live]) n.textContent = map[n.dataset.live]; });
    }
    if (snap.mode === 'cycle' && runEls.cyclePanel) {
      const fill = runEls.cyclePanel.querySelector('.step-progress-fill');
      if (fill && snap.curStep) fill.style.width = ((snap.curStep.progressPct || 0) * 100) + '%';
    }
  }));
  un(AppBus.on('timer:changed', () => build()));
  un(AppBus.on('data:changed', () => { if (mode === 'idle') build(); }));
  un(AppBus.on('timer:completed', () => { build(); }));
  un(AppBus.on('timer:stopped', () => { build(); }));

  // keep the digits inside the ring when the viewport changes
  const onResize = () => {
    if (mode === 'run' && runEls && runEls.digits) fitCountdown(runEls.digits, runEls.ringBox);
  };
  window.addEventListener('resize', onResize);
  un(() => window.removeEventListener('resize', onResize));

  return () => unsubs.forEach(f => f());
}

/* rest reminder: fires at most once per 2h when active time today crosses the threshold */
let lastRestReminder = 0;
AppBus.on('timer:tick', snap => {
  if (!snap.hasSession) return;
  const min = Number(State.settings.restReminderMin) || 0;
  if (min <= 0) return;
  const now = Date.now();
  if (now - lastRestReminder < 2 * 60 * 60000) return;
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  if (snap.activeMs >= min * MIN) {
    lastRestReminder = now;
    toast('⏳ مدتی فعالیت پیوسته داشتی — یک استراحت کوتاه بده!', { kind: 'warn', duration: 6000 });
    logger.log('break_reminder', { sessionId: snap.id, deltaMs: min * MIN });
  }
});
