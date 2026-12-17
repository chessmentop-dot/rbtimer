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
 *  - visibilitychange catch-up; persist heartbeat + on pagehide */
let worker = null;
try {
  const workerSrc = `let t=null;onmessage=e=>{if(e.data==='start'){if(t)clearInterval(t);t=setInterval(()=>postMessage('tick'),250)}if(e.data==='stop'){clearInterval(t);t=null}};`;
  worker = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })));
  worker.onmessage = () => engine.tick();
} catch { worker = null; }

let winTimer = setInterval(() => engine.tick(), 250);
let persistCount = 0;
export function tickLoop() {
  engine.tick();
  if (++persistCount % 20 === 0) engine.persist(); // ~5s heartbeat
}
clearInterval(winTimer);
winTimer = setInterval(tickLoop, 250);
if (worker) worker.postMessage('start');

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { engine.tick(); AppBus.emit('app:visible', {}); }
});
window.addEventListener('pagehide', () => engine.persist());
window.addEventListener('beforeunload', () => engine.persist());
