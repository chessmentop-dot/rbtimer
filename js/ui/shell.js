/* RBTimer — app shell: layout, hash router, theme, keyboard shortcuts, focus mode, alarm overlay */
import { el, btn, iconBtn, modal, toast, badge, fitCountdown } from './components.js';
import { icon } from './icons.js';
import { AppBus, State, saveSettings, applyTimePrefs } from '../state.js';
import { t, statusLabel } from '../i18n.js';
import { engine, alarm } from '../runtime.js';
import { fmtCountdown, fmtTime } from '../core/time.js';
import { SOUNDS } from '../data/defaults.js';

const NAV = [
  { id: 'timer', icon: 'timer', label: 'تایمر' },
  { id: 'cycles', icon: 'cycles', label: 'چرخه‌ها' },
  { id: 'dashboard', icon: 'dashboard', label: 'داشبورد' },
  { id: 'history', icon: 'history', label: 'تاریخچه' },
  { id: 'analytics', icon: 'analytics', label: 'تحلیل‌ها' },
  { id: 'settings', icon: 'settings', label: 'تنظیمات' },
];

export const Shell = {
  views: {},
  current: null,
  cleanup: null,

  init({ views }) {
    this.views = views;
    const root = document.getElementById('app');
    root.innerHTML = '';

    /* sidebar */
    const brand = el('div', { class: 'brand' },
      el('div', { class: 'brand-logo' }, icon('timer', 22)),
      el('div', { class: 'brand-text' },
        el('div', { class: 'brand-name', text: 'RB تایمر' }),
        el('div', { class: 'brand-tag', text: 'مدیریت زمان و تحلیل رفتار' }),
      ));
    this.navList = el('nav', { class: 'side-nav' });
    NAV.forEach(n => {
      const item = el('button', { class: 'nav-item', dataset: { nav: n.id }, type: 'button' },
        icon(n.icon, 20), el('span', { text: n.label }));
      item.addEventListener('click', () => this.navigate(n.id));
      this.navList.append(item);
    });
    const sideFoot = el('div', { class: 'side-foot' },
      el('span', { class: 'version', text: 'نسخه ۱.۰.۰' }));
    const sidebar = el('aside', { class: 'sidebar' }, brand, this.navList, sideFoot);

    /* topbar */
    this.clock = el('span', { class: 'top-clock' });
    this.miniStatus = el('button', { class: 'mini-status', type: 'button', title: 'رفتن به تایمر', onclick: () => this.navigate('timer') });
    this.pageTitle = el('h2', { class: 'page-title', text: 'تایمر' });
    const topbar = el('header', { class: 'topbar' },
      el('div', { class: 'topbar-right' }, this.pageTitle),
      el('div', { class: 'topbar-left' },
        this.miniStatus,
        this.clock,
        iconBtn('keyboard', { title: 'کلیدهای میان‌بر (؟)', onclick: () => this.showShortcuts() }),
        iconBtn('moon', { title: 'تغییر تم', onclick: () => this.toggleTheme() }),
      ),
    );

    /* bottom nav (mobile) */
    this.bottomNav = el('nav', { class: 'bottom-nav' });
    NAV.forEach(n => {
      const item = el('button', { class: 'nav-item', dataset: { nav: n.id }, type: 'button' },
        icon(n.icon, 21), el('span', { class: 'nav-lbl', text: n.label }));
      item.addEventListener('click', () => this.navigate(n.id));
      this.bottomNav.append(item);
    });

    this.viewRoot = el('main', { class: 'view-root', id: 'view-root' });
    const mainCol = el('div', { class: 'main-col' }, topbar, this.viewRoot);
    root.append(sidebar, mainCol, this.bottomNav);

    /* overlays */
    this.overlayRoot = el('div', { id: 'overlay-root' });
    document.body.append(this.overlayRoot);

    window.addEventListener('hashchange', () => this.render());
    window.addEventListener('resize', () => this.updateMini());
    document.addEventListener('keydown', e => this.onKey(e));

    AppBus.on('timer:changed', () => { this.updateMini(); if (this.current === 'timer') return; });
    AppBus.on('timer:tick', snap => this.updateMini(snap));
    AppBus.on('alarm:show', p => this.renderAlarmOverlay(p));
    AppBus.on('alarm:clear', () => this.clearAlarmOverlay());
    AppBus.on('alarm:toast', p => toast(p.text, { kind: p.kind || 'info' }));
    AppBus.on('settings:changed', () => { applyTheme(); });

    applyTheme();
    applyTimePrefs();
    setInterval(() => { if (this.clock) this.clock.textContent = fmtTime(Date.now()); }, 15000);
    this.clock.textContent = fmtTime(Date.now());
    this.render();
  },

  navigate(id) {
    if (('#/' + id) === location.hash) { this.render(); return; }
    location.hash = '#/' + id;
  },

  render() {
    let id = (location.hash || '#/timer').replace('#/', '') || 'timer';
    if (!this.views[id]) id = 'timer';
    if (this.cleanup) { try { this.cleanup(); } catch { /* noop */ } this.cleanup = null; }
    this.current = id;
    const view = this.views[id];
    this.pageTitle.textContent = view.title || '';
    this.navList.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('is-active', b.dataset.nav === id));
    this.bottomNav.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('is-active', b.dataset.nav === id));
    this.viewRoot.innerHTML = '';
    this.viewRoot.classList.remove('enter');
    void this.viewRoot.offsetWidth;
    this.viewRoot.classList.add('enter');
    this.cleanup = view.render(this.viewRoot) || null;
    this.updateMini();
    window.scrollTo({ top: 0 });
  },

  /* ---------- topbar mini status ---------- */
  updateMini(snap) {
    if (!this.miniStatus) return;
    snap = snap || engine.snapshot();
    this.miniStatus.innerHTML = '';
    if (!snap.hasSession) {
      this.miniStatus.classList.add('empty');
      this.miniStatus.append(icon('timer', 16), el('span', { class: 'mini-txt', text: 'بدون جلسه فعال' }));
      return;
    }
    this.miniStatus.classList.remove('empty');
    const running = snap.status === 'running';
    this.miniStatus.append(
      el('span', { class: `mini-dot ${running ? 'pulse' : ''}` }),
      el('span', { class: 'mini-remaining', text: snap.mode === 'cycle' && snap.curStep ? fmtCountdown(snap.curStep.remainingMs) : fmtCountdown(snap.remainingMs) }),
      el('span', { class: 'mini-status-lbl', text: statusLabel(snap.status) }),
      snap.locked ? icon('lock', 13) : null,
    );
  },

  /* ---------- theme ---------- */
  toggleTheme() {
    const order = ['dark', 'light', 'auto'];
    const cur = State.settings.theme || 'dark';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    saveSettings({ theme: next });
    toast(next === 'dark' ? 'تم تاریک' : next === 'light' ? 'تم روشن' : 'تم سیستم', { kind: 'info', duration: 1600 });
  },

  /* ---------- keyboard shortcuts ---------- */
  onKey(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const snap = engine.snapshot();
    const quick = (State.settings.quickAdjust || [1, 5, 10, 15]);
    switch (e.key) {
      case ' ':
        e.preventDefault();
        if (!snap.hasSession) return;
        if (snap.status === 'created') engine.start();
        else if (snap.status === 'running') engine.pause();
        else if (snap.status === 'paused') engine.resume();
        else if (snap.status === 'awaiting') engine.confirmNext();
        break;
      case 'l': case 'L': case 'ک':
        if (snap.hasSession) { snap.locked ? engine.unlock() : engine.lock(); }
        break;
      case 'f': case 'F': case 'ب':
        this.toggleFocus();
        break;
      case 's': case 'S': case 'س':
        if (snap.hasSession && snap.mode === 'cycle' && snap.status === 'running') engine.skipStep();
        break;
      case 'n': case 'N': case 'ی':
        if (snap.hasSession && snap.status === 'awaiting') engine.confirmNext();
        break;
      case '+': case '=':
        if (snap.hasSession) engine.addTime((quick[1] ?? 5) * 60000);
        break;
      case '-':
        if (snap.hasSession) engine.reduceTime((quick[1] ?? 5) * 60000);
        break;
      case '?':
        this.showShortcuts();
        break;
      default:
        if (/^[1-6]$/.test(e.key)) this.navigate(NAV[+e.key - 1].id);
    }
  },

  showShortcuts() {
    const rows = [
      ['Space', 'شروع / توقف موقت / ادامه'],
      ['L', 'قفل یا باز کردن تایمر'],
      ['F', 'حالت فوکوس'],
      ['N', 'تأیید مرحله بعد (انتقال دستی)'],
      ['S', 'رد کردن مرحله فعلی'],
      ['+ / −', 'افزودن / کاهش زمان سریع'],
      ['۱ تا ۶', 'جابه‌جایی بین صفحات'],
      ['Esc', 'بستن پنجره‌ها'],
    ];
    modal({
      title: 'کلیدهای میان‌بر',
      body: el('div', { class: 'shortcut-list' },
        rows.map(([k, d]) => el('div', { class: 'shortcut-row' },
          el('kbd', { text: k }), el('span', { text: d }))),
      ),
    });
  },

  /* ---------- alarm overlay ---------- */
  renderAlarmOverlay({ title, body, kind, actions }) {
    this.clearAlarmOverlay();
    const ic = kind === 'end' ? 'trophy' : kind === 'warn' ? 'bell' : 'alarm';
    const actionBtns = [];
    if (actions && actions.length) {
      actions.forEach(a => actionBtns.push(btn(a.label, { kind: 'primary', icon: a.icon, onclick: () => { a.onClick?.(); this.clearAlarmOverlay(); } })));
    } else if (kind === 'step') {
      actionBtns.push(btn('شروع مرحله بعد', { kind: 'primary', icon: 'next', onclick: confirmNextFromAlarm }));
    }
    const ov = el('div', { class: 'alarm-overlay', id: 'alarm-overlay' },
      el('div', { class: 'alarm-card' },
        el('div', { class: 'alarm-icon' }, icon(ic, 42)),
        el('h2', { class: 'alarm-title', text: title }),
        body ? el('p', { class: 'alarm-body', text: body }) : null,
        el('div', { class: 'alarm-actions' },
          actionBtns,
          kind !== 'warn' ? btn('۵ دقیقه دیگر', { kind: 'ghost', icon: 'clock', onclick: () => alarm.snooze(5) }) : null,
          btn('قطع آلارم', { kind: 'soft', icon: 'x', onclick: () => alarm.stop() }),
        ),
      ));
    this.overlayRoot.append(ov);
    requestAnimationFrame(() => ov.classList.add('open'));
  },
  clearAlarmOverlay() {
    const ov = document.getElementById('alarm-overlay');
    if (ov) ov.remove();
  },

  /* ---------- focus mode ---------- */
  toggleFocus() {
    const existing = document.getElementById('focus-overlay');
    if (existing) { this.closeFocus(); return; }
    this.openFocus();
  },

  openFocus() {
    if (document.getElementById('focus-overlay')) return;
    let wakeLock = null;
    let unsubTick = null;
    let unsubChange = null;
    const snap = engine.snapshot();
    if (!snap.hasSession) { toast('جلسه فعالی وجود ندارد', { kind: 'warn' }); return; }
    const ov = el('div', { class: 'focus-overlay', id: 'focus-overlay' });
    const digits = el('div', { class: 'countdown focus-digits', text: '--:--:--' });
    const status = el('div', { class: 'focus-status' });
    const stepName = el('div', { class: 'focus-step' });
    const controls = el('div', { class: 'focus-controls' });
    const render = () => {
      const s = engine.snapshot();
      if (!s.hasSession) { Shell.closeFocus(); return; }
      const rem = s.mode === 'cycle' && s.curStep ? s.curStep.remainingMs : s.remainingMs;
      digits.textContent = fmtCountdown(rem, { forceHours: true });
      stepName.textContent = s.mode === 'cycle' && s.curStep ? `${s.curStep.name} — تکرار ${s.curStep.rep + 1}${s.repeats ? ` از ${s.repeats}` : ''}` : s.name;
      status.innerHTML = '';
      status.append(badge(statusLabel(s.status), 'badge-status st-' + s.status));
      if (s.locked) status.append(badge('قفل‌شده', 'badge-status st-paused'));
      controls.innerHTML = '';
      const mkBtn = (lbl, ic, fn, kind = 'ghost') => { const b = btn(lbl, { kind, icon: ic, onclick: fn }); controls.append(b); return b; };
      if (s.status === 'created') mkBtn('شروع', 'play', () => engine.start(), 'primary');
      if (s.status === 'running') mkBtn('توقف موقت', 'pause', () => engine.pause());
      if (s.status === 'paused') mkBtn('ادامه', 'play', () => engine.resume(), 'primary');
      if (s.status === 'awaiting') mkBtn('شروع مرحله بعد', 'next', confirmNextFromAlarm, 'primary');
      mkBtn(snapLock(s), snapLock(s) === 'قفل' ? 'lock' : 'unlock', () => { s.locked ? engine.unlock() : engine.lock(); });
      mkBtn('خروج', 'x', () => Shell.closeFocus(), 'soft');
    };
    function snapLock(s) { return s.locked ? 'باز کردن قفل' : 'قفل'; }
    ov.append(
      el('div', { class: 'focus-inner' }, stepName, digits, status, controls),
    );
    this.overlayRoot.append(ov);
    requestAnimationFrame(() => ov.classList.add('open'));
    const fitFocus = () => fitCountdown(digits, ov.querySelector('.focus-inner'), { pad: 0.9, max: 140 });
    unsubTick = AppBus.on('timer:tick', render);
    unsubChange = AppBus.on('timer:changed', render);
    render();
    fitFocus();
    window.addEventListener('resize', fitFocus);
    this._focusCleanup = () => {
      if (unsubTick) unsubTick();
      if (unsubChange) unsubChange();
      window.removeEventListener('resize', fitFocus);
      if (wakeLock) wakeLock.release().catch(() => {});
      wakeLock = null;
    };
    // fullscreen + wake lock (best-effort)
    try {
      if (document.fullscreenElement == null && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
        this._focusFs = true;
      }
    } catch { /* noop */ }
    (async () => {
      try {
        if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
      } catch { /* noop */ }
    })();
    document.addEventListener('visibilitychange', onVisWake);
    function onVisWake() {
      if (!document.hidden && 'wakeLock' in navigator && !wakeLock) {
        navigator.wakeLock.request('screen').then(w => { wakeLock = w; }).catch(() => {});
      }
    }
    this._onVisWake = onVisWake;
  },

  closeFocus() {
    const ov = document.getElementById('focus-overlay');
    if (ov) ov.remove();
    if (this._focusCleanup) { try { this._focusCleanup(); } catch { /* noop */ } this._focusCleanup = null; }
    if (this._onVisWake) { document.removeEventListener('visibilitychange', this._onVisWake); this._onVisWake = null; }
    try {
      if (this._focusFs && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      this._focusFs = false;
    } catch { /* noop */ }
  },

  /* ---------- sound names (exposed for settings) ---------- */
  sounds: SOUNDS,
};

function applyTheme() {
  const pref = State.settings.theme || 'dark';
  const resolved = pref === 'auto'
    ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : pref;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'light' ? '#f4f6fb' : '#0a0e1a');
}

/**
 * «شروع مرحله بعد» از اورلی آلارم یا حالت فوکوس: مرحلهٔ بعد را شروع می‌کند و
 * آلارم (صدا + اورلی) را قطع می‌کند تا صفحه بسته شود.
 */
function confirmNextFromAlarm() {
  const r = engine.confirmNext();
  if (r && r.ok) {
    alarm.stop();          // stops sound, clears overlay, logs alarm_stopped
  } else if (r && r.error === 'locked') {
    toast('قفل تایمر باز نشده — ابتدا قفل را باز کنید', { kind: 'warn' });
  } else {
    // state already moved on (e.g. auto-advanced) — dismiss the alarm anyway
    alarm.stop();
  }
}
