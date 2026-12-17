/* RBTimer — UI components: el(), modal, toast, ring, steppers, switches, tag input, … */
import { icon } from './icons.js';
import { faNum, fmtCountdown, fmtDurHuman, MIN, HOUR, SEC } from '../core/time.js';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'value') node.value = v;
    else if (k === 'checked') node.checked = !!v;
    else if (k === 'disabled') node.disabled = !!v;
    else if (k === 'selected') node.selected = !!v;
    else node.setAttribute(k, v);
  }
  const append = c => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) return c.forEach(append);
    if (c instanceof Node) node.appendChild(c);
    else node.appendChild(document.createTextNode(String(c)));
  };
  children.forEach(append);
  return node;
}

/* ---------------- buttons & chips ---------------- */
export function btn(label, { kind = 'ghost', icon: ic, size, onclick, title, disabled, id } = {}) {
  const b = el('button', { class: `btn btn-${kind}${size ? ' btn-' + size : ''}`, onclick, title, disabled, id, type: 'button' });
  if (ic) b.appendChild(icon(ic, size === 'sm' ? 15 : 18));
  if (label) b.appendChild(el('span', { text: label }));
  return b;
}
export function iconBtn(ic, { title, onclick, kind = '', size = 18, disabled } = {}) {
  return el('button', { class: `icon-btn ${kind}`, title, onclick, disabled, type: 'button' }, icon(ic, size));
}
export function chip(text, { kind = '', onclick, active, title } = {}) {
  return el('button', { class: `chip ${kind} ${active ? 'is-active' : ''}`, onclick, title, type: 'button' }, text);
}
export function badge(text, kind = '') {
  return el('span', { class: `badge ${kind}` }, text);
}
export function statusBadge(status, label) {
  return el('span', { class: `badge badge-status st-${status}` }, label);
}

/* ---------------- modal & dialog ---------------- */
let modalLayer = null;
function getModalLayer() {
  if (!modalLayer) {
    modalLayer = el('div', { class: 'modal-layer', id: 'modal-layer' });
    document.body.appendChild(modalLayer);
  }
  return modalLayer;
}

export function modal({ title, body, actions = [], onClose, wide = false, noPad = false }) {
  const layer = getModalLayer();
  const close = () => {
    card.classList.add('closing');
    setTimeout(() => {
      wrap.remove();
      if (!layer.children.length) layer.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      if (onClose) onClose();
    }, 140);
  };
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const wrap = el('div', { class: 'modal-backdrop', onclick: e => { if (e.target === wrap) close(); } });
  const card = el('div', { class: `modal-card${wide ? ' wide' : ''}${noPad ? ' no-pad' : ''}`, role: 'dialog', 'aria-modal': 'true' });
  const head = el('div', { class: 'modal-head' },
    el('h3', { class: 'modal-title', text: title || '' }),
    iconBtn('x', { title: 'بستن', onclick: close }),
  );
  const bodyEl = el('div', { class: 'modal-body' });
  if (body) { if (body instanceof Node) bodyEl.appendChild(body); else bodyEl.innerHTML = body; }
  const foot = actions.length ? el('div', { class: 'modal-foot' }, actions.map(a =>
    btn(a.label, { kind: a.kind || 'ghost', icon: a.icon, onclick: () => { const r = a.onClick?.(close); if (r !== false && a.keepOpen !== true) close(); } })
  )) : null;
  card.append(head, bodyEl);
  if (foot) card.append(foot);
  wrap.append(card);
  layer.append(wrap);
  layer.classList.add('open');
  document.addEventListener('keydown', onKey);
  return { close, card, bodyEl };
}

export function confirmDialog({ title = 'تأیید', message, confirmLabel = 'تأیید', danger = false }) {
  return new Promise(resolve => {
    modal({
      title,
      body: el('p', { class: 'confirm-msg', text: message }),
      actions: [
        { label: 'انصراف', kind: 'ghost', onClick: () => resolve(false) },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => resolve(true) },
      ],
      onClose: () => resolve(false),
    });
  });
}

/* ---------------- toasts ---------------- */
let toastBox = null;
export function toast(message, { kind = 'info', duration = 3800 } = {}) {
  if (!toastBox) { toastBox = el('div', { class: 'toast-box', id: 'toast-box' }); document.body.appendChild(toastBox); }
  const t = el('div', { class: `toast toast-${kind}` }, message);
  toastBox.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, duration);
}

/* ---------------- progress ring ---------------- */
export function ringProgress({ size = 280, stroke = 14, gradient = true } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gid = 'rg' + Math.random().toString(36).slice(2, 7);
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', 'ring-svg');
  let defs = '';
  if (gradient) defs = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="var(--accent)"/><stop offset="100%" stop-color="var(--accent2)"/>
    </linearGradient></defs>`;
  svg.innerHTML = `${defs}
    <circle class="ring-bg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--ring-bg)" stroke-width="${stroke}"/>
    <circle class="ring-fg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none"
      stroke="${gradient ? `url(#${gid})` : 'var(--accent)'}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
  const fg = svg.querySelector('.ring-fg');
  const root = el('div', { class: 'ring-wrap', style: { width: size + 'px', height: size + 'px' } }, svg);
  let lastPct = -1;
  return {
    el: root,
    set(pct) {
      const p = Math.max(0, Math.min(1, pct || 0));
      if (Math.abs(p - lastPct) < 0.0005) return;
      lastPct = p;
      fg.style.strokeDashoffset = String(c * (1 - p));
    },
  };
}

/* ---------------- time stepper (h/m/s) ---------------- */
export function timeStepper({ ms = 25 * MIN, onChange, maxMs = 24 * HOUR, minMs = 5 * SEC, compact = false } = {}) {
  let value = ms;
  const root = el('div', { class: `tstepper${compact ? ' compact' : ''}` });
  const mkField = (unit, label, stepMs) => {
    const input = el('input', { class: 'tstepper-input', inputmode: 'numeric', value: faNum(String(unitVal(unit))) });
    const apply = v => {
      let n = parseInt(String(v).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)), 10) || 0;
      n = Math.max(0, Math.min(unit === 'h' ? 99 : unit === 'm' ? 999 : 999, n));
      const h = unitVal('h'), m = unitVal('m'), s = unitVal('s');
      const parts = { h, m, s };
      parts[unit] = n;
      value = Math.min(maxMs, (parts.h * HOUR) + (parts.m * MIN) + (parts.s * SEC));
      sync();
      onChange?.(value);
    };
    input.addEventListener('change', () => apply(input.value));
    input.addEventListener('focus', () => input.select());
    const bump = d => { value = Math.max(minMs, Math.min(maxMs, value + d * stepMs)); sync(); onChange?.(value); };
    return el('div', { class: 'tstepper-field' },
      iconBtn('chevronUp', { title: '+', size: 14, onclick: () => bump(+1) }),
      input,
      iconBtn('chevronDown', { title: '−', size: 14, onclick: () => bump(-1) }),
      el('span', { class: 'tstepper-unit', text: label }),
    );
  };
  const unitVal = u => {
    const h = Math.floor(value / HOUR);
    const m = Math.floor((value % HOUR) / MIN);
    const s = Math.round((value % MIN) / SEC);
    return u === 'h' ? h : u === 'm' ? m : s;
  };
  const fields = {
    h: mkField('h', 'ساعت', HOUR),
    m: mkField('m', 'دقیقه', MIN),
    s: mkField('s', 'ثانیه', 30 * SEC),
  };
  function sync() {
    fields.h.querySelector('input').value = faNum(String(unitVal('h')));
    fields.m.querySelector('input').value = faNum(String(unitVal('m')));
    fields.s.querySelector('input').value = faNum(String(unitVal('s')));
  }
  root.append(fields.h, fields.m, fields.s);
  return {
    el: root,
    get value() { return value; },
    set(v) { value = Math.max(minMs, Math.min(maxMs, v || minMs)); sync(); },
  };
}

/* ---------------- switch toggle ---------------- */
export function switchToggle({ checked, onChange, label, hint, disabled } = {}) {
  const sw = el('button', { class: `switch${checked ? ' on' : ''}`, role: 'switch', 'aria-checked': String(!!checked), disabled, type: 'button' },
    el('span', { class: 'switch-knob' }));
  sw.addEventListener('click', () => {
    if (sw.disabled) return;
    const now = !sw.classList.contains('on');
    sw.classList.toggle('on', now);
    sw.setAttribute('aria-checked', String(now));
    onChange?.(now);
  });
  const row = el('div', { class: 'switch-row' });
  const texts = el('div', { class: 'switch-texts' }, el('div', { class: 'switch-label', text: label }));
  if (hint) texts.append(el('div', { class: 'switch-hint', text: hint }));
  row.append(texts, sw);
  return { el: row, set(v) { sw.classList.toggle('on', !!v); } };
}

/* ---------------- segmented control ---------------- */
export function segmented({ options, value, onChange }) {
  const root = el('div', { class: 'segmented', role: 'tablist' });
  const btns = options.map(o => {
    const b = el('button', { class: `seg-btn${o.value === value ? ' is-active' : ''}`, type: 'button' }, o.label);
    b.addEventListener('click', () => {
      btns.forEach(x => x.classList.remove('is-active'));
      b.classList.add('is-active');
      onChange?.(o.value);
    });
    root.append(b);
    return b;
  });
  return root;
}

/* ---------------- tag input ---------------- */
export function tagInput({ tags = [], onChange, placeholder = 'برچسب + Enter' } = {}) {
  const list = el('div', { class: 'tag-list' });
  const input = el('input', { class: 'input tag-input', placeholder });
  const root = el('div', { class: 'tagbox' }, list, input);
  let vals = [...tags];
  function render() {
    list.innerHTML = '';
    vals.forEach((tg, i) => {
      list.append(el('span', { class: 'tag' }, tg, iconBtn('x', {
        title: 'حذف برچسب', size: 12,
        onclick: () => { vals.splice(i, 1); render(); onChange?.([...vals]); },
      })));
    });
  }
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = input.value.trim();
      if (v && !vals.includes(v) && vals.length < 12) { vals.push(v); render(); onChange?.([...vals]); }
      input.value = '';
    }
  });
  render();
  return { el: root, get value() { return [...vals]; } };
}

/* ---------------- number slider ---------------- */
export function slider({ value = 80, min = 0, max = 100, step = 1, onChange, format = v => faNum(v) } = {}) {
  const input = el('input', { class: 'slider', type: 'range', min, max, step, value });
  const out = el('span', { class: 'slider-out', text: format(value) });
  input.addEventListener('input', () => { out.textContent = format(Number(input.value)); onChange?.(Number(input.value)); });
  return el('div', { class: 'slider-row' }, input, out);
}

/* ---------------- empty state ---------------- */
export function emptyState(ic, title, text, action) {
  return el('div', { class: 'empty-state' },
    el('div', { class: 'empty-icon' }, icon(ic, 34)),
    el('div', { class: 'empty-title', text: title }),
    text ? el('div', { class: 'empty-text', text: text }) : null,
    action || null,
  );
}

/* ---------------- kpi card ---------------- */
export function kpi({ label, value, sub, ic, tone = '' }) {
  return el('div', { class: `kpi-card ${tone}` },
    el('div', { class: 'kpi-top' }, ic ? icon(ic, 16) : null, el('span', { class: 'kpi-label', text: label })),
    el('div', { class: 'kpi-value', text: value }),
    sub ? el('div', { class: 'kpi-sub', text: sub }) : null,
  );
}

/* ---------------- countdown big display ---------------- */
export function countdownDisplay({ forceHours = true } = {}) {
  const node = el('div', { class: 'countdown', text: fmtCountdown(0, { forceHours }) });
  return {
    el: node,
    set(ms) {
      const txt = fmtCountdown(ms, { forceHours });
      if (node.textContent !== txt) node.textContent = txt;
    },
  };
}

/**
 * Size countdown digits so they stay INSIDE their container (the timer ring's
 * inner circle). Width model: ExtraBold tabular digits ≈ 0.64em, colon ≈ 0.30em
 * → hh:mm:ss ≈ 4.75em, mm:ss ≈ 2.95em. Applies an inline font-size (idempotent).
 */
export function fitCountdown(el, box, { pad = 0.82, max = 120 } = {}) {
  if (!el || !box) return;
  const w = box.clientWidth || 0;
  if (!w) return;
  const colons = (el.textContent.match(/:/g) || []).length;
  const factor = colons >= 2 ? 4.75 : 2.95;
  const size = Math.max(22, Math.min(max, (w * pad) / factor));
  const px = Math.round(size) + 'px';
  if (el.style.fontSize !== px) el.style.fontSize = px;
}
