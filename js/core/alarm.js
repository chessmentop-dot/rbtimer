/* RBTimer — alarm center: WebAudio-generated sounds, browser notifications,
 * snooze, title-blink. Sounds are synthesized (no audio assets needed).
 * Browser honesty: alarms work while the app is open (any tab state) thanks to a
 * tick worker; firing while the app is fully closed needs push infrastructure and
 * is documented as a limitation, never promised. */

let ctx = null;
let masterStop = null; // current playing stop handle

function ensureCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(c, t0, { freq, dur = 0.5, type = 'sine', vol = 1, decay = 6, sweepTo = null }) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

const SOUND_BUILDERS = {
  chime(c, t) {
    tone(c, t, { freq: 880, dur: 0.9, vol: 0.5 });
    tone(c, t + 0.28, { freq: 1174, dur: 1.1, vol: 0.5 });
    tone(c, t + 0.28, { freq: 587, dur: 1.1, vol: 0.25 });
  },
  bell(c, t) {
    tone(c, t, { freq: 660, dur: 1.6, vol: 0.55, decay: 3 });
    tone(c, t, { freq: 1320, dur: 1.2, vol: 0.18 });
    tone(c, t + 0.05, { freq: 990, dur: 1.0, vol: 0.12 });
  },
  digital(c, t) {
    for (let i = 0; i < 3; i++) tone(c, t + i * 0.22, { freq: 980, dur: 0.14, type: 'square', vol: 0.35 });
    for (let i = 0; i < 3; i++) tone(c, t + 0.8 + i * 0.22, { freq: 1240, dur: 0.14, type: 'square', vol: 0.3 });
  },
  soft(c, t) {
    [523, 659, 784].forEach((f, i) => tone(c, t + i * 0.3, { freq: f, dur: 0.8, vol: 0.3 }));
  },
  arp(c, t) {
    [440, 554, 659, 880].forEach((f, i) => tone(c, t + i * 0.16, { freq: f, dur: 0.5, type: 'triangle', vol: 0.4 }));
    tone(c, t + 0.68, { freq: 880, dur: 0.8, vol: 0.3 });
  },
  gong(c, t) {
    tone(c, t, { freq: 196, dur: 2.6, vol: 0.55, decay: 1.6 });
    tone(c, t, { freq: 392, dur: 2.0, vol: 0.2 });
    tone(c, t + 0.02, { freq: 587, dur: 1.4, vol: 0.1 });
  },
};

export function playSound(name, { volume = 0.8, times = 1, gapSec = 1.6 } = {}) {
  const c = ensureCtx();
  if (!c || !SOUND_BUILDERS[name]) return { stop() {} };
  const build = SOUND_BUILDERS[name];
  let stopped = false;
  const now = c.currentTime + 0.02;
  for (let i = 0; i < Math.max(1, times); i++) {
    if (!stopped) build(c, now + i * (gapSec + 0.6));
  }
  return {
    stop() { stopped = true; },
  };
}

/* ---------------- alarm center ---------------- */
export function createAlarmCenter({ bus, logger, getSettings }) {
  let active = null;           // { kind, title, body }
  let snoozeTimer = null;
  let blinkTimer = null;
  const baseTitle = 'RB تایمر — مدیریت زمان';

  function settings() { return (getSettings() || {}).alarm || {}; }

  function ensureUnlocked() { ensureCtx(); }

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
    snoozeTimer = setTimeout(() => {
      snoozeTimer = null;
      fire(kind, { title, body, sound: settings()[kind === 'end' ? 'endSound' : kind === 'step' ? 'stepSound' : 'warnSound'], overlay: true, actions });
    }, m * 60000);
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

  return { fire, stop, snooze, test, ensureUnlocked, requestPermission, permission, isActive: () => !!active, getActive: () => active };
}
