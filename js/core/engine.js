/* RBTimer — TimerEngine: the timing state machine.
 *
 * Core principles:
 *  - ALL math is timestamp-based (Date.now via injectable `now`); intervals/setInterval
 *    only *observe* state, they never accumulate time themselves. Tab throttling,
 *    refresh or suspension therefore cannot corrupt timing.
 *  - Active / paused / elapsed are computed independently from run segments + pause spans.
 *  - Every transition is atomic: guard → mutate → persist → log → emit.
 *  - No DOM/UI imports: this module runs in Node tests untouched.
 */
import { SEC, MIN, HOUR, DAY } from './time.js';
import { uid, clamp } from './util.js';

export const MAX_TARGET_MS = 24 * HOUR;   // sanity cap for a single countdown
export const STALE_LIMIT_MS = 24 * HOUR;  // overdue sessions older than this are auto-stopped on restore

const STEP_KIND_IDS = ['work', 'study', 'focus', 'break', 'exercise', 'other'];

export function createTimerEngine({ storage, logger, bus, now = () => Date.now(), getSettings = () => ({}) }) {

  let RT = { v: 1, session: null };

  /* ---------------- persistence ---------------- */
  function persist() { storage.write('runtime', RT); }
  function loadRuntime() {
    const r = storage.read('runtime', null);
    if (r && r.v === 1) RT = r;
  }

  /* ---------------- small helpers ---------------- */
  const S = () => getSettings() || {};
  const session = () => RT.session;
  function warnThresholdsMs() {
    const t = S().warnThresholds;
    return (Array.isArray(t) && t.length ? t : [5, 1]).map(m => Math.max(0.05, Number(m) || 0) * MIN);
  }
  function liveActive(t) { return t ? t.runAccum + (t.segStart != null ? now() - t.segStart : 0) : 0; }
  function curRemaining(t) { return t ? Math.max(0, t.targetMs - liveActive(t)) : 0; }
  function closeOpenPauses(list, endTs) {
    for (const p of list) if (p.e == null) p.e = endTs;
  }
  function pausesSum(list, atTs) {
    let t = 0;
    for (const p of list) t += (p.e != null ? p.e : atTs) - p.s;
    return t;
  }
  /** finalize a run segment at `endTs` (exact deadline or user action time) */
  function finalizeTiming(t, endTs) {
    if (t.segStart != null) {
      t.intervals.push({ s: t.segStart, e: endTs });
      t.runAccum += Math.max(0, endTs - t.segStart);
      t.segStart = null;
    }
    closeOpenPauses(t.pauses, endTs);
  }
  function pausedMsOf(t, atTs) { return t ? pausesSum(t.pauses, atTs) : 0; }
  function intervalsOf(t) { return t ? (t.intervals || []) : []; }

  function sessionActiveMs() {
    const s = session(); if (!s) return 0;
    if (s.mode === 'standalone') return liveActive(s.st);
    const cy = s.cy;
    let t = 0; for (const r of cy.runLog) t += r.activeMs;
    return t + (cy.cur ? liveActive(cy.cur) : 0);
  }
  function sessionPausedMs() {
    const s = session(); if (!s) return 0;
    if (s.mode === 'standalone') return pausedMsOf(s.st, now());
    let t = 0; for (const r of s.cy.runLog) t += r.pausedMs;
    return t + (s.cy.cur ? pausedMsOf(s.cy.cur, now()) : 0);
  }
  function sessionAwaitingMs() {
    const s = session();
    if (!s || s.mode !== 'cycle' || !s.cy) return 0;
    return s.cy.awaitStart != null ? now() - s.cy.awaitStart : 0;
  }
  function elapsedMs() {
    const s = session();
    if (!s || !s.startedAt) return 0;
    return (s.endedAt ?? now()) - s.startedAt;
  }

  function emitChanged() {
    const s = session();
    bus.emit('timer:changed', {
      hasSession: !!s,
      mode: s?.mode ?? null,
      status: s?.status ?? 'idle',
      locked: !!s?.lock?.locked,
      sessionId: s?.id ?? null,
    });
  }
  function deny(code) { return { ok: false, error: code }; }
  function logEv(type, info) { return logger.log(type, { sessionId: session()?.id ?? null, ...info }); }

  /* ---------------- creation ---------------- */
  function createStandalone({ name, ms, categoryId = null, tags = [], notes = '' }) {
    if (session()) return deny('session_exists');
    ms = Math.round(Number(ms) || 0);
    if (ms < 5 * SEC || ms > MAX_TARGET_MS) return deny('invalid_duration');
    const t0 = now();
    RT.session = {
      id: uid(), mode: 'standalone',
      name: (name || '').trim() || 'جلسه بدون نام',
      categoryId, tags: (tags || []).slice(0, 12), notes: notes || '',
      createdAt: t0, startedAt: null, endedAt: null,
      status: 'created', endReason: null,
      plannedMs: ms, addedMs: 0, reducedMs: 0,
      activeMs: 0, pausedMs: 0, awaitingMs: 0, elapsedMs: 0,
      editsCount: 0, pausesCount: 0,
      lock: { locked: false, at: null },
      warned: {},
      st: { targetMs: ms, segStart: null, runAccum: 0, deadline: null, pauses: [], intervals: [] },
      cy: null,
    };
    logEv('session_created', { meta: { mode: 'standalone', plannedMs: ms, name: RT.session.name } });
    persist(); emitChanged();
    return { ok: true, id: RT.session.id };
  }

  function createCycle({ name, steps, repeats = 1, transitionDefault = 'auto', categoryId = null, tags = [], notes = '' }) {
    if (session()) return deny('session_exists');
    if (!Array.isArray(steps) || steps.length < 1) return deny('no_steps');
    const clean = [];
    steps.forEach((st, i) => {
      const dur = Math.round(Number(st.durationMs) || 0);
      clean.push({
        id: st.id || uid(),
        name: (st.name || '').trim() || `مرحله ${i + 1}`,
        kind: STEP_KIND_IDS.includes(st.kind) ? st.kind : 'work',
        durationMs: clamp(dur, 5 * SEC, MAX_TARGET_MS),
        transition: st.transition === 'manual' ? 'manual' : 'auto',
      });
    });
    repeats = Math.round(Number(repeats) || 0);
    if (repeats < 0 || repeats > 999) repeats = 1;
    const planned = repeats > 0 ? clean.reduce((a, b) => a + b.durationMs, 0) * repeats : null;
    const t0 = now();
    RT.session = {
      id: uid(), mode: 'cycle',
      name: (name || '').trim() || 'چرخه بدون نام',
      categoryId, tags: (tags || []).slice(0, 12), notes: notes || '',
      createdAt: t0, startedAt: null, endedAt: null,
      status: 'created', endReason: null,
      plannedMs: planned, addedMs: 0, reducedMs: 0,
      activeMs: 0, pausedMs: 0, awaitingMs: 0, elapsedMs: 0,
      editsCount: 0, pausesCount: 0,
      lock: { locked: false, at: null },
      warned: {},
      st: null,
      cy: {
        steps: clean, repeats, transitionDefault,
        cur: null, runLog: [], awaitStart: null, nextUp: null, completedRepeats: 0,
      },
    };
    logEv('session_created', { meta: { mode: 'cycle', plannedMs: planned, steps: clean.length, name: RT.session.name } });
    persist(); emitChanged();
    return { ok: true, id: RT.session.id };
  }

  /* ---------------- start / pause / resume ---------------- */
  function start() {
    const s = session();
    if (!s) return deny('no_session');
    if (s.startedAt) return deny('already_started');
    const t0 = now();
    s.startedAt = t0;
    if (s.mode === 'standalone') {
      s.st.segStart = t0;
      s.st.deadline = t0 + s.st.targetMs;
    } else {
      startStep(0, 0, t0);
    }
    s.status = 'running';
    logEv('session_started', { meta: { mode: s.mode } });
    persist(); emitChanged();
    return { ok: true };
  }

  function startStep(idx, rep, t0) {
    const s = session(), cy = s.cy, step = cy.steps[idx];
    cy.cur = {
      idx, rep, startedAt: t0,
      targetMs: step.durationMs, addedMs: 0, reducedMs: 0,
      segStart: t0, runAccum: 0, deadline: t0 + step.durationMs,
      pauses: [], intervals: [],
    };
    s.status = 'running';
    s.warned = {};
    logEv('step_started', { stepId: step.id, meta: { idx, rep, name: step.name, durationMs: step.durationMs } });
    bus.emit('timer:stepStarted', { idx, rep, name: step.name, kind: step.kind, stepId: step.id });
  }

  function pause() {
    const s = session();
    if (!s || s.status !== 'running') return deny('not_running');
    if (s.lock.locked && S().allowPauseWhileLocked === false) return deny('locked');
    const e = now();
    const t = s.mode === 'standalone' ? s.st : s.cy.cur;
    if (t && t.segStart != null) {
      t.pauses.push({ s: e, e: null });
      t.intervals.push({ s: t.segStart, e });   // record the completed run segment
      t.runAccum += e - t.segStart;
      t.segStart = null;
      t.deadline = null;
    }
    s.status = 'paused';
    s.pausesCount++;
    logEv('session_paused', { meta: { remainingMs: curRemaining(t) } });
    persist(); emitChanged();
    return { ok: true };
  }

  function resume() {
    const s = session();
    if (!s || s.status !== 'paused') return deny('not_paused');
    if (s.lock.locked && S().allowPauseWhileLocked === false) return deny('locked');
    const e = now();
    const t = s.mode === 'standalone' ? s.st : s.cy.cur;
    if (t) {
      closeOpenPauses(t.pauses, e);
      t.segStart = e;
      t.deadline = e + curRemaining(t);
    }
    s.status = 'running';
    logEv('session_resumed', { meta: { remainingMs: curRemaining(t) } });
    persist(); emitChanged();
    return { ok: true };
  }

  /* ---------------- finish paths ---------------- */
  function computeNext(cy, idx, rep) {
    if (idx + 1 < cy.steps.length) return { idx: idx + 1, rep };
    if (cy.repeats === 0) return { idx: 0, rep: rep + 1 };
    if (rep + 1 < cy.repeats) return { idx: 0, rep: rep + 1 };
    return null;
  }

  function onTargetReached() {
    const s = session();
    if (!s || s.status !== 'running') return;
    if (s.mode === 'standalone') {
      const t = s.st;
      const endTs = t.deadline ?? now();
      finalizeTiming(t, endTs);
      finishSession('completed', endTs);
    } else {
      completeStep('completed', {});
    }
  }

  /** finalize current cycle step ('completed' at deadline | 'skipped' now) then advance/await/finish */
  function completeStep(reason, { forceAuto = false } = {}) {
    const s = session(), cy = s.cy, cur = cy.cur;
    if (!cur) return deny('no_step');
    const step = cy.steps[cur.idx];
    const endTs = (reason === 'completed' && cur.deadline != null) ? Math.min(cur.deadline, now()) : now();
    finalizeTiming(cur, endTs);
    const rec = {
      idx: cur.idx, rep: cur.rep, stepId: step.id, stepName: step.name, kind: step.kind,
      startedAt: cur.startedAt, endedAt: endTs,
      targetMs: cur.targetMs, addedMs: cur.addedMs, reducedMs: cur.reducedMs,
      activeMs: cur.runAccum, pausedMs: pausesSum(cur.pauses, endTs),
      intervals: cur.intervals,
      awaitMs: 0, transition: step.transition,
      status: reason,
    };
    cy.runLog.push(rec);
    cy.cur = null;
    logEv(reason === 'completed' ? 'step_completed' : 'step_skipped', {
      stepId: step.id,
      meta: { idx: cur.idx, rep: cur.rep, name: step.name, activeMs: rec.activeMs, auto: reason === 'completed' },
    });
    bus.emit('timer:stepCompleted', { idx: cur.idx, rep: cur.rep, name: step.name, kind: step.kind, status: reason, stepId: step.id, auto: reason === 'completed' });

    const next = computeNext(cy, cur.idx, cur.rep);
    if (!next) {
      logEv('cycle_completed', { meta: { repeats: cy.repeats, runCount: cy.runLog.length } });
      finishSession('completed', endTs);
      return { ok: true };
    }
    if (next.idx === 0) {
      cy.completedRepeats = next.rep;
      logEv('repeat_completed', { meta: { completedRepeats: next.rep } });
    }
    const manual = !forceAuto && step.transition === 'manual';
    if (manual) {
      cy.awaitStart = endTs;
      cy.nextUp = next;
      s.status = 'awaiting';
      logEv('awaiting_started', { meta: { nextIdx: next.idx, nextName: cy.steps[next.idx].name, nextRep: next.rep } });
      bus.emit('timer:awaiting', { nextName: cy.steps[next.idx].name, nextKind: cy.steps[next.idx].kind, stepId: step.id });
    } else {
      startStep(next.idx, next.rep, endTs);
    }
    persist(); emitChanged();
    return { ok: true };
  }

  function pushSession(s) {
    const list = storage.read('sessions', []) || [];
    list.push(s);
    storage.write('sessions', list);
    const meta = storage.read('meta', {}) || {};
    meta.sessionCount = list.length;
    meta.lastSessionAt = s.endedAt ?? now();
    storage.write('meta', meta);
  }

  function finishSession(status, endTs, reason = null) {
    const s = session();
    if (!s) return;
    s.endedAt = endTs;
    s.status = status;
    s.endReason = reason;
    if (s.mode === 'standalone') {
      if (s.st.segStart != null) finalizeTiming(s.st, endTs);
      s.activeMs = liveActive(s.st);
      s.pausedMs = pausedMsOf(s.st, endTs);
    } else {
      const cy = s.cy;
      if (cy.cur) { // stop/reset mid-step → close the run as aborted
        const step = cy.steps[cy.cur.idx];
        finalizeTiming(cy.cur, endTs);
        cy.runLog.push({
          idx: cy.cur.idx, rep: cy.cur.rep, stepId: step.id, stepName: step.name, kind: step.kind,
          startedAt: cy.cur.startedAt, endedAt: endTs,
          targetMs: cy.cur.targetMs, addedMs: cy.cur.addedMs, reducedMs: cy.cur.reducedMs,
          activeMs: cy.cur.runAccum, pausedMs: pausesSum(cy.cur.pauses, endTs),
          intervals: cy.cur.intervals, awaitMs: 0, transition: step.transition, status: 'aborted',
        });
        cy.cur = null;
      }
      if (cy.awaitStart != null) { s.awaitingMs += endTs - cy.awaitStart; cy.awaitStart = null; }
      s.activeMs = cy.runLog.reduce((a, r) => a + r.activeMs, 0);
      s.pausedMs = cy.runLog.reduce((a, r) => a + r.pausedMs, 0);
    }
    s.elapsedMs = endTs - s.startedAt;
    pushSession(s);
    const isDone = status === 'completed';
    logEv(isDone ? 'session_completed' : 'session_stopped', {
      meta: { status, reason, activeMs: s.activeMs, pausedMs: s.pausedMs, elapsedMs: s.elapsedMs },
    });
    RT.session = null;
    persist();
    bus.emit(isDone ? 'timer:completed' : 'timer:stopped', { sessionId: s.id, status, reason, session: s });
    emitChanged();
  }

  function stop() {
    const s = session();
    if (!s) return deny('no_session');
    if (s.lock.locked) return deny('locked');
    if (s.status === 'created') { // never started → discard quietly
      RT.session = null;
      logEv('session_reset', { meta: { discarded: true } });
      persist(); emitChanged();
      return { ok: true, discarded: true };
    }
    const e = now();
    if (s.status === 'awaiting') {
      const cy = s.cy;
      s.awaitingMs += e - cy.awaitStart;
      cy.awaitStart = null;
      finishSession('stopped', e, 'user');
    } else {
      finishSession('stopped', e, 'user');
    }
    return { ok: true };
  }

  /** abort current run and re-create an identical, not-started session from the same config */
  function reset() {
    const s = session();
    if (!s) return deny('no_session');
    if (s.lock.locked) return deny('locked');
    const cfg = {
      mode: s.mode, name: s.name, categoryId: s.categoryId, tags: s.tags, notes: s.notes,
      plannedMs: s.plannedMs,
      steps: s.cy ? s.cy.steps.map(x => ({ ...x })) : null,
      repeats: s.cy ? s.cy.repeats : null,
      transitionDefault: s.cy ? s.cy.transitionDefault : null,
    };
    if (s.status === 'created') {
      RT.session = null;
    } else {
      finishSession('aborted', now(), 'reset');
    }
    logEv('session_reset', { meta: { mode: cfg.mode } });
    let res;
    if (cfg.mode === 'standalone') res = createStandalone({ name: cfg.name, ms: cfg.plannedMs, categoryId: cfg.categoryId, tags: cfg.tags, notes: cfg.notes });
    else res = createCycle({ name: cfg.name, steps: cfg.steps, repeats: cfg.repeats, transitionDefault: cfg.transitionDefault, categoryId: cfg.categoryId, tags: cfg.tags, notes: cfg.notes });
    bus.emit('timer:reset', { config: cfg });
    return { ok: true, config: cfg, create: res };
  }

  /* ---------------- live editing ---------------- */
  function editGuard(needStep = true) {
    const s = session();
    if (!s) return { s: null, err: deny('no_session') };
    if (s.lock.locked) return { s, err: deny('locked') };
    if (!['running', 'paused', 'awaiting', 'created'].includes(s.status)) return { s, err: deny('finished') };
    const t = s.mode === 'standalone' ? s.st : (s.cy ? s.cy.cur : null);
    if (needStep && !t) return { s, err: deny('no_step') };
    return { s, t, err: null };
  }

  function addTime(ms) {
    ms = Math.round(Number(ms) || 0);
    if (ms <= 0) return deny('invalid_delta');
    const { s, t, err } = editGuard(false);
    if (err) return err;
    if (s.status === 'awaiting') return extendAfterAwait(ms);
    if (s.status === 'created') {
      if (s.mode !== 'standalone') return deny('edit_cycle_pre_start');
      s.st.targetMs += ms;
      s.plannedMs += ms;
      persist(); emitChanged();
      return { ok: true, remainingMs: s.st.targetMs };
    }
    if (!t) return deny('no_step');
    if (curRemaining(t) + ms > MAX_TARGET_MS) return deny('too_long');
    t.targetMs += ms;
    t.addedMs += ms;
    s.addedMs += ms;
    s.editsCount++;
    if (t.segStart != null) t.deadline = (t.deadline ?? now()) + ms;
    rearmWarnings(t);
    logEv('time_added', { deltaMs: ms, after: curRemaining(t), meta: { remainingBefore: curRemaining(t) - ms, mode: s.mode } });
    persist(); emitChanged();
    return { ok: true, remainingMs: curRemaining(t) };
  }

  /** awaiting state + addTime → reopen the finished step as a short extension run */
  function extendAfterAwait(ms) {
    const s = session(), cy = s.cy;
    const last = cy.runLog[cy.runLog.length - 1];
    if (!last) return deny('no_step');
    const e = now();
    s.awaitingMs += e - cy.awaitStart;
    last.awaitMs = (last.awaitMs || 0) + (e - cy.awaitStart);
    cy.awaitStart = null;
    cy.nextUp = null;
    startStep(last.idx, last.rep, e);
    cy.cur.targetMs = ms;         // extension run only lasts the added time
    cy.cur.deadline = e + ms;
    cy.cur.addedMs = ms;
    s.addedMs += ms;
    s.editsCount++;
    logEv('time_added', { deltaMs: ms, after: ms, meta: { awaiting: true, stepId: last.stepId, name: last.stepName } });
    persist(); emitChanged();
    return { ok: true, remainingMs: ms };
  }

  function reduceTime(ms) {
    ms = Math.round(Number(ms) || 0);
    if (ms <= 0) return deny('invalid_delta');
    const { s, t, err } = editGuard();
    if (err) return err;
    if (s.status === 'awaiting' || s.status === 'created') return deny('nothing_running');
    const before = curRemaining(t);
    const applied = Math.min(ms, before);
    t.targetMs -= applied;
    t.reducedMs += applied;
    s.reducedMs += applied;
    s.editsCount++;
    const after = curRemaining(t);
    if (after <= 0) {
      logEv('time_reduced', { deltaMs: applied, after: 0, meta: { remainingBefore: before, toZero: true } });
      persist();
      if (t.segStart != null) {          // running → deadline is now
        t.deadline = now();
        onTargetReached();
      } else if (s.mode === 'standalone') { // paused standalone → complete immediately
        finalizeTiming(s.st, now());
        finishSession('completed', now());
      } else {                            // paused cycle step → complete step now
        completeStep('completed', {});
      }
      return { ok: true, remainingMs: 0, completed: true };
    }
    if (t.segStart != null) t.deadline = now() + after;
    rearmWarnings(t);
    logEv('time_reduced', { deltaMs: applied, after, meta: { remainingBefore: before } });
    persist(); emitChanged();
    return { ok: true, remainingMs: after };
  }

  /** set remaining to an absolute value (standalone custom input) — implemented via add/reduce to keep accounting honest */
  function setTime(targetRemainingMs) {
    targetRemainingMs = Math.round(Number(targetRemainingMs) || 0);
    if (targetRemainingMs < 0 || targetRemainingMs > MAX_TARGET_MS) return deny('invalid_duration');
    const { s, t, err } = editGuard(false);
    if (err) return err;
    if (s.mode !== 'standalone') return deny('standalone_only');
    if (s.status === 'created') {
      const diff = targetRemainingMs - s.st.targetMs;
      if (diff > 0) return addTime(diff);
      s.st.targetMs = targetRemainingMs;
      s.plannedMs = targetRemainingMs;
      persist(); emitChanged();
      return { ok: true, remainingMs: targetRemainingMs };
    }
    const cur = curRemaining(t);
    const diff = targetRemainingMs - cur;
    if (diff > 0) return addTime(diff);
    if (diff < 0) return reduceTime(-diff);
    return { ok: true, remainingMs: cur };
  }

  /* ---------------- lock ---------------- */
  function lock() {
    const s = session();
    if (!s || s.lock.locked) return deny('no_session');
    s.lock.locked = true;
    s.lock.at = now();
    logEv('lock_on', {});
    persist(); emitChanged();
    return { ok: true };
  }
  function unlock() {
    const s = session();
    if (!s || !s.lock.locked) return deny('not_locked');
    s.lock.locked = false;
    s.lock.at = null;
    logEv('lock_off', {});
    persist(); emitChanged();
    return { ok: true };
  }

  /* ---------------- cycle controls ---------------- */
  function skipStep() {
    const s = session();
    if (!s || s.mode !== 'cycle') return deny('not_cycle');
    if (s.lock.locked) return deny('locked');
    if (s.status !== 'running' || !s.cy.cur) return deny('nothing_running');
    return completeStep('skipped', { forceAuto: true });
  }

  function confirmNext() {
    const s = session();
    if (!s || s.status !== 'awaiting') return deny('not_awaiting');
    if (s.lock.locked) return deny('locked');
    const cy = s.cy;
    const e = now();
    s.awaitingMs += e - cy.awaitStart;
    const last = cy.runLog[cy.runLog.length - 1];
    if (last) last.awaitMs = (last.awaitMs || 0) + (e - cy.awaitStart);
    const next = cy.nextUp;
    cy.awaitStart = null;
    cy.nextUp = null;
    logEv('awaiting_confirmed', { meta: { nextIdx: next?.idx, nextName: next != null ? cy.steps[next.idx].name : null } });
    startStep(next.idx, next.rep, e);
    persist(); emitChanged();
    return { ok: true };
  }

  /* ---------------- tick & warnings ---------------- */
  /** clear a fired threshold once remaining climbs back above it (user added time) */
  function rearmWarnings(t) {
    const s = session();
    if (!s || !t) return;
    const rem = curRemaining(t);
    for (const th of warnThresholdsMs()) {
      if (rem > th * 1.5) s.warned[th] = false;
    }
  }

  function checkWarnings() {
    const s = session();
    if (!s || s.status !== 'running') return;
    const t = s.mode === 'standalone' ? s.st : (s.cy ? s.cy.cur : null);
    if (!t || t.deadline == null) return;
    const rem = curRemaining(t);
    for (const th of warnThresholdsMs()) {
      if (th >= t.targetMs) continue; // "5m left" warning for a 5m timer is meaningless
      if (rem <= th) {
        if (!s.warned[th]) {
          s.warned[th] = true;
          logEv('warning_fired', { deltaMs: th, meta: { remainingMs: rem } });
          bus.emit('timer:warning', { thresholdMs: th, remainingMs: rem, sessionId: s.id });
        }
      } else if (rem > th * 1.5) {
        s.warned[th] = false;
      }
    }
  }

  function tick() {
    const s = session();
    if (!s || s.status !== 'running') return;
    checkWarnings();
    const t = s.mode === 'standalone' ? s.st : (s.cy ? s.cy.cur : null);
    if (t && t.deadline != null && now() >= t.deadline) onTargetReached();
    bus.emit('timer:tick', snapshot());
  }

  /* ---------------- restore (refresh / crash recovery) ---------------- */
  function restore() {
    loadRuntime();
    const s = session();
    if (!s) return null;
    if (s.status === 'running') {
      let guard = 0;
      while (s.status === 'running' && guard++ < 2000) {
        const t = s.mode === 'standalone' ? s.st : (s.cy ? s.cy.cur : null);
        if (!t || t.deadline == null) break;
        if (now() < t.deadline) break;
        if (now() - t.deadline > STALE_LIMIT_MS) {
          finishSession('stopped', now(), 'auto_stale');
          break;
        }
        onTargetReached();
      }
    }
    if (session()) {
      logEv('session_restored', { meta: { status: session().status, mode: session().mode } });
      bus.emit('timer:restored', snapshot());
    }
    persist();
    emitChanged();
    return session();
  }

  /* ---------------- notes ---------------- */
  function setNotes(text) {
    const s = session();
    if (!s) return deny('no_session');
    s.notes = String(text ?? '').slice(0, 4000);
    persist();
    return { ok: true };
  }

  /* ---------------- snapshot for UI ---------------- */
  /** remaining work of a cycle beyond the current step: future runs, manual-ahead flag, infinity */
  function cycleFuture(cy) {
    let future = 0;
    let manualAhead = false;
    for (let i = cy.cur.idx; i < cy.steps.length; i++) {
      if (cy.steps[i].transition === 'manual') manualAhead = true;
      if (i > cy.cur.idx) future += cy.steps[i].durationMs;
    }
    if (cy.repeats !== 0) {
      for (let r = cy.cur.rep + 1; r < cy.repeats; r++) {
        future += cy.steps.reduce((a, b) => a + b.durationMs, 0);
        for (const st of cy.steps) if (st.transition === 'manual') manualAhead = true;
      }
    }
    return { future, manualAhead, infinite: cy.repeats === 0 };
  }

  function estimateEnd() {
    const s = session();
    if (!s) return { ts: null, kind: 'idle' };
    if (['completed', 'stopped', 'aborted'].includes(s.status)) return { ts: s.endedAt, kind: 'done' };
    if (!s.startedAt) return { ts: null, kind: 'created' };
    if (s.mode === 'standalone') {
      const rem = curRemaining(s.st);
      if (s.status === 'paused') return { ts: null, kind: 'paused', remainingMs: rem, tsIfResumed: now() + rem };
      return { ts: now() + rem, kind: 'exact', remainingMs: rem };
    }
    const cy = s.cy;
    if (s.status === 'awaiting') return { ts: null, kind: 'awaiting' };
    const { future, manualAhead, infinite } = cycleFuture(cy);
    const rem = curRemaining(cy.cur);
    if (s.status === 'paused') {
      return { ts: null, kind: 'paused', remainingMs: rem, futureMs: future, tsIfResumed: now() + rem + future, infinite };
    }
    return {
      ts: now() + rem + future,
      kind: infinite ? 'infinite' : (manualAhead ? 'manual' : 'exact'),
      remainingMs: rem, futureMs: future,
    };
  }

  function snapshot() {
    const s = session();
    const base = {
      now: now(),
      hasSession: !!s,
      activeMs: sessionActiveMs(),
      pausedMs: sessionPausedMs(),
      awaitingMs: sessionAwaitingMs(),
      elapsedMs: elapsedMs(),
    };
    if (!s) return base;
    const est = estimateEnd();
    const snap = {
      ...base,
      id: s.id, mode: s.mode, name: s.name, categoryId: s.categoryId, tags: s.tags, notes: s.notes,
      status: s.status, locked: !!s.lock.locked,
      createdAt: s.createdAt, startedAt: s.startedAt, plannedMs: s.plannedMs,
      addedMs: s.addedMs, reducedMs: s.reducedMs, editsCount: s.editsCount, pausesCount: s.pausesCount,
      estEnd: est,
    };
    if (s.mode === 'standalone') {
      const t = s.st;
      snap.remainingMs = curRemaining(t);
      snap.targetMs = t.targetMs;
      snap.progressPct = t.targetMs > 0 ? clamp(t.runAccum !== undefined ? 1 - curRemaining(t) / t.targetMs : 0, 0, 1) : 0;
    } else {
      const cy = s.cy;
      const cur = cy.cur;
      snap.curStep = cur ? {
        idx: cur.idx, rep: cur.rep,
        stepId: cy.steps[cur.idx].id,
        name: cy.steps[cur.idx].name, kind: cy.steps[cur.idx].kind,
        transition: cy.steps[cur.idx].transition,
        targetMs: cur.targetMs, remainingMs: curRemaining(cur),
        progressPct: cur.targetMs > 0 ? clamp(1 - curRemaining(cur) / cur.targetMs, 0, 1) : 0,
      } : null;
      snap.repeats = cy.repeats;
      snap.completedRepeats = cy.completedRepeats;
      snap.runLog = cy.runLog;
      snap.nextUp = cy.nextUp != null ? { name: cy.steps[cy.nextUp.idx].name, kind: cy.steps[cy.nextUp.idx].kind } : null;
      // upcoming steps (next 6)
      const upcoming = [];
      if (cur) {
        let idx = cur.idx, rep = cur.rep, n = 0;
        while (n < 6) {
          const nx = computeNext(cy, idx, rep);
          if (!nx) break;
          upcoming.push({ idx: nx.idx, rep: nx.rep, name: cy.steps[nx.idx].name, kind: cy.steps[nx.idx].kind, durationMs: cy.steps[nx.idx].durationMs, transition: cy.steps[nx.idx].transition });
          idx = nx.idx; rep = nx.rep; n++;
        }
      }
      snap.upcoming = upcoming;
      // overall progress for finite cycles
      if (cy.repeats > 0) {
        const total = cy.steps.reduce((a, b) => a + b.durationMs, 0) * cy.repeats;
        let done = 0;
        for (const r of cy.runLog) done += r.activeMs;
        if (cur) done += liveActive(cur);
        snap.cycleProgressPct = total > 0 ? clamp(done / total, 0, 1) : 0;
      } else {
        snap.cycleProgressPct = cur ? (cur.progressPctSafe = clamp(1 - curRemaining(cur) / Math.max(1, cur.targetMs), 0, 1)) : 0;
      }
      snap.remainingMs = cur ? curRemaining(cur) : 0;
      snap.targetMs = cur ? cur.targetMs : 0;
    }
    return snap;
  }

  /* ---------------- public API ---------------- */
  return {
    createStandalone, createCycle,
    start, pause, resume, stop, reset,
    addTime, reduceTime, setTime,
    lock, unlock,
    skipStep, confirmNext,
    tick, restore, persist,
    setNotes,
    snapshot,
    hasSession: () => !!session(),
    getSession: () => session(),
    /* diagnostics for tests/console: live warning-threshold state */
    debugTick: () => {
      const s = session();
      const t = s ? (s.mode === 'standalone' ? s.st : (s.cy ? s.cy.cur : null)) : null;
      return {
        status: s?.status || null, mode: s?.mode || null,
        rem: t ? curRemaining(t) : null, deadline: t?.deadline ?? null,
        target: t?.targetMs ?? null, th: warnThresholdsMs(), warned: { ...(s?.warned || {}) },
      };
    },
  };
}
