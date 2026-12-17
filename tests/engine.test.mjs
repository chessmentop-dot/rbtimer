/* RBTimer — engine tests: timestamp-accurate timing, transitions, recovery, locking */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MemoryAdapter, createStorage } from '../js/core/store.js';
import { createLogger } from '../js/core/logger.js';
import { createTimerEngine } from '../js/core/engine.js';
import { EventBus } from '../js/core/util.js';
import { SEC, MIN, HOUR } from '../js/core/time.js';

const BASE_T = 1_750_000_000_000; // fixed epoch for deterministic tests

function makeEnv() {
  let t = BASE_T;
  const bus = new EventBus();
  const storage = createStorage(new MemoryAdapter());
  const logger = createLogger(storage, () => t);
  const engine = createTimerEngine({
    storage, logger, bus,
    now: () => t,
    getSettings: () => ({ warnThresholds: [5, 1], allowPauseWhileLocked: true }),
  });
  return {
    engine, bus, storage, logger,
    now: () => t,
    adv: ms => { t += ms; },
    sessions: () => storage.read('sessions', []),
    events: () => storage.read('events', []),
    runtime: () => storage.read('runtime', null),
  };
}

/* ---------- standalone: start & complete ---------- */
test('standalone: runs to deadline and completes with exact active time', () => {
  const env = makeEnv();
  const r = env.engine.createStandalone({ name: 'مطالعه', ms: 60 * MIN });
  assert.equal(r.ok, true);
  env.engine.start();
  let snap = env.engine.snapshot();
  assert.equal(snap.status, 'running');
  assert.equal(snap.remainingMs, 60 * MIN);
  assert.equal(snap.estEnd.kind, 'exact');
  assert.equal(snap.estEnd.ts, env.now() + 60 * MIN);

  env.adv(30 * MIN);
  env.engine.tick();
  snap = env.engine.snapshot();
  assert.equal(snap.remainingMs, 30 * MIN); // timestamp-based: no drift

  env.adv(30 * MIN + 3 * SEC);              // late tick (tab throttled) — still exact
  env.engine.tick();
  assert.equal(env.engine.hasSession(), false);
  const s = env.sessions()[0];
  assert.equal(s.status, 'completed');
  assert.equal(s.activeMs, 60 * MIN);       // finalized at deadline, not at tick time
  assert.equal(s.elapsedMs, 60 * MIN);      // endedAt == deadline → exact elapsed
});

/* ---------- active / paused / elapsed independence (spec example) ---------- */
test('pause & resume: active 50m, paused 10m, elapsed 60m', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کار', ms: 50 * MIN });
  env.engine.start();
  env.adv(20 * MIN);
  env.engine.pause();
  let snap = env.engine.snapshot();
  assert.equal(snap.status, 'paused');
  assert.equal(snap.remainingMs, 30 * MIN);
  assert.equal(snap.estEnd.kind, 'paused');
  env.adv(10 * MIN); // paused period
  env.engine.resume();
  snap = env.engine.snapshot();
  assert.equal(snap.remainingMs, 30 * MIN); // remaining unaffected by pause duration
  assert.equal(snap.estEnd.kind, 'exact');
  assert.equal(snap.estEnd.ts, env.now() + 30 * MIN);
  env.adv(30 * MIN);
  env.engine.tick();
  const s = env.sessions()[0];
  assert.equal(s.status, 'completed');
  assert.equal(s.activeMs, 50 * MIN);
  assert.equal(s.pausedMs, 10 * MIN);
  assert.equal(s.elapsedMs, 60 * MIN);
  assert.equal(s.activeMs + s.pausedMs, s.elapsedMs);
  assert.equal(s.pausesCount, 1);
});

test('run intervals are fully recorded for analytics (day/hour splits)', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'اینتروال', ms: 60 * MIN });
  env.engine.start();
  env.adv(10 * MIN);
  env.engine.pause();          // segment 1: 0..10m
  env.adv(2 * MIN);
  env.engine.resume();         // segment 2: 12..X
  env.adv(5 * MIN);
  env.engine.stop();           // segment 2 ends at 14m
  const s = env.sessions()[0];
  assert.equal(s.st.intervals.length, 2);
  assert.equal(s.st.intervals[0].e - s.st.intervals[0].s, 10 * MIN);
  assert.equal(s.st.intervals[1].e - s.st.intervals[1].s, 5 * MIN);
  const total = s.st.intervals.reduce((a, iv) => a + (iv.e - iv.s), 0);
  assert.equal(total, s.activeMs); // intervals fully cover active time
});

/* ---------- live editing ---------- */
test('addTime while running updates remaining, deadline and estimate', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کار', ms: 60 * MIN });
  env.engine.start();
  env.adv(20 * MIN);
  assert.equal(env.engine.snapshot().remainingMs, 40 * MIN);
  const r = env.engine.addTime(10 * MIN);
  assert.equal(r.ok, true);
  assert.equal(r.remainingMs, 50 * MIN);
  const snap = env.engine.snapshot();
  assert.equal(snap.remainingMs, 50 * MIN);
  assert.equal(snap.estEnd.ts, env.now() + 50 * MIN);
  assert.equal(snap.addedMs, 10 * MIN);
  env.adv(50 * MIN);
  env.engine.tick();
  const s = env.sessions()[0];
  assert.equal(s.status, 'completed');
  assert.equal(s.activeMs, 70 * MIN); // 60 planned + 10 added, exact
});

test('reduceTime to zero completes immediately', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کار', ms: 60 * MIN });
  env.engine.start();
  env.adv(20 * MIN);
  const r = env.engine.reduceTime(45 * MIN); // more than remaining → clamped to 40m
  assert.equal(r.ok, true);
  assert.equal(r.remainingMs, 0);
  assert.equal(env.engine.hasSession(), false);
  const s = env.sessions()[0];
  assert.equal(s.status, 'completed');
  assert.equal(s.activeMs, 20 * MIN);
  assert.equal(s.reducedMs, 40 * MIN);
});

test('reduceTime while paused to zero completes', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کار', ms: 30 * MIN });
  env.engine.start();
  env.adv(10 * MIN);
  env.engine.pause();
  const r = env.engine.reduceTime(20 * MIN);
  assert.equal(r.ok, true);
  assert.equal(env.engine.hasSession(), false);
  const s = env.sessions()[0];
  assert.equal(s.status, 'completed');
  assert.equal(s.activeMs, 10 * MIN);
});

test('setTime moves remaining up and down via add/reduce accounting', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کار', ms: 60 * MIN });
  env.engine.start();
  env.adv(25 * MIN);
  const r = env.engine.setTime(10 * MIN);
  assert.equal(r.ok, true);
  assert.equal(r.remainingMs, 10 * MIN);
  const snap = env.engine.snapshot();
  assert.equal(snap.reducedMs, 25 * MIN);
  assert.equal(snap.editsCount, 1);
});

test('invalid edits are rejected', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کار', ms: 30 * MIN });
  env.engine.start();
  assert.ok(!env.engine.addTime(0).ok);
  assert.ok(!env.engine.reduceTime(-5).ok);
  assert.ok(!env.engine.setTime(25 * HOUR).ok); // > 24h cap
  env.engine.stop();
});

/* ---------- locking ---------- */
test('lock blocks edits & stop, allows pause/resume, unlock restores', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'قفل‌دار', ms: 30 * MIN });
  env.engine.start();
  assert.equal(env.engine.lock().ok, true);
  assert.equal(env.engine.snapshot().locked, true);
  assert.equal(env.engine.addTime(5 * MIN).error, 'locked');
  assert.equal(env.engine.reduceTime(5 * MIN).error, 'locked');
  assert.equal(env.engine.stop().error, 'locked');
  assert.equal(env.engine.pause().ok, true);     // allowed by default
  assert.equal(env.engine.resume().ok, true);
  const evTypes = env.events().map(e => e.type);
  assert.ok(evTypes.includes('lock_on'));
  assert.equal(env.engine.unlock().ok, true);
  assert.equal(env.engine.addTime(5 * MIN).ok, true);
  assert.ok(env.events().map(e => e.type).includes('lock_off'));
});

/* ---------- cycles ---------- */
test('cycle auto transitions: chain runs exactly across steps and repeats', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'چرخه آزمون',
    steps: [
      { name: 'کار', kind: 'work', durationMs: 10 * MIN, transition: 'auto' },
      { name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
    ],
    repeats: 2,
  });
  env.engine.start();
  const snap0 = env.engine.snapshot();
  assert.equal(snap0.curStep.idx, 0);
  assert.equal(snap0.curStep.rep, 0);
  assert.equal(snap0.repeats, 2);
  assert.ok(snap0.estEnd.ts > env.now());

  env.adv(10 * MIN); env.engine.tick();
  let s = env.engine.snapshot();
  assert.equal(s.curStep.idx, 1);            // auto-advanced
  assert.equal(s.runLog[0].status, 'completed');
  env.adv(5 * MIN); env.engine.tick();
  s = env.engine.snapshot();
  assert.equal(s.curStep.idx, 0);
  assert.equal(s.curStep.rep, 1);            // second repeat
  assert.equal(s.completedRepeats, 1);

  env.adv(10 * MIN); env.engine.tick();
  env.adv(5 * MIN); env.engine.tick();
  assert.equal(env.engine.hasSession(), false);
  const sess = env.sessions()[0];
  assert.equal(sess.status, 'completed');
  assert.equal(sess.cy.runLog.length, 4);
  // active time = 10+5+10+5 = 30m (break steps run the timer too — Active Time = timer running)
  assert.equal(sess.activeMs, 30 * MIN);
  assert.equal(sess.elapsedMs, 30 * MIN);
});

test('cycle manual transition waits for confirmation, logs awaiting', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'دستی',
    steps: [
      { name: 'کار', kind: 'work', durationMs: 5 * MIN, transition: 'manual' },
      { name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
    ],
    repeats: 1,
  });
  env.engine.start();
  env.adv(5 * MIN); env.engine.tick();
  let snap = env.engine.snapshot();
  assert.equal(snap.status, 'awaiting');
  assert.equal(snap.estEnd.kind, 'awaiting');
  assert.equal(snap.curStep, null);
  env.adv(2 * MIN); // user thinks for 2 minutes
  const r = env.engine.confirmNext();
  assert.equal(r.ok, true);
  snap = env.engine.snapshot();
  assert.equal(snap.status, 'running');
  assert.equal(snap.curStep.idx, 1);
  env.adv(5 * MIN); env.engine.tick();
  const sess = env.sessions()[0];
  assert.equal(sess.status, 'completed');
  assert.equal(sess.awaitingMs, 2 * MIN);
  assert.ok(env.events().map(e => e.type).includes('awaiting_started'));
  assert.ok(env.events().map(e => e.type).includes('awaiting_confirmed'));
});

test('skip step moves to next immediately', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'رد',
    steps: [
      { name: 'الف', kind: 'work', durationMs: 10 * MIN, transition: 'auto' },
      { name: 'ب', kind: 'work', durationMs: 10 * MIN, transition: 'auto' },
    ],
    repeats: 1,
  });
  env.engine.start();
  env.adv(2 * MIN);
  assert.equal(env.engine.skipStep().ok, true);
  const snap = env.engine.snapshot();
  assert.equal(snap.curStep.idx, 1);
  assert.equal(snap.runLog[0].status, 'skipped');
  assert.equal(snap.runLog[0].activeMs, 2 * MIN);
});

test('addTime during awaiting reopens the finished step as extension run', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'تمدید',
    steps: [
      { name: 'کار', kind: 'work', durationMs: 5 * MIN, transition: 'manual' },
      { name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
    ],
    repeats: 1,
  });
  env.engine.start();
  env.adv(5 * MIN); env.engine.tick();
  assert.equal(env.engine.snapshot().status, 'awaiting');
  const r = env.engine.addTime(3 * MIN);
  assert.equal(r.ok, true);
  const snap = env.engine.snapshot();
  assert.equal(snap.status, 'running');
  assert.equal(snap.curStep.remainingMs, 3 * MIN);
  env.adv(3 * MIN); env.engine.tick();
  // after extension, manual transition → awaiting again
  assert.equal(env.engine.snapshot().status, 'awaiting');
});

/* ---------- recovery ---------- */
test('restore after reload keeps a running timer accurate', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'بازیابی', ms: 60 * MIN });
  env.engine.start();
  env.adv(20 * MIN);
  env.engine.pause();
  env.adv(5 * MIN);
  // simulate full reload: fresh engine over the same storage
  const bus2 = new EventBus();
  const logger2 = createLogger(env.storage, env.now);
  const engine2 = createTimerEngine({ storage: env.storage, logger: logger2, bus: bus2, now: env.now, getSettings: () => ({ warnThresholds: [5, 1] }) });
  const restored = engine2.restore();
  assert.equal(restored.status, 'paused');
  const snap = engine2.snapshot();
  assert.equal(snap.remainingMs, 40 * MIN);
  assert.equal(snap.pausedMs, 5 * MIN);
  engine2.resume();
  env.adv(40 * MIN + 7 * SEC);
  engine2.tick();
  const s = env.sessions()[0];
  assert.equal(s.status, 'completed');
  assert.equal(s.activeMs, 60 * MIN); // exact despite reload
  assert.equal(s.pausedMs, 5 * MIN);
});

test('restore cascades past deadlines through an auto cycle', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'زنجیره',
    steps: [
      { name: 'کار', kind: 'work', durationMs: 10 * MIN, transition: 'auto' },
      { name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
    ],
    repeats: 2,
  });
  env.engine.start();
  env.adv(20 * MIN); // browser closed; 20 minutes passed (10+5+5 into step0 rep1)
  const engine2 = createTimerEngine({ storage: env.storage, logger: createLogger(env.storage, env.now), bus: new EventBus(), now: env.now, getSettings: () => ({}) });
  engine2.restore();
  const snap = engine2.snapshot();
  assert.equal(snap.status, 'running');
  assert.equal(snap.curStep.idx, 0);
  assert.equal(snap.curStep.rep, 1);
  assert.equal(snap.runLog.length, 2); // step0+step1 of rep0 finalized; rep0 of step1 in progress
  assert.equal(snap.curStep.remainingMs, 5 * MIN);
});

test('stale overdue session is auto-stopped on restore', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'کهنه', ms: 10 * MIN });
  env.engine.start();
  env.adv(25 * HOUR);
  const engine2 = createTimerEngine({ storage: env.storage, logger: createLogger(env.storage, env.now), bus: new EventBus(), now: env.now, getSettings: () => ({}) });
  engine2.restore();
  assert.equal(engine2.hasSession(), false);
  const s = env.sessions()[0];
  assert.equal(s.status, 'stopped');
  assert.equal(s.endReason, 'auto_stale');
});

/* ---------- reset ---------- */
test('reset aborts the run and recreates a fresh not-started session', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'بازنشانی', ms: 45 * MIN });
  env.engine.start();
  env.adv(15 * MIN);
  env.engine.reset();
  const s0 = env.sessions()[0];
  assert.equal(s0.status, 'aborted');
  assert.equal(s0.activeMs, 15 * MIN);
  const snap = env.engine.snapshot();
  assert.equal(snap.status, 'created');
  assert.equal(snap.plannedMs, 45 * MIN);
  assert.equal(snap.remainingMs, 45 * MIN);
});

/* ---------- warnings ---------- */
test('warning fires once per threshold and re-arms after adding time', () => {
  const env = makeEnv();
  const warns = [];
  env.bus.on('timer:warning', w => warns.push(w.thresholdMs));
  env.engine.createStandalone({ name: 'هشدار', ms: 30 * MIN });
  env.engine.start();
  env.adv(25 * MIN); env.engine.tick();     // 5m left → warn 5m
  env.engine.tick();                         // no double fire
  assert.deepEqual(warns, [5 * MIN]);
  env.adv(4 * MIN); env.engine.tick();       // 1m left → warn 1m
  assert.deepEqual(warns, [5 * MIN, 1 * MIN]);
  env.engine.addTime(10 * MIN);              // 11m left → re-arm
  env.adv(6 * MIN); env.engine.tick();       // 5m left → fires again
  assert.deepEqual(warns, [5 * MIN, 1 * MIN, 5 * MIN]);
});

/* ---------- event logging ---------- */
test('logger dedupes identical consecutive events', () => {
  const env = makeEnv();
  const a = env.logger.log('time_added', { sessionId: 'x', deltaMs: 5 * MIN });
  const b = env.logger.log('time_added', { sessionId: 'x', deltaMs: 5 * MIN });
  env.adv(2 * SEC);
  const c = env.logger.log('time_added', { sessionId: 'x', deltaMs: 5 * MIN });
  assert.ok(a && b === null && c);
});

test('all session transitions are logged with timestamps', () => {
  const env = makeEnv();
  env.engine.createStandalone({ name: 'لاگ', ms: 10 * MIN });
  env.engine.start();
  env.adv(2 * MIN);
  env.engine.pause();
  env.adv(1 * MIN);
  env.engine.resume();
  env.engine.addTime(5 * MIN);
  env.engine.stop();
  const types = env.events().map(e => e.type);
  for (const t of ['session_created', 'session_started', 'session_paused', 'session_resumed', 'time_added', 'session_stopped']) {
    assert.ok(types.includes(t), 'missing event: ' + t);
  }
  const ev = env.events().find(e => e.type === 'time_added');
  assert.equal(ev.deltaMs, 5 * MIN);
  assert.equal(ev.sessionId, env.sessions()[0].id);
});

/* ---------- estimates ---------- */
test('estimate end for infinite cycle covers current repeat and is marked', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'نامحدود',
    steps: [
      { name: 'کار', kind: 'work', durationMs: 25 * MIN, transition: 'auto' },
      { name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
    ],
    repeats: 0,
  });
  env.engine.start();
  env.adv(5 * MIN);
  const snap = env.engine.snapshot();
  assert.equal(snap.estEnd.kind, 'infinite');
  // end of current repeat: 20m left of work + 5m break
  assert.equal(snap.estEnd.ts, env.now() + 20 * MIN + 5 * MIN);
});

test('estimate end marks manual sessions as conditional', () => {
  const env = makeEnv();
  env.engine.createCycle({
    name: 'دستی',
    steps: [
      { name: 'کار', kind: 'work', durationMs: 25 * MIN, transition: 'manual' },
      { name: 'استراحت', kind: 'break', durationMs: 5 * MIN, transition: 'auto' },
    ],
    repeats: 1,
  });
  env.engine.start();
  const snap = env.engine.snapshot();
  assert.equal(snap.estEnd.kind, 'manual');
  assert.equal(snap.estEnd.ts, env.now() + 30 * MIN);
});
