/* RBTimer — runtime singletons: engine, alarm, tick drivers. Imported by all views. */
import { AppBus, storage, logger, State, initState } from './state.js';
import { createTimerEngine } from './core/engine.js';
import { createAlarmCenter } from './core/alarm.js';

initState(); // idempotent

export const engine = createTimerEngine({
  storage, logger, bus: AppBus,
  now: () => Date.now(),
  getSettings: () => State.settings,
});
engine.restore();

export const alarm = createAlarmCenter({
  bus: AppBus, logger,
  getSettings: () => State.settings,
});

/* keep-accurate tick drivers:
 *  - window interval (visible tab, 250ms)
 *  - dedicated worker (keeps ticking when the tab is hidden / throttled)
 *  - visibilitychange catch-up; persist heartbeat + on pagehide
 * The worker keeps working in hidden tabs; the window interval is the fallback
 * (e.g. file:// where Chrome blocks blob workers). */
let worker = null;
try {
  const workerSrc = `let t=null;onmessage=e=>{if(e.data==='start'){if(t)clearInterval(t);t=setInterval(()=>postMessage('tick'),250)}if(e.data==='stop'){clearInterval(t);t=null}};`;
  worker = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })));
  worker.onmessage = () => { engine.tick(); alarm.driverTick?.(); };
} catch { worker = null; }

/* tiny debug/verification probe (used by tests & console) */
window.__RB = { engine, alarm, bus: AppBus, workerOk: !!worker, tickCount: 0 };

let persistCount = 0;
export function tickLoop() {
  window.__RB.tickCount++;
  engine.tick();
  alarm.driverTick?.();          // snooze deadlines + audio resume retries
  if (++persistCount % 20 === 0) engine.persist(); // ~5s heartbeat
}
setInterval(tickLoop, 250);
if (worker) worker.postMessage('start');

/* Unlock the AudioContext on ANY early interaction (sticky activation): after
 * this, alarms can start playing even while the tab is hidden. */
const audioUnlock = () => alarm.ensureUnlocked();
['pointerdown', 'keydown', 'touchstart'].forEach(ev =>
  document.addEventListener(ev, audioUnlock, { capture: true, passive: true }));

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { engine.tick(); alarm.ensureUnlocked(); AppBus.emit('app:visible', {}); }
});
window.addEventListener('pagehide', () => engine.persist());
window.addEventListener('beforeunload', () => engine.persist());
