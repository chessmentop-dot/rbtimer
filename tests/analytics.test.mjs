/* RBTimer — analytics tests: day/hour splitting, streaks, adherence, goals */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  rangeStats, dailyBuckets, hourlyHistogram, weekdayHistogram, splitIntervalByDay,
  heatmap, streaks, adherenceStats, pauseStats, editStats, categoryBreakdown,
  goalsStatus, trendBuckets, compareStats, filterByRange, sessionIntervals,
} from '../js/core/analytics.js';
import { MIN, HOUR, DAY, dayKey, startOfDay, setTimePrefs } from '../js/core/time.js';

const TODAY = new Date('2026-06-10T12:00:00').getTime(); // fixed local date for determinism

function mkSession(over = {}) {
  const s = {
    id: 's-' + Math.random().toString(36).slice(2, 7),
    mode: 'standalone', name: 'جلسه', categoryId: 'c1', tags: [], notes: '',
    createdAt: TODAY - DAY, startedAt: TODAY - HOUR, endedAt: TODAY,
    status: 'completed', endReason: null,
    plannedMs: 60 * MIN, addedMs: 0, reducedMs: 0, activeMs: 60 * MIN, pausedMs: 0,
    awaitingMs: 0, elapsedMs: 60 * MIN, editsCount: 0, pausesCount: 0,
    st: { targetMs: 60 * MIN, intervals: [{ s: TODAY - HOUR, e: TODAY }] },
    cy: null, ...over,
  };
  s.elapsedMs = (s.endedAt ?? s.startedAt) - s.startedAt;
  return s;
}

test('rangeStats computes totals, completion rate and longest session', () => {
  const a = mkSession();
  const b = mkSession({ status: 'stopped', activeMs: 20 * MIN, st: { targetMs: 60 * MIN, intervals: [{ s: TODAY - HOUR, e: TODAY - HOUR + 20 * MIN }] } });
  const stats = rangeStats([a, b], TODAY - DAY, TODAY + DAY);
  assert.equal(stats.sessions, 2);
  assert.equal(stats.activeMs, 80 * MIN);
  assert.equal(stats.completed, 1);
  assert.equal(stats.completionRate, 0.5);
  assert.equal(stats.longestActiveMs, 60 * MIN);
  assert.equal(stats.avgActiveMs, 40 * MIN);
});

test('sessions spanning midnight split active time by local day', () => {
  // 23:00 → 01:00 next day: 1h active across two days
  const start = startOfDay(TODAY) + 23 * HOUR;
  const s = mkSession({
    startedAt: start, endedAt: start + 2 * HOUR,
    st: { targetMs: 2 * HOUR, intervals: [{ s: start, e: start + 2 * HOUR }] },
  });
  const buckets = dailyBuckets([s], start - DAY, start + 2 * DAY);
  const k1 = dayKey(start);
  const k2 = dayKey(start + 2 * HOUR);
  assert.equal(buckets.get(k1).activeMs, 1 * HOUR);
  assert.equal(buckets.get(k2).activeMs, 1 * HOUR);
  assert.equal(buckets.get(k1).sessions, 1); // session counted once (start day)
  assert.equal(buckets.get(k2).sessions, 0);
});

test('splitIntervalByDay handles exact boundaries', () => {
  const day0 = startOfDay(TODAY);
  const segs = splitIntervalByDay({ s: day0, e: day0 + DAY + 1 });
  assert.equal(segs.length, 2);
  assert.equal(segs[0].ms, DAY);
  assert.equal(segs[1].ms, 1);
});

test('hourly histogram attributes activity to correct hours', () => {
  const start = startOfDay(TODAY) + 9.5 * HOUR;
  const s = mkSession({ startedAt: start, st: { targetMs: 2 * HOUR, intervals: [{ s: start, e: start + 2 * HOUR }] } });
  const hours = hourlyHistogram([s], start - DAY, start + DAY);
  assert.equal(hours[9], 0.5 * HOUR);
  assert.equal(hours[10], 1 * HOUR);
  assert.equal(hours[11], 0.5 * HOUR);
});

test('streaks: current and best', () => {
  const map = new Map();
  const today = startOfDay(TODAY);
  // active: today, yesterday, day-2 (consecutive) + day-4 (gap)
  for (const off of [0, 1, 2, 4]) {
    const ts = today - off * DAY;
    map.set(dayKey(ts), { key: dayKey(ts), activeMs: 30 * MIN, sessions: 1, elapsedMs: 30 * MIN, pausedMs: 0, completed: 1 });
  }
  const st = streaks(map, TODAY);
  assert.equal(st.current, 3);
  assert.equal(st.best, 3);
});

test('adherence compares planned vs actual for completed sessions', () => {
  const a = mkSession({ plannedMs: 60 * MIN, activeMs: 60 * MIN }); // 100%
  const b = mkSession({ plannedMs: 60 * MIN, st: { targetMs: 60 * MIN, intervals: [{ s: TODAY - HOUR, e: TODAY - HOUR + 45 * MIN }] }, status: 'completed' });
  void b;
  const stats = adherenceStats([a, b], TODAY - DAY, TODAY + DAY);
  assert.equal(stats.count, 2);
  assert.equal(stats.avgRatio, (1 + 0.75) / 2);
});

test('pauseStats & editStats', () => {
  const s = mkSession({ pausesCount: 2, pausedMs: 8 * MIN, editsCount: 1 });
  const ps = pauseStats([s], TODAY - DAY, TODAY + DAY);
  assert.equal(ps.count, 2);
  assert.equal(ps.avgMs, 4 * MIN);
  const events = [
    { type: 'time_added', t: TODAY - MIN, deltaMs: 5 * MIN, sessionId: s.id },
    { type: 'time_reduced', t: TODAY, deltaMs: 3 * MIN, sessionId: s.id },
    { type: 'session_started', t: TODAY, sessionId: s.id },
  ];
  const es = editStats(events, TODAY - DAY, TODAY + DAY);
  assert.equal(es.adds, 1);
  assert.equal(es.reduces, 1);
  assert.equal(es.netMs, 2 * MIN);
});

test('categoryBreakdown shares totals', () => {
  const cats = [{ id: 'c1', name: 'مطالعه', color: '#111' }, { id: 'c2', name: 'کار', color: '#222' }];
  const a = mkSession({ categoryId: 'c1', activeMs: 60 * MIN });
  const b = mkSession({ categoryId: 'c2', st: { targetMs: 60 * MIN, intervals: [{ s: TODAY - HOUR, e: TODAY - HOUR + 20 * MIN }] }, activeMs: 20 * MIN });
  const r = categoryBreakdown([a, b], TODAY - DAY, TODAY + DAY, cats);
  assert.equal(r.total, 80 * MIN);
  assert.equal(r.items[0].name, 'مطالعه');
  assert.equal(r.items[0].pct, 0.75);
});

test('goalsStatus computes daily/weekly progress', () => {
  const today = startOfDay(TODAY);
  const s = mkSession({ startedAt: today + 9 * HOUR, st: { targetMs: 60 * MIN, intervals: [{ s: today + 9 * HOUR, e: today + 10 * HOUR }] } });
  const g = goalsStatus([s], { dailyMin: 120, weeklyMin: 600, perCategory: {} }, TODAY, []);
  assert.equal(g.todayActive, 60 * MIN);
  assert.equal(g.dailyPct, 0.5);
});

test('trendBuckets aggregates daily map into weeks', () => {
  const map = new Map();
  const today = startOfDay(TODAY);
  for (let i = 0; i < 10; i++) {
    const ts = today - i * DAY;
    map.set(dayKey(ts), { key: dayKey(ts), activeMs: 30 * MIN, sessions: 1, elapsedMs: 30 * MIN, pausedMs: 0, completed: 0 });
  }
  const weeks = trendBuckets(map, 'week', 2, TODAY);
  assert.equal(weeks.length, 2);
  const total = weeks.reduce((a, w) => a + w.activeMs, 0);
  assert.equal(total, 10 * 30 * MIN);
});

test('heatmap returns weeks × 7 grid containing today', () => {
  const grid = heatmap([mkSession()], TODAY, 5);
  assert.equal(grid.length, 5);
  assert.equal(grid[0].length, 7);
  const flat = grid.flat();
  const todayCell = flat.find(c => c.key === dayKey(startOfDay(TODAY)));
  assert.ok(todayCell, 'today cell exists');
  assert.equal(todayCell.activeMs, 60 * MIN);
  assert.ok(!todayCell.future);
  // every past cell marked, every future cell marked
  assert.ok(flat.every(c => c.future === (c.ts > startOfDay(TODAY))));
});

test('compareStats produces delta rows', () => {
  const rows = compareStats([mkSession()], { from: TODAY - DAY, to: TODAY }, { from: TODAY - 2 * DAY, to: TODAY - DAY });
  assert.ok(rows.length >= 5);
  const active = rows[0];
  assert.equal(active.a, 60 * MIN);
  assert.equal(active.b, 0);
  assert.equal(active.delta, null); // division by zero → null
});

test('filterByRange keeps sessions overlapping the window', () => {
  const s = mkSession({ startedAt: TODAY - 2 * HOUR, endedAt: TODAY + 2 * HOUR });
  assert.equal(filterByRange([s], TODAY - HOUR, TODAY + HOUR).length, 1);
});

