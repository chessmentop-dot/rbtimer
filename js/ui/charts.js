/* RBTimer — lightweight theme-aware charts (SVG + HTML, zero dependencies) */
import { el } from './components.js';
import { faNum, fmtDurCompact, WEEKDAY_SHORT, weekdayShort, fmtDateShort, fmtMonthShort, dayKey } from '../core/time.js';

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

/* ---------- grouped/stacked bar chart ---------- */
export function barChart({ items, height = 220, series = ['a', 'b'], names = { a: 'فعال', b: 'توقف' }, labelEvery = 1 }) {
  const max = Math.max(1, ...items.flatMap(it => series.map(s => it[s] || 0)));
  const root = el('div', { class: 'chart chart-bars' });
  const plot = el('div', { class: 'bars-plot', style: { height: height + 'px' } });
  const colors = { a: cssVar('--accent'), b: cssVar('--warn') };
  items.forEach((it, i) => {
    const col = el('div', { class: 'bar-col', title: `${it.tip || it.label}: ` + series.map(s => `${names[s]} ${fmtDurCompact(it[s] || 0)}`).join(' · ') });
    const stack = el('div', { class: 'bar-stack' });
    series.forEach(s => {
      const v = it[s] || 0;
      const bar = el('div', { class: `bar bar-${s}`, style: { height: (v / max) * 100 + '%' } });
      stack.append(bar);
    });
    col.append(stack);
    col.append(el('span', { class: 'bar-label', text: i % labelEvery === 0 ? it.label : '' }));
    plot.append(col);
  });
  root.append(plot);
  const legend = el('div', { class: 'chart-legend' });
  series.forEach(s => legend.append(el('span', { class: 'legend-item' }, el('i', { class: 'dot', style: { background: colors[s] } }), names[s])));
  root.append(legend);
  return root;
}

/* ---------- line / area chart ---------- */
export function lineChart({ items, height = 200, fmt = fmtDurCompact }) {
  const root = el('div', { class: 'chart chart-line' });
  const svgNS = 'http://www.w3.org/2000/svg';
  const W = 600, H = height, padT = 12, padB = 26, padX = 8;
  const max = Math.max(1, ...items.map(i => i.value || 0));
  const n = Math.max(1, items.length - 1);
  const x = i => padX + (i / n) * (W - 2 * padX);
  const y = v => padT + (1 - (v || 0) / max) * (H - padT - padB);
  let line = '', area = `M ${x(0)} ${H - padB} `;
  items.forEach((it, i) => {
    line += `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(it.value).toFixed(1)} `;
    area += `L ${x(i).toFixed(1)} ${y(it.value).toFixed(1)} `;
  });
  area += `L ${x(items.length - 1)} ${H - padB} Z`;
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'line-svg');
  svg.setAttribute('preserveAspectRatio', 'none');
  const gid = 'lg' + Math.random().toString(36).slice(2, 7);
  svg.innerHTML = `
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="${area}" fill="url(#${gid})"/>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  // dots + labels
  const dots = el('div', { class: 'line-dots' });
  items.forEach((it, i) => {
    const px = (x(i) / W) * 100, py = (y(it.value) / H) * 100;
    dots.append(el('span', {
      class: 'line-dot',
      style: { left: px + '%', top: py + '%' },
      title: `${it.tip || it.label}: ${fmt(it.value || 0)}`,
    }));
  });
  const labels = el('div', { class: 'line-labels' },
    items.map((it, i) => el('span', { text: i % Math.max(1, Math.ceil(items.length / 8)) === 0 || i === items.length - 1 ? it.label : '' })));
  root.append(svg, dots, labels);
  return root;
}

/* ---------- donut chart ---------- */
export function donut({ items, size = 190, stroke = 26, centerValue = '', centerLabel = '' }) {
  const root = el('div', { class: 'chart chart-donut' });
  const svgNS = 'http://www.w3.org/2000/svg';
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const total = Math.max(1, items.reduce((a, b) => a + (b.value || 0), 0));
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', 'donut-svg');
  let off = 0;
  const segs = items.filter(i => i.value > 0).map(it => {
    const len = (it.value / total) * c;
    const seg = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${stroke}"
      stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})" stroke-linecap="butt"/>`;
    off += len;
    return seg;
  }).join('');
  svg.innerHTML = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--ring-bg)" stroke-width="${stroke}"/>${segs}
    <text x="50%" y="47%" class="donut-val">${centerValue}</text>
    <text x="50%" y="60%" class="donut-lbl">${centerLabel}</text>`;
  const legend = el('div', { class: 'donut-legend' });
  items.forEach(it => {
    legend.append(el('div', { class: 'legend-row', title: `${it.label}: ${fmtDurCompact(it.value)}` },
      el('i', { class: 'dot', style: { background: it.color } }),
      el('span', { class: 'legend-name', text: it.label }),
      el('span', { class: 'legend-val', text: faNum(Math.round((it.value / total) * 100)) + '%' },
      )));
  });
  root.append(svg, legend);
  return root;
}

/* ---------- vertical histogram (hours / weekdays) ---------- */
export function vHist({ values, height = 170, labels, color = 'var(--accent)', tipFmt = fmtDurCompact, markIndex = -1 }) {
  const max = Math.max(1, ...values);
  const root = el('div', { class: 'chart chart-vhist' });
  const plot = el('div', { class: 'bars-plot', style: { height: height + 'px' } });
  values.forEach((v, i) => {
    const col = el('div', { class: 'bar-col' + (i === markIndex ? ' is-peak' : ''), title: `${labels[i]}: ${tipFmt(v)}` });
    col.append(el('div', { class: 'bar bar-single', style: { height: (v / max) * 100 + '%', background: i === markIndex ? 'var(--accent2)' : color } }));
    col.append(el('span', { class: 'bar-label tiny', text: labels[i] }));
    plot.append(col);
  });
  root.append(plot);
  return root;
}

/* ---------- horizontal bars list ---------- */
export function hBars({ items, fmt = fmtDurCompact }) {
  const max = Math.max(1, ...items.map(i => i.value || 0));
  const root = el('div', { class: 'hbars' });
  items.forEach(it => {
    root.append(el('div', { class: 'hbar-row' },
      el('span', { class: 'hbar-name' }, it.color ? el('i', { class: 'dot', style: { background: it.color } }) : null, it.label),
      el('div', { class: 'hbar-track' }, el('div', { class: 'hbar-fill', style: { width: ((it.value || 0) / max) * 100 + '%', background: it.color || cssVar('--accent') } })),
      el('span', { class: 'hbar-val', text: fmt(it.value || 0) }),
    ));
  });
  return root;
}

/* ---------- activity heatmap (GitHub style) ---------- */
export function heatmapChart(grid) {
  const WEEKDAY_LETTERS = { 0: 'ی', 1: 'د', 2: 'س', 3: 'چ', 4: 'پ', 5: 'ج', 6: 'ش' };
  const max = Math.max(1, ...grid.flat().map(c => c.activeMs || 0));
  const q = v => {
    if (!v) return 0;
    const r = v / max;
    return r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
  };
  const root = el('div', { class: 'heatmap' });
  const labels = el('div', { class: 'hm-labels' });
  const cells = el('div', { class: 'hm-cells' });
  grid.forEach((week, wi) => {
    week.forEach((cell, di) => {
      if (wi === 0) labels.append(el('span', { class: 'hm-lbl' + (cell.future ? ' dim' : ''), text: WEEKDAY_LETTERS[new Date(cell.ts).getDay()] }));
      const lvl = cell.future ? -1 : q(cell.activeMs);
      cells.append(el('span', {
        class: `hm-cell${cell.future ? ' future' : ''}${lvl >= 0 ? ' lvl' + lvl : ' future'}`,
        title: `${fmtDateShort(cell.ts)} · ${cell.future ? '—' : fmtDurCompact(cell.activeMs)}`,
      }));
    });
  });
  root.append(labels, cells);
  const foot = el('div', { class: 'hm-foot' }, el('span', { text: 'کمتر' }));
  for (let i = 0; i <= 4; i++) foot.append(el('span', { class: `hm-cell lvl${i} static` }));
  foot.append(el('span', { text: 'بیشتر' }));
  root.append(foot);
  return root;
}

/* ---------- goals ring row ---------- */
export function goalRing({ label, value, goal, color = 'var(--accent)', fmt = fmtDurCompact }) {
  const pct = goal > 0 ? Math.min(1, value / goal) : 0;
  const size = 92, stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.innerHTML = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--ring-bg)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="54%" class="goal-pct">${faNum(Math.round(pct * 100))}٪</text>`;
  const svgBox = el('div', { class: 'goal-ring-svg', style: { width: size + 'px', height: size + 'px' } });
  svgBox.append(svg);
  return el('div', { class: 'goal-ring' },
    svgBox,
    el('div', { class: 'goal-ring-meta' },
      el('div', { class: 'goal-ring-label', text: label }),
      el('div', { class: 'goal-ring-val', text: `${fmt(value)} از ${fmt(goal)}` }),
    ),
  );
}
