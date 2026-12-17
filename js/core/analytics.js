/* RBTimer — analytics engine: pure functions over sessions + events. No DOM. */
import { MIN, HOUR, DAY, dayKey, startOfDay, addDays, startOfWeek, startOfMonth, startOfYear, dayOfWeek, getWeekStart } from './time.js';
import { sum, clamp } from './util.js';

export const STREAK_MIN_MS = 5 * MIN; // a day "counts" when it has ≥5 minutes of real activity

/** all recorded active-run intervals of a session */
export function sessionIntervals(s) {
  if (!s) return [];
  if (s.mode === 'standalone') return (s.st && s.st.intervals) || [];
  if (s.cy) {
    const out = [];
    for (const r of s.cy.runLog || []) for (const iv of (r.intervals || [])) out.push(iv);
    return out;
  }
  return [];
}

export function filterByRange(sessions, from, to) {
  return (sessions || []).filter(s => s.startedAt != null && s.startedAt < to && (s.endedAt ?? s.startedAt) >= from);
}

export function overlapMs(iv, from, to) {
  const s = Math.max(iv.s, from), e = Math.min(iv.e, to);
  return e > s ? e - s : 0;
}

export function activeMsInRange(s, from, to) {
  let t = 0;
  for (const iv of sessionIntervals(s)) t += overlapMs(iv, from, to);
  return t;
}

/* ---------------- headline stats ---------------- */
export function rangeStats(sessions, from, to) {
  const list = filterByRange(sessions, from, to);
  let activeMs = 0, elapsedMs = 0, pausedMs = 0, plannedMs = 0, plannedActual = 0;
  let completed = 0, stopped = 0, aborted = 0, cyclesCompleted = 0;
  let longest = null, pausesCount = 0, editsCount = 0;
  for (const s of list) {
    const a = activeMsInRange(s, from, to);
    activeMs += a;
    const end = Math.min(s.endedAt ?? s.startedAt, to);
    const st = Math.max(s.startedAt, from);
    elapsedMs += Math.max(0, end - st);
    pausedMs += Math.max(0, (end - st) - a);
    if (s.status === 'completed') completed++;
    else if (s.status === 'stopped') stopped++;
    else if (s.status === 'aborted') aborted++;
    if (s.status === 'completed' && s.mode === 'cycle') cyclesCompleted++;
    if (s.plannedMs) { plannedMs += s.plannedMs; if (s.status === 'completed') plannedActual += a; }
    pausesCount += s.pausesCount || 0;
    editsCount += s.editsCount || 0;
    if (!longest || a > (longest._a || 0)) { longest = s; longest._a = a; }
  }
  const finished = completed + stopped + aborted;
  const withActive = list.filter(s => activeMsInRange(s, from, to) > 0);
  const totalPlannedDelta = completed > 0 ? plannedActual - plannedMs : null;
  return {
    sessions: list.length,
    activeSessions: withActive.length,
    activeMs, elapsedMs, pausedMs,
    completed, stopped, aborted,
    completionRate: finished > 0 ? completed / finished : 0,
    cyclesCompleted,
    avgActiveMs: withActive.length ? activeMs / withActive.length : 0,
    longestActiveMs: longest ? Math.max(0, longest._a) : 0,
    longestSession: longest,
    pausesCount, editsCount,
    plannedMs,
    plannedDeltaMs: totalPlannedDelta,
    adherence: completed > 0 && plannedMs > 0 ? clamp(plannedActual / plannedMs, 0, 10) : null,
  };
}

/* ---------------- interval splitting ---------------- */
export function splitIntervalByDay(iv) {
  const out = [];
  let s = iv.s;
  const e = iv.e;
  while (s < e) {
    const dayEnd = startOfDay(s) + DAY;
    const seg = Math.min(e, dayEnd);
    if (seg > s) out.push({ key: dayKey(s), ms: seg - s });
    s = seg;
  }
  return out;
}

export function splitIntervalByHour(iv) {
  const out = [];
  let s = iv.s;
  const e = iv.e;
  while (s < e) {
    const h = new Date(s).getHours();
    const hourEnd = startOfDay(s) + (h + 1) * HOUR;
    const seg = Math.min(e, hourEnd);
    if (seg > s) out.push({ hour: h, ms: seg - s });
    s = seg;
  }
  return out;
}

/** dayKey → {activeMs, elapsedMs, pausedMs, sessions, completed} */
export function dailyBuckets(sessions, from, to) {
  const map = new Map();
  const ensure = k => {
    if (!map.has(k)) map.set(k, { key: k, activeMs: 0, elapsedMs: 0, pausedMs: 0, sessions: 0, completed: 0 });
    return map.get(k);
  };
  for (const s of filterByRange(sessions, from, to)) {
    const ivs = sessionIntervals(s);
    for (const iv of ivs) for (const seg of splitIntervalByDay(iv)) ensure(seg.key).activeMs += seg.ms;
    // a session is counted once, on the day it started (no double counting across midnight);
    // its *active* time however is split exactly by day via run intervals.
    const startKey = dayKey(Math.max(s.startedAt, from - DAY));
    const b = ensure(startKey);
    b.sessions += 1;
    const end = Math.min(s.endedAt ?? s.startedAt, to);
    const begin = Math.max(s.startedAt, from);
    b.elapsedMs += Math.max(0, end - begin);
    if (s.status === 'completed') b.completed += 1;
  }
  for (const b of map.values()) b.pausedMs = Math.max(0, b.elapsedMs - b.activeMs);
  return map;
}

export function hourlyHistogram(sessions, from, to) {
  const out = new Array(24).fill(0);
  for (const s of filterByRange(sessions, from, to)) {
    for (const iv of sessionIntervals(s)) {
      for (const seg of splitIntervalByHour(iv)) out[seg.hour] += seg.ms;
    }
  }
  return out;
}

export function weekdayHistogram(sessions, from, to) {
  const out = new Array(7).fill(0); // index = getDay(): 0=Sun..6=Sat
  for (const s of filterByRange(sessions, from, to)) {
    for (const iv of sessionIntervals(s)) {
      for (const seg of splitIntervalByDay(iv)) {
        const dow = dayOfWeek(new Date(seg.key + 'T00:00:00').getTime());
        out[dow] += seg.ms;
      }
    }
  }
  return out;
}

export function categoryBreakdown(sessions, from, to, categories) {
  const map = new Map();
  for (const s of filterByRange(sessions, from, to)) {
    const ms = activeMsInRange(s, from, to);
    if (ms <= 0) continue;
    const key = s.categoryId || '_none';
    map.set(key, (map.get(key) || 0) + ms);
  }
  const total = sum([...map.values()]);
  const items = [...map.entries()].map(([id, ms]) => {
    const c = (categories || []).find(x => x.id === id);
    return { id, name: c ? c.name : 'بدون دسته', color: c ? c.color : '#64748b', ms, pct: total > 0 ? ms / total : 0 };
  }).sort((a, b) => b.ms - a.ms);
  return { items, total };
}

/* ---------------- heatmap & streaks ---------------- */
export function heatmap(sessions, todayTs, weeks = 26) {
  const todayStart = startOfDay(todayTs);
  const firstWeekStart = startOfWeek(todayStart) - (weeks - 1) * 7 * DAY;
  const buckets = dailyBuckets(sessions, firstWeekStart, todayStart + DAY);
  const grid = [];
  for (let w = 0; w < weeks; w++) {
    const col = [];
    for (let d = 0; d < 7; d++) {
      const ts = firstWeekStart + (w * 7 + d) * DAY;
      const k = dayKey(ts);
      const b = buckets.get(k);
      col.push({ ts, key: k, activeMs: b ? b.activeMs : 0, future: ts > todayStart });
    }
    grid.push(col);
  }
  return grid;
}

export function streaks(dailyMap, todayTs, minMs = STREAK_MIN_MS) {
  const has = ts => {
    const b = dailyMap.get(dayKey(ts));
    return b && b.activeMs >= minMs;
  };
  // current streak: walk back from today (today counts only if active, otherwise start at yesterday)
  let cur = 0;
  let day = startOfDay(todayTs);
  if (!has(day)) day -= DAY;
  while (has(day)) { cur++; day -= DAY; }
  // best streak over the whole map
  const keys = [...dailyMap.keys()].filter(k => dailyMap.get(k).activeMs >= minMs).sort();
  let best = 0, run = 0, prev = null;
  for (const k of keys) {
    if (prev && daysDiff(prev, k) === 1) run++;
    else run = 1;
    best = Math.max(best, run);
    prev = k;
  }
  return { current: cur, best: Math.max(best, cur) };
}
function daysDiff(a, b) {
  return Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / DAY);
}

/* ---------------- behavior stats ---------------- */
export function adherenceStats(sessions, from, to) {
  const list = filterByRange(sessions, from, to).filter(s => s.status === 'completed' && s.plannedMs > 0);
  const rows = list.map(s => ({
    id: s.id, name: s.name, plannedMs: s.plannedMs,
    actualMs: activeMsInRange(s, from, to),
    deltaMs: activeMsInRange(s, from, to) - s.plannedMs,
  }));
  for (const r of rows) r.ratio = r.plannedMs > 0 ? r.actualMs / r.plannedMs : 1;
  return {
    rows,
    count: rows.length,
    avgRatio: rows.length ? rows.reduce((a, r) => a + r.ratio, 0) / rows.length : null,
    avgDeltaMs: rows.length ? rows.reduce((a, r) => a + r.deltaMs, 0) / rows.length : null,
  };
}

export function pauseStats(sessions, from, to) {
  const list = filterByRange(sessions, from, to);
  const per = list.map(s => ({ id: s.id, name: s.name, count: s.pausesCount || 0, pausedMs: s.pausedMs || 0 }));
  const withPauses = per.filter(p => p.count > 0);
  const totalMs = sum(per.map(p => p.pausedMs));
  const totalCount = sum(per.map(p => p.count));
  return {
    per,
    sessionsWithPauses: withPauses.length,
    count: totalCount,
    totalMs,
    avgMs: totalCount ? totalMs / totalCount : 0,
    maxMs: per.length ? Math.max(...per.map(p => p.pausedMs)) : 0,
    avgPerSession: list.length ? totalCount / list.length : 0,
  };
}

export function editStats(events, from, to) {
  const evs = (events || []).filter(e => (e.type === 'time_added' || e.type === 'time_reduced' || e.type === 'time_set') && e.t >= from && e.t < to);
  let adds = 0, reduces = 0, addedMs = 0, reducedMs = 0;
  for (const e of evs) {
    if (e.type === 'time_added') { adds++; addedMs += e.deltaMs || 0; }
    else if (e.type === 'time_reduced') { reduces++; reducedMs += e.deltaMs || 0; }
  }
  return { count: evs.length, adds, reduces, addedMs, reducedMs, netMs: addedMs - reducedMs };
}

/* ---------------- trends & comparison ---------------- */
export function trendBuckets(dailyMap, unit, count, todayTs) {
  const buckets = [];
  if (unit === 'week') {
    const thisWeek = startOfWeek(startOfDay(todayTs));
    for (let i = count - 1; i >= 0; i--) {
      const s = thisWeek - i * 7 * DAY;
      buckets.push({ from: s, to: s + 7 * DAY, activeMs: 0, sessions: 0 });
    }
  } else {
    const thisMonth = startOfMonth(startOfDay(todayTs));
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(thisMonth);
      d.setMonth(d.getMonth() - i);
      const s = d.getTime();
      const e2 = new Date(s); e2.setMonth(e2.getMonth() + 1);
      buckets.push({ from: s, to: e2.getTime(), activeMs: 0, sessions: 0 });
    }
  }
  for (const b of dailyMap.values()) {
    const ts = new Date(b.key + 'T00:00:00').getTime();
    const bk = buckets.find(x => ts >= x.from && ts < x.to);
    if (bk) { bk.activeMs += b.activeMs; bk.sessions += b.sessions; }
  }
  return buckets;
}

export function compareStats(sessions, rangeA, rangeB) {
  const A = rangeStats(sessions, rangeA.from, rangeA.to);
  const B = rangeStats(sessions, rangeB.from, rangeB.to);
  const metric = (key, label, fmtPct = false) => {
    const a = A[key], b = B[key];
    const delta = (a != null && b != null && b !== 0) ? (a - b) / b : null;
    return { key, label, a, b, delta, fmtPct };
  };
  return [
    metric('activeMs', 'زمان فعال'),
    metric('sessions', 'تعداد جلسات'),
    metric('completionRate', 'نرخ تکمیل', true),
    metric('avgActiveMs', 'میانگین جلسه'),
    metric('pausedMs', 'زمان توقف'),
    metric('cyclesCompleted', 'چرخه‌های کامل'),
  ];
}

/* ---------------- goals ---------------- */
export function goalsStatus(sessions, goals, todayTs, categories) {
  const dayStart = startOfDay(todayTs);
  const weekStart = startOfWeek(todayTs);
  const sumActive = (from, to) => {
    let t = 0;
    for (const s of sessions) t += activeMsInRange(s, from, to);
    return t;
  };
  const todayActive = sumActive(dayStart, dayStart + DAY);
  const weekActive = sumActive(weekStart, weekStart + 7 * DAY);
  const dailyGoal = Math.max(0, (goals?.dailyMin ?? 0)) * MIN;
  const weeklyGoal = Math.max(0, (goals?.weeklyMin ?? 0)) * MIN;
  const per = [];
  for (const c of categories || []) {
    const goal = (goals?.perCategory?.[c.id] ?? 0) * MIN;
    if (!goal) continue;
    let ms = 0;
    for (const s of sessions) {
      if (s.categoryId !== c.id) continue;
      ms += activeMsInRange(s, weekStart, weekStart + 7 * DAY);
    }
    per.push({ id: c.id, name: c.name, color: c.color, ms, goal, pct: clamp(ms / goal, 0, 1) });
  }
  return {
    todayActive, dailyGoal, dailyPct: dailyGoal > 0 ? clamp(todayActive / dailyGoal, 0, 1) : null,
    weekActive, weeklyGoal, weeklyPct: weeklyGoal > 0 ? clamp(weekActive / weeklyGoal, 0, 1) : null,
    perCategory: per,
  };
}

/* ---------------- structured insights (UI formats the Persian text) ---------------- */
export function insights(sessions, events, categories, from, to, todayTs) {
  const out = [];
  const stats = rangeStats(sessions, from, to);
  if (stats.activeSessions === 0) return out;

  // peak hour
  const hours = hourlyHistogram(sessions, from, to);
  let peakH = -1;
  for (let i = 0; i < 24; i++) if (hours[i] > 0 && (peakH < 0 || hours[i] > hours[peakH])) peakH = i;
  if (peakH >= 0) out.push({ type: 'peak_hour', hour: peakH, ms: hours[peakH] });

  // best weekday
  const dows = weekdayHistogram(sessions, from, to);
  let peakD = -1;
  for (let i = 0; i < 7; i++) if (dows[i] > 0 && (peakD < 0 || dows[i] > dows[peakD])) peakD = i;
  if (peakD >= 0) out.push({ type: 'peak_weekday', dow: peakD, ms: dows[peakD] });

  // top category
  const cats = categoryBreakdown(sessions, from, to, categories);
  if (cats.items.length) out.push({ type: 'top_category', ...cats.items[0] });

  // pause behavior
  const ps = pauseStats(sessions, from, to);
  if (ps.count > 0) out.push({ type: 'pause', ...ps });

  // edit behavior
  const es = editStats(events, from, to);
  if (es.count > 0) out.push({ type: 'edits', ...es });

  // adherence
  const ad = adherenceStats(sessions, from, to);
  if (ad.count > 0 && ad.avgRatio != null) out.push({ type: 'adherence', avgRatio: ad.avgRatio, avgDeltaMs: ad.avgDeltaMs, count: ad.count });

  // completion
  out.push({ type: 'completion', rate: stats.completionRate, completed: stats.completed, total: stats.sessions });

  // streak
  const allDays = dailyBuckets(sessions, from - 90 * DAY, to);
  const st = streaks(allDays, todayTs);
  out.push({ type: 'streak', ...st });

  return out;
}

/* ---------------- sample data (for first-run demo) ---------------- */
export function generateSampleSessions({ now = Date.now(), categories, days = 35 } = {}) {
  const sessions = [];
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  for (let d = days; d >= 1; d--) {
    const base = startOfDay(now) - d * DAY;
    const dow = dayOfWeek(base);
    if (dow === 5 && rnd() < 0.5) continue; // some Fridays off
    const nSessions = 1 + Math.floor(rnd() * 3);
    let cur = base + (8 + Math.floor(rnd() * 3)) * HOUR;
    for (let i = 0; i < nSessions; i++) {
      const cat = pick(categories || []);
      const mode = rnd() < 0.25 ? 'cycle' : 'standalone';
      const startedAt = cur;
      let activeMs, plannedMs, pausesCount, pausedMs, editsCount, addedMs = 0, reducedMs = 0;
      let intervals = [];
      let status = 'completed';
      let cy = null;
      let st = null;
      if (mode === 'standalone') {
        plannedMs = pick([25, 45, 60, 90]) * MIN;
        const cut = rnd();
        if (cut < 0.72) activeMs = plannedMs * (0.92 + rnd() * 0.15); // mostly on-plan
        else if (cut < 0.9) { activeMs = plannedMs * (0.5 + rnd() * 0.3); status = 'stopped'; }
        else { activeMs = plannedMs * (0.1 + rnd() * 0.2); status = 'aborted'; }
        pausesCount = Math.floor(rnd() * 3);
        pausedMs = pausesCount ? (1 + rnd() * 6) * MIN * pausesCount : 0;
        if (rnd() < 0.3) { addedMs = pick([5, 10, 15]) * MIN; }
        if (rnd() < 0.15) { reducedMs = pick([5, 10]) * MIN; }
        editsCount = (addedMs ? 1 : 0) + (reducedMs ? 1 : 0);
        // build intervals with pauses — bounded loop (never relies on float remainder)
        let t = startedAt;
        const nSeg = (pausesCount | 0) + 1;
        const segMs = activeMs / nSeg;
        for (let i = 0; i < nSeg; i++) {
          intervals.push({ s: t, e: t + segMs });
          t += segMs;
          if (i < nSeg - 1) t += (1 + rnd() * 5) * MIN;
        }
        st = { targetMs: plannedMs, intervals };
      } else {
        const steps = [
          { id: 's1', name: 'کار با کامپیوتر', kind: 'work', durationMs: 30 * MIN, transition: 'auto' },
          { id: 's2', name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
        ];
        const repeats = 2;
        plannedMs = 70 * MIN;
        const cut = rnd();
        const runLog = [];
        activeMs = 0; pausedMs = 0; pausesCount = 0; editsCount = 0;
        let t = startedAt;
        let done = true;
        for (let r = 0; r < repeats; r++) {
          for (let si = 0; si < steps.length; si++) {
            const step = steps[si];
            const isBreak = step.kind === 'break';
            let act = step.durationMs;
            if (cut < 0.75) act = step.durationMs * (0.9 + rnd() * 0.2);
            else if (cut < 0.92 && !isBreak) { act = step.durationMs * (0.4 + rnd() * 0.4); done = false; }
            if (!isBreak) {
              intervals.push({ s: t, e: t + act });
              runLog.push({ idx: si, rep: r, stepId: step.id, stepName: step.name, kind: step.kind, startedAt: t, endedAt: t + act, targetMs: step.durationMs, addedMs: 0, reducedMs: 0, activeMs: act, pausedMs: 0, intervals: [{ s: t, e: t + act }], awaitMs: 0, transition: 'auto', status: done || act >= step.durationMs * 0.95 ? 'completed' : 'aborted' });
              activeMs += act;
              t += act;
            } else {
              t += act; // break not counted as active
            }
            if (!done) break;
          }
          if (!done) break;
        }
        pausedMs = 0; pausesCount = 0;
        status = done ? 'completed' : 'stopped';
        cy = { steps, repeats, transitionDefault: 'auto', runLog, completedRepeats: done ? repeats : 0 };
      }
      const endedAt = (intervals.length ? intervals[intervals.length - 1].e : startedAt) + (pausedMs || 0) + (status === 'completed' ? 0 : 0);
      sessions.push({
        id: 'sample-' + d + '-' + i, mode, name: cat ? cat.name : 'جلسه', categoryId: cat ? cat.id : null,
        tags: [], notes: '',
        createdAt: startedAt - 30e3, startedAt, endedAt,
        status, endReason: status === 'completed' ? null : 'user',
        plannedMs, addedMs, reducedMs, activeMs, pausedMs, awaitingMs: 0,
        elapsedMs: endedAt - startedAt, editsCount, pausesCount,
        lock: { locked: false, at: null }, warned: {},
        st, cy,
      });
      cur = endedAt + (20 + rnd() * 60) * MIN;
      if (cur > now) break;
    }
  }
  return sessions;
}
