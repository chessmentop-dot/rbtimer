/* RBTimer — Settings: general, timer behavior, alarms, goals, categories, data management, privacy */
import { el, btn, iconBtn, modal, confirmDialog, toast, chip, switchToggle, segmented, slider, badge, kpi } from '../components.js';
import { icon } from '../icons.js';
import { Shell } from '../shell.js';
import { engine, alarm } from '../../runtime.js';
import { AppBus, State, storage, logger, saveSettings, saveCategories } from '../../state.js';
import { timeStepper, emptyState } from '../components.js';
import { fmtStamp, dayKey, faNum, MIN } from '../../core/time.js';
import { downloadFile, toCSV } from '../../core/util.js';
import { SOUNDS, CATEGORY_COLORS, STEP_KINDS, DEFAULT_SETTINGS } from '../../data/defaults.js';
import { listCustomSounds, saveCustomSound, deleteCustomSound } from '../../core/custom-audio.js';
import { generateSampleSessions } from '../../core/analytics.js';
import { EVENT_TYPES } from '../../core/logger.js';

export function renderSettingsView(root) {
  const unsubs = [];
  const un = fn => unsubs.push(fn);
  root.innerHTML = '';
  const soundSelectFills = [];   // used by the alarm card before its helpers run

  const wrap = el('div', { class: 'settings-wrap' });
  root.append(wrap);

  function section(title, ic) {
    const card = el('section', { class: 'card settings-card' });
    card.append(el('div', { class: 'card-head' }, icon(ic, 17), el('span', { text: title })));
    wrap.append(card);
    return card;
  }

  const S = () => State.settings;

  /* ================= عمومی ================= */
  {
    const card = section('عمومی و نمایش', 'settings');
    card.append(
      row('تم ظاهری', segmented({
        options: [{ value: 'dark', label: 'تاریک' }, { value: 'light', label: 'روشن' }, { value: 'auto', label: 'سیستم' }],
        value: S().theme, onChange: v => saveSettings({ theme: v }),
      })),
      row('نمایش اعداد', segmented({
        options: [{ value: 'fa', label: 'فارسی (۱۲۳)' }, { value: 'latn', label: 'لاتین (123)' }],
        value: S().digits, onChange: v => saveSettings({ digits: v }),
      })),
      row('تقویم نمایش تاریخ', segmented({
        options: [{ value: 'persian', label: 'شمسی' }, { value: 'gregory', label: 'میلادی' }],
        value: S().calendar, onChange: v => saveSettings({ calendar: v }),
      })),
      row('شروع هفته', segmented({
        options: [{ value: 6, label: 'شنبه' }, { value: 0, label: 'یکشنبه' }, { value: 1, label: 'دوشنبه' }],
        value: S().weekStart, onChange: v => saveSettings({ weekStart: v }),
      })),
      row('یادآوری استراحت پس از فعالیت پیوسته (دقیقه)', numberBox(S().restReminderMin, 0, 240, v => saveSettings({ restReminderMin: v }))),
    );
  }

  /* ================= تایمر ================= */
  {
    const card = section('رفتار تایمر', 'timer');
    card.append(
      row('انتقال پیش‌فرض مراحل چرخه', segmented({
        options: [{ value: 'auto', label: 'خودکار' }, { value: 'manual', label: 'دستی' }],
        value: S().defaultTransition, onChange: v => saveSettings({ defaultTransition: v }),
      })),
      swRow('توقف موقت در حالت قفل', 'هنگام قفل بودن تایمر، Pause و Resume همچنان مجاز باشند', S().allowPauseWhileLocked !== false,
        v => saveSettings({ allowPauseWhileLocked: v })),
      swRow('تأیید پیش از پایان جلسه', 'هنگام فشردن «پایان جلسه» پرسیده شود', S().confirmStop !== false,
        v => saveSettings({ confirmStop: v })),
    );
    /* quick adjust chips */
    const qaBox = el('div', { class: 'qa-chips' });
    const opts = [1, 2, 3, 5, 10, 15, 20, 30];
    opts.forEach(n => {
      qaBox.append(chip(String(n), {
        active: (S().quickAdjust || []).includes(n),
        onclick: () => {
          const cur = [...(S().quickAdjust || [])];
          const i = cur.indexOf(n);
          if (i >= 0) { if (cur.length > 1) cur.splice(i, 1); }
          else cur.push(n);
          saveSettings({ quickAdjust: cur.sort((a, b) => a - b) });
          renderQuickAdjust();
        },
      }));
    });
    const qaRow = el('div', {});
    function renderQuickAdjust() {
      qaRow.innerHTML = '';
      qaRow.append(row('دکمه‌های میان‌بر تغییر زمان (دقیقه)', qaBox));
    }
    renderQuickAdjust();
    card.append(qaRow);
  }

  /* ================= آلارم ================= */
  {
    const card = section('آلارم و اعلان‌ها', 'bell');
    const A = () => S().alarm || {};
    const alarmSwitch = swRow('آلارم فعال', 'پخش صدا در پایان جلسه، مراحل و هشدارها', A().enabled !== false,
      v => { saveSettings({ alarm: { ...A(), enabled: v } }); logger.log('alarm_toggled', { after: v ? 1 : 0 }); });
    card.append(alarmSwitch);

    card.append(row('صدای پایان جلسه', soundSelect('endSound')));
    card.append(row('صدای پایان مرحله', soundSelect('stepSound')));
    card.append(row('صدای هشدار نزدیک به پایان', soundSelect('warnSound')));

    card.append(row('میزان صدا', slider({
      value: Math.round((A().volume ?? 0.8) * 100), min: 0, max: 100,
      onChange: v => saveSettings({ alarm: { ...A(), volume: v / 100 } }, { silent: true }),
      format: v => faNum(v) + '٪',
    })));
    card.append(row('حداکثر مدت پخش آلارم', segmented({
      options: [1, 2, 5, 10, 20, 30, 60].map(n => ({ value: n, label: faNum(n) + '′' })),
      value: A().maxAlarmMin ?? 20,
      onChange: v => saveSettings({ alarm: { ...A(), maxAlarmMin: v } }),
    })));
    card.append(row('توالی Snooze', segmented({
      options: [1, 5, 10, 15].map(n => ({ value: n, label: faNum(n) + ' دقیقه' })),
      value: A().snoozeMin ?? 5,
      onChange: v => saveSettings({ alarm: { ...A(), snoozeMin: v } }),
    })));

    /* صداهای دلخواه کاربر */
    const customBox = el('div', { class: 'qa-chips' });
    async function renderCustom() {
      customBox.innerHTML = '';
      const list = await listCustomSounds();
      if (!list.length) {
        customBox.append(el('span', { class: 'muted tiny', text: 'هنوز صدایی اضافه نشده است.' }));
        return;
      }
      list.forEach(sd => {
        customBox.append(chip('🎵 ' + sd.name, {
          onclick: () => { alarm.ensureUnlocked(); alarm.test('custom:' + sd.id); },
        }));
        customBox.append(btn('حذف', { kind: 'soft', size: 'sm', icon: 'trash', onclick: async () => {
          await deleteCustomSound(sd.id);
          alarm.invalidateCustom(sd.id);
          logger.log('custom_sound_deleted', { meta: { id: sd.id } });
          renderCustom();
          refreshSoundSelects();
        } }));
      });
    }
    const fileInput = el('input', { type: 'file', accept: 'audio/*', style: { display: 'none' } });
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files[0];
      if (!f) return;
      if (f.size > 15 * 1024 * 1024) { toast('حجم فایل باید کمتر از ۱۵ مگابایت باشد', { kind: 'warn' }); fileInput.value = ''; return; }
      const name = (String(f.name).replace(/\.[^.]+$/, '') || 'صدای دلخواه').slice(0, 40);
      try {
        const r = await saveCustomSound(name, f);
        logger.log('custom_sound_added', { meta: { id: r.id, name } });
        toast('صدا اضافه شد — در انتخاب‌کننده‌های صدا با نام «' + name + '» موجود است', { kind: 'success' });
        renderCustom();
        refreshSoundSelects();
      } catch { toast('ذخیره صدا ممکن نشد (حافظه مرورگر)', { kind: 'warn' }); }
      fileInput.value = '';
    });
    const addSoundBtn = btn('افزودن صدا از دستگاه', { kind: 'primary', size: 'sm', icon: 'plus', onclick: () => fileInput.click() });
    card.append(row('صداهای من', el('div', { class: 'inline-actions' }, addSoundBtn, fileInput)));
    card.append(el('div', { class: 'qa-chips' }, customBox));
    renderCustom();

    /* warning thresholds */
    const warnBox = el('div', { class: 'qa-chips' });
    const wopts = [0.5, 1, 2, 3, 5, 10, 15];
    function renderWarn() {
      warnBox.innerHTML = '';
      wopts.forEach(w => {
        warnBox.append(chip(w < 1 ? '۳۰ ثانیه' : faNum(w) + ' دقیقه', {
          active: (S().warnThresholds || []).includes(w),
          onclick: () => {
            const cur = [...(S().warnThresholds || [])];
            const i = cur.indexOf(w);
            if (i >= 0) { if (cur.length) cur.splice(i, 1); }
            else cur.push(w);
            saveSettings({ warnThresholds: cur.sort((a, b) => a - b) });
            renderWarn();
          },
        }));
      });
    }
    card.append(row('هشدار چند دقیقه مانده', warnBox));
    renderWarn();

    /* notifications */
    const permBadge = el('span', {});
    function renderPerm() {
      const p = alarm.permission();
      permBadge.innerHTML = '';
      permBadge.append(badge(
        p === 'granted' ? 'مجوز داده شده' : p === 'denied' ? 'رد شده' : p === 'unsupported' ? 'پشتیبانی نمی‌شود' : 'داده نشده',
        p === 'granted' ? 'badge-auto' : p === 'denied' ? 'badge-manual' : ''));
    }
    renderPerm();
    card.append(
      swRow('اعلان مرورگر', 'نمایش Notification سیستم هنگام پایان جلسه/مرحله', A().notify !== false,
        v => saveSettings({ alarm: { ...A(), notify: v } })),
      row('وضعیت مجوز اعلان', el('div', { class: 'inline-actions' }, permBadge,
        btn('درخواست مجوز', { kind: 'soft', size: 'sm', icon: 'shield', onclick: async () => {
          const r = await alarm.requestPermission();
          renderPerm();
          toast(r === 'granted' ? 'مجوز اعلان داده شد' : r === 'denied' ? 'مجوز رد شد' : 'مجوز در دسترس نیست', { kind: r === 'granted' ? 'success' : 'warn' });
        } }))),
      btn('تست صدای پایان', { kind: 'ghost', icon: 'alarm', onclick: () => { alarm.ensureUnlocked(); alarm.test(A().endSound || 'chime'); } }),
    );
    card.append(el('div', { class: 'note-box' }, icon('info', 15),
      el('span', { text: 'آلارم‌ها و هشدارها پیوسته پخش می‌شوند تا دکمهٔ «قطع آلارم» را بزنید؛ حداکثر تا «حداکثر مدت پخش». برای پخش در تب پس‌زمینه، یک بار روی صفحه کلیک کنید (سیاست Autoplay) و برنامه را باز نگه دارید — اگر کاملاً بسته شود، مرورگر اجازهٔ آلارم نمی‌دهد. صداهای دلخواه روی همین دستگاه ذخیره می‌شوند.' })));
  }

  /* ================= اهداف ================= */
  {
    const card = section('اهداف زمانی', 'target');
    const G = () => S().goals || {};
    card.append(
      row('هدف روزانه (دقیقه فعالیت)', numberBox(G().dailyMin ?? 0, 0, 960, v => saveSettings({ goals: { ...G(), dailyMin: v } }))),
      row('هدف هفتگی (دقیقه فعالیت)', numberBox(G().weeklyMin ?? 0, 0, 5000, v => saveSettings({ goals: { ...G(), weeklyMin: v } }))),
    );
    const perBox = el('div', { class: 'percat-box' });
    State.categories.forEach(c => {
      perBox.append(el('div', { class: 'percat-row' },
        el('i', { class: 'dot', style: { background: c.color } }),
        el('span', { class: 'percat-name', text: c.name }),
        numberBox((G().perCategory || {})[c.id] ?? 0, 0, 3000, v => {
          const pc = { ...(G().perCategory || {}) };
          if (v > 0) pc[c.id] = v; else delete pc[c.id];
          saveSettings({ goals: { ...G(), perCategory: pc } });
        }, 'دقیقه/هفته'),
      ));
    });
    card.append(el('div', { class: 'sub-title', text: 'اهداف هفتگی هر دسته (اختیاری)' }), perBox);
  }

  /* ================= دسته‌بندی‌ها ================= */
  {
    const card = section('دسته‌بندی‌ها', 'tag');
    const box = el('div', { class: 'cat-manager' });
    function renderCats() {
      box.innerHTML = '';
      State.categories.forEach((c, i) => {
        const nameIn = el('input', { class: 'input', value: c.name });
        nameIn.addEventListener('change', () => {
          const list = [...State.categories];
          list[i] = { ...c, name: nameIn.value.trim() || c.name, updatedAt: Date.now() };
          saveCategories(list); renderCats();
        });
        const colorRow = el('div', { class: 'color-dots' });
        CATEGORY_COLORS.forEach(col => {
          colorRow.append(el('button', {
            class: 'color-dot' + (c.color === col ? ' is-active' : ''), style: { background: col }, type: 'button',
            onclick: () => {
              const list = [...State.categories];
              list[i] = { ...c, color: col, updatedAt: Date.now() };
              saveCategories(list); renderCats();
            },
          }));
        });
        box.append(el('div', { class: 'cat-row' },
          el('i', { class: 'dot big', style: { background: c.color } }),
          nameIn,
          colorRow,
          iconBtn('trash', { title: 'حذف', onclick: async () => {
            if (await confirmDialog({ title: 'حذف دسته', message: `دستهٔ «${c.name}» حذف شود؟ جلسات قبلی بدون دسته می‌شوند.`, danger: true, confirmLabel: 'حذف' })) {
              if (State.categories.length <= 1) { toast('حداقل یک دسته لازم است', { kind: 'warn' }); return; }
              saveCategories(State.categories.filter(x => x.id !== c.id));
              renderCats();
            }
          } }),
        ));
      });
    }
    renderCats();
    card.append(box,
      btn('افزودن دسته', { kind: 'soft', icon: 'plus', onclick: () => {
        saveCategories([...State.categories, { id: 'cat-' + Date.now().toString(36), name: 'دستهٔ جدید', color: CATEGORY_COLORS[Math.floor(Math.random() * CATEGORY_COLORS.length)], icon: 'tag' }]);
        renderCats();
      } }));
  }

  /* ================= داده‌ها ================= */
  {
    const card = section('داده‌ها و پشتیبان‌گیری', 'database');
    const usage = storage.usageBytes();
    const counts = {
      sessions: (storage.read('sessions', []) || []).length,
      events: (storage.read('events', []) || []).length,
      cycles: State.cycles.length,
      presets: State.presets.length,
    };
    card.append(el('div', { class: 'mini-kpis' },
      kpi({ label: 'حجم داده', value: faNum(Math.max(1, Math.round(usage / 1024))) + ' KB', ic: 'database' }),
      kpi({ label: 'جلسات', value: faNum(String(counts.sessions)) }),
      kpi({ label: 'رویدادها', value: faNum(String(counts.events)) }),
      kpi({ label: 'چرخه‌ها', value: faNum(String(counts.cycles)) }),
    ));
    card.append(
      el('div', { class: 'inline-actions' },
        btn('خروجی کامل (JSON)', { kind: 'soft', icon: 'download', onclick: () => {
          downloadFile(`rbtimer-backup-${dayKey(Date.now())}.json`, JSON.stringify(storage.exportAll(), null, 2));
          logger.log('data_exported', { meta: { kind: 'json' } });
          toast('پشتیبان JSON دانلود شد', { kind: 'success' });
        } }),
        btn('ورود پشتیبان', { kind: 'ghost', icon: 'upload', onclick: importFlow }),
        btn('دادهٔ نمونه (۳۵ روز)', { kind: 'ghost', icon: 'sparkles', onclick: async () => {
          if (await confirmDialog({ title: 'دادهٔ نمونه', message: '۳۵ روز جلسات و رویدادهای واقعی‌نما برای دیدن قدرت داشبورد ساخته می‌شود. قابل حذف است. ادامه؟', confirmLabel: 'بساز' })) {
            const gen = generateSampleSessions({ now: Date.now(), categories: State.categories, days: 35 });
            const sessions = storage.read('sessions', []) || [];
            storage.write('sessions', sessions.concat(gen));
            logger.log('sample_created', { meta: { count: gen.length } });
            toast(`${gen.length} جلسهٔ نمونه ساخته شد — داشبورد را ببینید!`, { kind: 'success' });
            AppBus.emit('data:changed', { kind: 'sessions' });
          }
        } }),
        btn('پاک کردن همهٔ داده‌ها', { kind: 'danger', icon: 'trash', onclick: async () => {
          if (await confirmDialog({ title: 'حذف کامل', message: 'همهٔ جلسات، رویدادها، چرخه‌ها و تنظیمات پاک شوند؟ این کار بازگشت‌پذیر نیست!', danger: true, confirmLabel: 'همه را پاک کن' })
            && await confirmDialog({ title: 'مطمئنید؟', message: 'تأیید نهایی — پیشنهاد می‌شود اول خروجی JSON بگیرید.', danger: true, confirmLabel: 'بله، پاک کن' })) {
            storage.clearAll();
            logger.log('data_cleared', { meta: { kind: 'all' } });
            location.reload();
          }
        } }),
      ),
      el('div', { class: 'muted tiny pad-h', text: 'همهٔ داده‌ها فقط روی همین دستگاه (localStorage) ذخیره می‌شوند — هیچ ارسال یا همگام‌سازی خارجی وجود ندارد.' }),
    );
  }

  /* ================= حریم خصوصی ================= */
  {
    const card = section('حریم خصوصی', 'shield');
    card.append(el('div', { class: 'privacy-text' },
      el('p', { text: 'RB تایمر فقط رفتار شما را داخل خود برنامه ثبت می‌کند: شروع، توقف، ادامه، افزودن/کاهش زمان، قفل، مراحل چرخه و رویدادهای مشابه. هیچ‌گونه ضبط کلیدهای فشرده‌شده، اسکرین‌شات، محتوای شخصی، میکروفون، موقعیت مکانی یا فعالیت خارج از برنامه انجام نمی‌شود.' }),
      el('p', { text: 'یادداشت‌های جلسات فقط در خود جلسه ذخیره می‌شوند و هرگز وارد رویدادها یا تحلیل‌ها نمی‌شوند. هر زمان می‌توانید داده‌ها را ببینید (تایم‌لاین هر جلسه)، خروجی بگیرید یا کاملاً حذف کنید.' }),
      el('div', { class: 'inline-actions' },
        btn('مشاهدهٔ رویدادهای ثبت‌شده', { kind: 'soft', icon: 'eye', onclick: showEventLog }),
      )));
  }

  /* ================= درباره ================= */
  {
    const card = section('درباره', 'info');
    card.append(
      el('div', { class: 'about-text' },
        el('p', { text: 'RB تایمر نسخهٔ ۱.۰.۴ — سیستم مدیریت زمان، تایمر چرخه‌ای و تحلیل رفتار. کاملاً آفلاین و بدون سرور؛ آمادهٔ نصب به‌صورت PWA.' }),
        el('p', { class: 'muted tiny', text: 'موتور زمان‌سنج بر پایهٔ timestamp است و از Refresh، تعلیق تب و تغییر ساعت خطا نمی‌گیرد. با کلید ؟ کلیدهای میان‌بر را ببینید.' }),
      ));
  }

  /* ---------------- helpers ---------------- */
  function row(label, control) {
    return el('div', { class: 'set-row' },
      el('span', { class: 'set-label', text: label }),
      el('div', { class: 'set-control' }, control));
  }
  function swRow(label, hint, checked, onChange) {
    return switchToggle({ label, hint, checked, onChange }).el;
  }
  function numberBox(value, min, max, onChange, suffix = '') {
    const input = el('input', { class: 'input num', inputmode: 'numeric', value: faNum(String(value ?? 0)) });
    input.addEventListener('change', () => {
      const n = parseInt(String(input.value).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)), 10) || 0;
      const v = Math.max(min, Math.min(max, n));
      input.value = faNum(String(v));
      onChange(v);
    });
    return el('span', { class: 'num-box' }, input, suffix ? el('span', { class: 'muted tiny', text: suffix }) : null);
  }
  function refreshSoundSelects() { soundSelectFills.forEach(f => f()); }
  function soundSelect(key) {
    const A = () => S().alarm || {};
    const sel = el('select', { class: 'input select' });
    const fill = async () => {
      sel.innerHTML = '';
      SOUNDS.forEach(sd => sel.append(el('option', { value: sd.id, text: sd.name })));
      const customs = await listCustomSounds();
      if (customs.length) {
        const grp = el('optgroup', { label: '🎵 صداهای من' });
        customs.forEach(sd => grp.append(el('option', { value: 'custom:' + sd.id, text: sd.name })));
        sel.append(grp);
      }
      sel.value = A()[key] || 'chime';
    };
    fill();
    soundSelectFills.push(fill);
    sel.addEventListener('change', () => saveSettings({ alarm: { ...A(), [key]: sel.value } }, { silent: true }));
    return el('span', { class: 'inline-actions' }, sel,
      btn('تست', { kind: 'ghost', size: 'sm', icon: 'alarm', onclick: () => { alarm.ensureUnlocked(); alarm.test(sel.value); } }));
  }

  function importFlow() {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', () => {
      const file = input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const obj = JSON.parse(String(reader.result));
          modal({
            title: 'روش ورود داده',
            body: el('p', { class: 'confirm-msg', text: 'جایگزینی همهٔ داده‌ها با فایل پشتیبان، یا ادغام (حفظ داده‌های فعلی و افزودن جدیدها)؟' }),
            actions: [
              { label: 'ادغام', kind: 'soft', onClick: () => doImport(obj, 'merge') },
              { label: 'جایگزینی کامل', kind: 'danger', onClick: () => doImport(obj, 'replace') },
            ],
          });
        } catch {
          toast('فایل پشتیبان معتبر نیست', { kind: 'warn' });
        }
      };
      reader.readAsText(file);
    });
    input.click();
  }
  function doImport(obj, mode) {
    try {
      const counts = storage.importAll(obj, mode);
      logger.log('data_imported', { meta: { mode, ...counts } });
      toast('داده‌ها وارد شد — صفحه نوسازی می‌شود', { kind: 'success' });
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      toast('ورود داده ناموفق بود: ساختار نامعتبر', { kind: 'warn' });
    }
  }

  function showEventLog() {
    const events = (storage.read('events', []) || []).slice().reverse().slice(0, 300);
    const box = el('div', { class: 'event-log' });
    if (!events.length) box.append(el('div', { class: 'muted pad', text: 'رویدادی ثبت نشده است.' }));
    events.forEach(e => {
      box.append(el('div', { class: 'el-row' },
        el('span', { class: 'el-time muted tiny', text: fmtStamp(e.t) }),
        el('span', { class: 'el-type', text: EVENT_TYPES[e.type] || e.type }),
        e.deltaMs != null ? el('span', { class: 'el-delta', text: (e.deltaMs >= 0 ? '+' : '−') + faNum(String(Math.abs(Math.round(e.deltaMs / 60000 * 100) / 100))) + 'د' }) : null,
      ));
    });
    const body = el('div', {},
      el('p', { class: 'muted tiny', text: `۳۰۰ رویداد آخر از ${faNum(String((storage.read('events', []) || []).length))} رویداد ثبت‌شده — همهٔ داده‌ها قابل خروجی و حذف‌اند.` }),
      box);
    modal({ title: 'رویدادهای ثبت‌شده', body, wide: true });
  }

  return () => unsubs.forEach(f => f());
}
