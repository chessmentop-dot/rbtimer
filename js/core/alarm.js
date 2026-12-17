/* RBTimer — alarm center: WebAudio-generated sounds, browser notifications,
 * snooze, title-blink. Sounds are synthesized (no audio assets needed).
 * Background-tab honesty: the tick heartbeat (worker + window driver) fires the
 * alarm on time even in hidden tabs; the AudioContext is unlocked on the first
 * user gesture and kept warm (running state), so the sound actually plays.
 * Firing while the app is fully closed needs push infrastructure and is
 * documented as a limitation, never promised. */

let ctx = null;
let masterStop = null; // current playing stop handle
let keepAliveSrc = null;

function ensureCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/* Inaudible looping source: keeps the AudioContext in the 'running' state so it
 * is warm when an alarm fires while the tab is hidden (no resume race). */
function startKeepAlive(c) {
  if (keepAliveSrc) return;
  try {
    const buf = c.createBuffer(1, 1024, c.sampleRate);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = c.createGain();
    g.gain.value = 0.0004; // ≈ -68 dBFS: imperceptible, context stays running
    src.connect(g).connect(c.destination);
    src.start();
    keepAliveSrc = src;
  } catch { /* noop */ }
}

/* Unlock on a user gesture (sticky activation): create + resume the context and
 * play one silent buffer — required on iOS/Safari for any later playback. */
function unlockAudio() {
  const c = ensureCtx();
  if (!c) return;
  startKeepAlive(c);
  try {
    const b = c.createBuffer(1, 1, c.sampleRate);
    const s = c.createBufferSource();
    s.buffer = b;
    s.connect(c.destination);
    s.start(0);
  } catch { /* noop */ }
}

function tone(c, out, t0, { freq, dur = 0.5, type = 'sine', vol = 1, decay = 6, sweepTo = null }, sink) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(out);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
  if (sink) sink.push(osc);
}

const SOUND_BUILDERS = {
  chime(c, t, out, sink) {
    tone(c, out, t, { freq: 880, dur: 0.9, vol: 0.5 }, sink);
    tone(c, out, t + 0.28, { freq: 1174, dur: 1.1, vol: 0.5 }, sink);
    tone(c, out, t + 0.28, { freq: 587, dur: 1.1, vol: 0.25 }, sink);
  },
  bell(c, t, out, sink) {
    tone(c, out, t, { freq: 660, dur: 1.6, vol: 0.55, decay: 3 }, sink);
    tone(c, out, t, { freq: 1320, dur: 1.2, vol: 0.18 }, sink);
    tone(c, out, t + 0.05, { freq: 990, dur: 1.0, vol: 0.12 }, sink);
  },
  digital(c, t, out, sink) {
    for (let i = 0; i < 3; i++) tone(c, out, t + i * 0.22, { freq: 980, dur: 0.14, type: 'square', vol: 0.35 }, sink);
    for (let i = 0; i < 3; i++) tone(c, out, t + 0.8 + i * 0.22, { freq: 1240, dur: 0.14, type: 'square', vol: 0.3 }, sink);
  },
  soft(c, t, out, sink) {
    [523, 659, 784].forEach((f, i) => tone(c, out, t + i * 0.3, { freq: f, dur: 0.8, vol: 0.3 }, sink));
  },
  arp(c, t, out, sink) {
    [440, 554, 659, 880].forEach((f, i) => tone(c, out, t + i * 0.16, { freq: f, dur: 0.5, type: 'triangle', vol: 0.4 }, sink));
    tone(c, out, t + 0.68, { freq: 880, dur: 0.8, vol: 0.3 }, sink);
  },
  gong(c, t, out, sink) {
    tone(c, out, t, { freq: 196, dur: 2.6, vol: 0.55, decay: 1.6 }, sink);
    tone(c, out, t, { freq: 392, dur: 2.0, vol: 0.2 }, sink);
    tone(c, out, t + 0.02, { freq: 587, dur: 1.4, vol: 0.1 }, sink);
  },
};

export function playSound(name, { volume = 0.8, times = 1, gapSec = 1.6 } = {}) {
  const c = ensureCtx();
  if (!c || !SOUND_BUILDERS[name]) return { stop() {} };
  const build = SOUND_BUILDERS[name];
  const out = c.createGain();               // applies the volume setting
  out.gain.value = Math.max(0, Math.min(1.5, volume));
  out.connect(c.destination);
  const sink = [];
  const now = c.currentTime + 0.02;
  for (let i = 0; i < Math.max(1, times); i++) {
    build(c, now + i * (gapSec + 0.6), out, sink);
  }
  return {
    stop() { sink.forEach(n => { try { n.stop(); } catch { /* already ended */ } }); },
  };
}

/* ---------------- alarm center ---------------- */
export function createAlarmCenter({ bus, logger, getSettings }) {
  let active = null;           // { kind, title, body, actions }
  let snoozeAt = 0;            // timestamp-driven snooze (background-tab safe)
  let snoozeInfo = null;
  let snoozeTimer = null;      // safety net for environments where ticks stop
  let blinkTimer = null;
  const baseTitle = 'RB تایمر — مدیریت زمان';

  function settings() { return (getSettings() || {}).alarm || {}; }

  function ensureUnlocked() { unlockAudio(); }

  function showNotification(title, body, requireInteraction = false) {
    if (!settings().notify) return;
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const n = new Notification(title, {
        body, tag: 'rbtimer-' + kindOf(title), dir: 'rtl', lang: 'fa',
        requireInteraction, silent: true,
      });
      n.onclick = () => { window.focus(); n.close(); };
    } catch { /* notifications unsupported */ }
  }
  function kindOf() { return active?.kind || 'alarm'; }

  function startBlink() {
    stopBlink();
    let flip = false;
    blinkTimer = setInterval(() => {
      flip = !flip;
      document.title = flip ? '🔔 ' + (active?.title || 'آلارم') : baseTitle;
    }, 900);
  }
  function stopBlink() { if (blinkTimer) { clearInterval(blinkTimer); blinkTimer = null; document.title = baseTitle; } }

  function fire(kind, { title, body, sound, repeat = null, requireInteraction = false, overlay = true, actions = null }) {
    const s = settings();
    active = { kind, title, body, actions };
    if (s.enabled) {
      if (masterStop) masterStop.stop();
      masterStop = playSound(sound, { volume: s.volume ?? 0.8, times: repeat ?? s.repeats ?? 2 });
    }
    if (document.hidden || kind === 'end' || kind === 'step') showNotification(title, body, requireInteraction);
    startBlink();
    logger.log('alarm_fired', { meta: { kind, title } });
    if (overlay) bus.emit('alarm:show', { kind, title, body, actions: active.actions });
  }

  function stop() {
    if (!active) return;
    if (masterStop) { masterStop.stop(); masterStop = null; }
    if (snoozeTimer) { clearTimeout(snoozeTimer); snoozeTimer = null; }
    snoozeAt = 0;
    snoozeInfo = null;
    active = null;
    stopBlink();
    logger.log('alarm_stopped', {});
    bus.emit('alarm:clear', {});
  }

  function snooze(min) {
    if (!active) return;
    const m = Math.max(1, Math.round(min || settings().snoozeMin || 5));
    logger.log('alarm_snoozed', { deltaMs: m * 60000, meta: { kind: active.kind } });
    const kind = active.kind, title = active.title, body = active.body, actions = active.actions;
    if (masterStop) { masterStop.stop(); masterStop = null; }
    bus.emit('alarm:clear', {});
    active = null;
    stopBlink();
    if (snoozeTimer) clearTimeout(snoozeTimer);
    // timestamp checked in driverTick() every 250ms — setTimeout timers are
    // throttled to ~1/min in hidden tabs, the tick driver is not
    snoozeAt = Date.now() + m * 60000;
    snoozeInfo = { kind, title, body, actions };
    snoozeTimer = setTimeout(() => driverTick(), m * 60000 + 100);
  }

  /* Called by the runtime tick drivers (worker + window interval) every 250ms,
   * regardless of session state. Background-tab-proof: fires due snoozes and
   * keeps retrying AudioContext.resume() while the tab is hidden. */
  function driverTick() {
    if (snoozeAt && Date.now() >= snoozeAt) {
      const { kind, title, body, actions } = snoozeInfo || {};
      snoozeAt = 0;
      snoozeInfo = null;
      if (snoozeTimer) { clearTimeout(snoozeTimer); snoozeTimer = null; }
      fire(kind, {
        title, body,
        sound: settings()[kind === 'end' ? 'endSound' : kind === 'step' ? 'stepSound' : 'warnSound'],
        overlay: true, actions,
      });
    }
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function test(soundId) {
    playSound(soundId, { volume: settings().volume ?? 0.8, times: 1 });
  }

  async function requestPermission() {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    try { return await Notification.requestPermission(); } catch { return 'denied'; }
  }
  function permission() {
    if (!('Notification' in window)) return 'unsupported';
    return Notification.permission;
  }

  /* event wiring from the engine */
  bus.on('timer:warning', ({ thresholdMs, remainingMs }) => {
    const m = Math.round(thresholdMs / 60000);
    fire('warn', {
      title: `${m} دقیقه مانده`,
      body: remainingMs != null ? `حدود ${m} دقیقه تا پایان این مرحله باقی است.` : '',
      sound: settings().warnSound || 'digital',
      repeat: 1, overlay: false, requireInteraction: false,
    });
    bus.emit('alarm:toast', { text: `⏳ ${m} دقیقه تا پایان`, kind: 'warn' });
  });

  bus.on('timer:stepCompleted', ({ name, auto, kind }) => {
    if (auto) fire('step', {
      title: 'مرحله تمام شد',
      body: `«${name}» به پایان رسید.`,
      sound: settings().stepSound || 'soft',
      overlay: true, requireInteraction: true,
    });
  });

  bus.on('timer:awaiting', ({ nextName }) => {
    fire('step', {
      title: 'در انتظار تأیید شما',
      body: nextName ? `مرحلهٔ بعدی: «${nextName}»` : 'برای ادامه تأیید کنید.',
      sound: settings().stepSound || 'soft',
      overlay: true, requireInteraction: true,
    });
  });

  bus.on('timer:completed', () => {
    fire('end', {
      title: 'جلسه تمام شد!',
      body: 'زمان جلسه به پایان رسید. آفرین!',
      sound: settings().endSound || 'chime',
      overlay: true, requireInteraction: true,
    });
  });

  return { fire, stop, snooze, test, driverTick, ensureUnlocked, requestPermission, permission, audioState: () => (ctx ? ctx.state : 'none'), isActive: () => !!active, getActive: () => active };
}
