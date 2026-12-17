/* RBTimer — time helper tests: countdown formatting, week start, day keys */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  fmtCountdown, fmtDurHuman, faNum, dayKey, startOfWeek, addDays,
  setTimePrefs, pad2, fmtDurCompact,
} from '../js/core/time.js';

test('countdown ceils seconds so it hits 00:00 exactly at the deadline', () => {
  setTimePrefs({ digits: 'latn' });
  assert.equal(fmtCountdown(0), '00:00');
  assert.equal(fmtCountdown(1), '00:01');      // 1ms → ceil to 1s
  assert.equal(fmtCountdown(59_500), '01:00'); // 59.5s → ceil 60s
  assert.equal(fmtCountdown(3600_000), '01:00:00');
  assert.equal(fmtCountdown(7325_000), '02:02:05');
  assert.equal(fmtCountdown(-5), '00:00');
});

test('persian digits conversion', () => {
  setTimePrefs({ digits: 'fa' });
  assert.equal(faNum('14:35'), '۱۴:۳۵');
  assert.equal(fmtCountdown(90_000), '۰۱:۳۰');
  setTimePrefs({ digits: 'latn' });
  assert.equal(faNum('123'), '123');
});

test('human duration formatting', () => {
  setTimePrefs({ digits: 'fa' });
  assert.equal(fmtDurHuman(2 * 3600_000 + 5 * 60_000), '۲ ساعت و ۵ دقیقه');
  assert.equal(fmtDurHuman(45 * 60_000), '۴۵ دقیقه');
  assert.equal(fmtDurHuman(30_000), '۳۰ ثانیه');
  assert.equal(fmtDurCompact(90 * 60_000), '۱س ۳۰د');
});

test('dayKey uses local date', () => {
  const ts = new Date(2026, 11, 17, 23, 30).getTime(); // Dec 17 2026 local 23:30
  assert.equal(dayKey(ts), '2026-12-17');
  const next = addDays(ts, 1);
  assert.equal(dayKey(next), '2026-12-18');
});

test('week starts on Saturday (Iran) by default', () => {
  setTimePrefs({ weekStart: 6 });
  // 2026-06-10 is a Wednesday; its week starts Saturday 2026-06-06
  const wed = new Date(2026, 5, 10).getTime();
  const wk = startOfWeek(wed);
  assert.equal(new Date(wk).getDay(), 6);
  assert.equal(dayKey(wk), '2026-06-06');
});

test('pad2', () => {
  assert.equal(pad2(5), '05');
  assert.equal(pad2(42), '42');
});
