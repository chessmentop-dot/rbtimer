/* RBTimer — Cycle Builder: create/edit/duplicate/delete cycle templates, start instantly */
import { el, btn, iconBtn, modal, confirmDialog, toast, badge, timeStepper, emptyState, segmented } from '../components.js';
import { icon } from '../icons.js';
import { Shell } from '../shell.js';
import { engine, alarm } from '../../runtime.js';
import { State, AppBus, saveCycles, logger } from '../../state.js';
import { fmtDurCompact, fmtDurHuman, MIN, SEC } from '../../core/time.js';
import { STEP_KINDS } from '../../data/defaults.js';
import { t } from '../../i18n.js';

export function renderCyclesView(root) {
  const unsubs = [];
  const un = fn => unsubs.push(fn);
  root.innerHTML = '';

  const head = el('div', { class: 'page-head' },
    el('div', { class: 'page-head-text' },
      el('h2', { text: 'چرخه‌های زمانی' }),
      el('p', { class: 'muted', text: 'چرخه = چند مرحله پشت‌سرهم با تکرار دلخواه. هر مرحله می‌تواند انتقال خودکار یا دستی داشته باشد.' })),
    btn('چرخهٔ جدید', { kind: 'primary', icon: 'plus', onclick: () => openEditor() }),
  );

  const grid = el('div', { class: 'cycle-grid' });
  const wrap = el('div', {}, head, grid);
  root.append(wrap);

  function kindBadge(kind) {
    const info = STEP_KINDS.find(k => k.id === kind) || STEP_KINDS[STEP_KINDS.length - 1];
    return el('span', { class: 'badge', style: { background: info.color + '22', color: info.color, border: `1px solid ${info.color}44` } }, info.name);
  }

  function renderList() {
    grid.innerHTML = '';
    if (!State.cycles.length) {
      grid.append(emptyState('cycles', 'هنوز چرخه‌ای نساخته‌اید',
        'چرخه‌ها برای الگوهایی مثل پومودورو یا برنامهٔ روز کار عالی‌اند.',
        btn('ساخت اولین چرخه', { kind: 'primary', icon: 'plus', onclick: () => openEditor() })));
      return;
    }
    State.cycles.forEach(cy => {
      const totalMs = cy.steps.reduce((a, b) => a + b.durationMs, 0) * (cy.repeats || 1);
      const stepsPreview = el('div', { class: 'cycle-steps' });
      cy.steps.forEach((st, i) => {
        stepsPreview.append(el('div', { class: 'cycle-step-pill', style: { '--c': (STEP_KINDS.find(k => k.id === st.kind) || STEP_KINDS[0]).color } },
          el('span', { class: 'pill-order', text: String(i + 1) }),
          el('span', { class: 'pill-name', text: st.name }),
          el('span', { class: 'pill-dur', text: fmtDurCompact(st.durationMs) }),
          st.transition === 'manual' ? icon('bell', 12) : null,
        ));
      });
      if (cy.repeats > 1) stepsPreview.append(el('span', { class: 'repeat-pill', text: `×${cy.repeats} تکرار` }));
      if (!cy.repeats) stepsPreview.append(el('span', { class: 'repeat-pill', text: '∞ نامحدود' }));

      const card = el('div', { class: 'card cycle-card-lg' },
        el('div', { class: 'cycle-lg-head' },
          el('div', {},
            el('h3', { class: 'cycle-title', text: cy.name }),
            el('div', { class: 'cycle-meta muted', text: `${cy.steps.length} مرحله · ${fmtDurHuman(totalMs)}` })),
          el('div', { class: 'cycle-lg-actions' },
            btn('شروع', { kind: 'primary', icon: 'play', onclick: () => startCycle(cy) }),
            iconBtn('edit', { title: 'ویرایش', onclick: () => openEditor(cy) }),
            iconBtn('copy', { title: 'کپی', onclick: () => {
              saveCycles([...State.cycles, { ...structuredClone(cy), id: 'c-' + Date.now().toString(36), name: cy.name + ' (کپی)' }]);
              renderList(); toast('کپی ساخته شد', { duration: 1500 });
            } }),
            iconBtn('trash', { title: 'حذف', onclick: async () => {
              if (await confirmDialog({ title: 'حذف چرخه', message: `چرخهٔ «${cy.name}» حذف شود؟`, danger: true, confirmLabel: 'حذف' })) {
                saveCycles(State.cycles.filter(x => x.id !== cy.id));
                renderList();
              }
            } }),
          )),
        stepsPreview,
      );
      grid.append(card);
    });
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
    Shell.navigate('timer');
    toast(`چرخه «${cy.name}» شروع شد`, { kind: 'success' });
  }

  /* ---------------- editor ---------------- */
  function openEditor(existing = null) {
    const draft = existing
      ? { name: existing.name, repeats: existing.repeats, transitionDefault: existing.transitionDefault, steps: structuredClone(existing.steps) }
      : { name: '', repeats: 1, transitionDefault: State.settings.defaultTransition || 'auto', steps: [] };

    const body = el('div', { class: 'cycle-editor' });

    /* name + repeats */
    const nameIn = el('input', { class: 'input', placeholder: 'نام چرخه (مثلاً برنامهٔ روز کار)', value: draft.name });
    const repeatsIn = el('input', { class: 'input num', inputmode: 'numeric', value: draft.repeats === 0 ? '∞' : String(draft.repeats) });
    const infBtn = btn('نامحدود', { kind: draft.repeats === 0 ? 'soft' : 'ghost', icon: 'cycles', onclick: () => {
      const inf = repeatsIn.value.trim() === '∞';
      repeatsIn.value = inf ? '2' : '∞';
      infBtn.classList.toggle('btn-soft', !inf);
    } });
    const transSeg = segmented({
      options: [{ value: 'auto', label: 'انتقال خودکار' }, { value: 'manual', label: 'انتقال دستی' }],
      value: draft.transitionDefault,
      onChange: v => { draft.transitionDefault = v; steps.forEach(st => { st.transition = v; renderSteps(); }); },
    });

    /* steps editor */
    const stepsBox = el('div', { class: 'steps-box' });
    const totalLine = el('div', { class: 'editor-total' });
    let steps = draft.steps;

    function addStep() {
      steps.push({
        id: 'st-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        name: '',
        kind: 'work',
        durationMs: 25 * MIN,
        transition: draft.transitionDefault,
      });
      renderSteps();
    }

    function renderSteps() {
      stepsBox.innerHTML = '';
      if (!steps.length) {
        stepsBox.append(el('div', { class: 'muted', text: 'هنوز مرحله‌ای اضافه نشده — با دکمهٔ پایین شروع کنید' }));
      }
      steps.forEach((st, i) => {
        const nameIn2 = el('input', { class: 'input', placeholder: 'نام مرحله', value: st.name });
        nameIn2.addEventListener('input', () => { st.name = nameIn2.value; });
        const kindSel = el('select', { class: 'input select' });
        STEP_KINDS.forEach(k => kindSel.append(el('option', { value: k.id, text: k.name })));
        kindSel.value = st.kind;
        kindSel.addEventListener('change', () => { st.kind = kindSel.value; renderSteps(); });
        const dur = timeStepper({ ms: st.durationMs, compact: true, onChange: v => { st.durationMs = v; updateTotal(); } });
        st.transitionSel = segmented({
          options: [{ value: 'auto', label: 'خودکار' }, { value: 'manual', label: 'دستی' }],
          value: st.transition,
          onChange: v => { st.transition = v; },
        });
        const row = el('div', { class: 'step-edit-row' },
          el('div', { class: 'step-edit-order' },
            el('span', { class: 'order-num', text: String(i + 1) }),
            el('div', { class: 'order-btns' },
              iconBtn('chevronUp', { title: 'بالا', size: 13, disabled: i === 0, onclick: () => { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; renderSteps(); } }),
              iconBtn('chevronDown', { title: 'پایین', size: 13, disabled: i === steps.length - 1, onclick: () => { [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; renderSteps(); } }),
            )),
          el('div', { class: 'step-edit-main' },
            nameIn2,
            el('div', { class: 'step-edit-grid' },
              el('div', { class: 'se-field' }, el('span', { class: 'se-lbl', text: 'نوع' }), kindSel),
              el('div', { class: 'se-field' }, el('span', { class: 'se-lbl', text: 'مدت' }), dur.el),
              el('div', { class: 'se-field wide' }, el('span', { class: 'se-lbl', text: 'انتقال' }), st.transitionSel),
            )),
          iconBtn('copy', { title: 'تکرار این مرحله', size: 15, onclick: () => { steps.splice(i + 1, 0, { ...structuredClone(st), id: 'st-' + Date.now().toString(36) }); renderSteps(); } }),
          iconBtn('trash', { title: 'حذف مرحله', size: 15, onclick: () => { steps.splice(i, 1); renderSteps(); } }),
        );
        stepsBox.append(row);
      });
      updateTotal();
    }

    function updateTotal() {
      const per = steps.reduce((a, b) => a + (b.durationMs || 0), 0);
      const rep = parseInt(String(repeatsIn.value).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)), 10);
      const isInf = String(repeatsIn.value).trim() === '∞';
      const total = isInf ? per : per * (rep || 1);
      totalLine.textContent = isInf
        ? `هر دور: ${fmtDurHuman(per)} · اجرای نامحدود`
        : `مجموع: ${fmtDurHuman(total)}${rep > 1 ? ` (${rep} × ${fmtDurHuman(per)})` : ''}`;
    }
    repeatsIn.addEventListener('input', updateTotal);

    body.append(
      el('div', { class: 'editor-grid2' },
        el('div', { class: 'ef' }, el('label', { class: 'f-label', text: 'نام چرخه' }), nameIn),
        el('div', { class: 'ef' }, el('label', { class: 'f-label', text: 'تعداد تکرار' }), el('div', { class: 'repeats-row' }, repeatsIn, infBtn)),
      ),
      el('div', { class: 'ef' }, el('label', { class: 'f-label', text: 'انتقال پیش‌فرض مراحل' }), transSeg),
      el('div', { class: 'steps-head' },
        el('label', { class: 'f-label', text: 'مراحل' }),
        btn('افزودن مرحله', { kind: 'soft', icon: 'plus', onclick: addStep })),
      stepsBox,
      totalLine,
    );

    renderSteps();

    modal({
      title: existing ? 'ویرایش چرخه' : 'چرخهٔ جدید',
      body, wide: true,
      actions: [
        {
          label: 'ذخیره چرخه', kind: 'primary', icon: 'check', onClick: () => {
            if (!steps.length) { toast('حداقل یک مرحله لازم است', { kind: 'warn' }); return false; }
            const isInf = String(repeatsIn.value).trim() === '∞';
            const rep = isInf ? 0 : Math.max(0, Math.min(999, parseInt(String(repeatsIn.value).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)), 10) || 1));
            const clean = steps.map((st, i) => ({
              id: st.id, name: st.name || `مرحله ${i + 1}`, kind: st.kind,
              durationMs: Math.max(5 * SEC, st.durationMs), transition: st.transition,
            }));
            const rec = {
              id: existing ? existing.id : 'c-' + Date.now().toString(36),
              name: nameIn.value.trim() || 'چرخه بدون نام',
              repeats: rep, transitionDefault: draft.transitionDefault, steps: clean,
              categoryId: existing?.categoryId || null, tags: existing?.tags || [],
            };
            if (existing) {
              const idx = State.cycles.findIndex(c => c.id === existing.id);
              if (idx >= 0) State.cycles[idx] = rec;
            } else State.cycles.push(rec);
            saveCycles([...State.cycles]);
            renderList();
            toast('چرخه ذخیره شد', { kind: 'success' });
          },
        },
        {
          label: 'ذخیره و شروع', kind: 'soft', icon: 'play', onClick: () => {
            if (!steps.length) { toast('حداقل یک مرحله لازم است', { kind: 'warn' }); return false; }
            const isInf = String(repeatsIn.value).trim() === '∞';
            const rep = isInf ? 0 : Math.max(0, Math.min(999, parseInt(String(repeatsIn.value).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)), 10) || 1));
            const clean = steps.map((st, i) => ({
              id: st.id, name: st.name || `مرحله ${i + 1}`, kind: st.kind,
              durationMs: Math.max(5 * SEC, st.durationMs), transition: st.transition,
            }));
            const rec = {
              id: existing ? existing.id : 'c-' + Date.now().toString(36),
              name: nameIn.value.trim() || 'چرخه بدون نام',
              repeats: rep, transitionDefault: draft.transitionDefault, steps: clean,
              categoryId: existing?.categoryId || null, tags: existing?.tags || [],
            };
            if (existing) {
              const idx = State.cycles.findIndex(c => c.id === existing.id);
              if (idx >= 0) State.cycles[idx] = rec;
            } else State.cycles.push(rec);
            saveCycles([...State.cycles]);
            startCycle(rec);
          },
        },
      ],
    });
  }

  renderList();
  un(AppBus.on('data:changed', d => { if (d.kind === 'cycles') renderList(); }));

  return () => unsubs.forEach(f => f());
}
