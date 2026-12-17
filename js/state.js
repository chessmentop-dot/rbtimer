/* RBTimer — app state: settings, categories, presets, cycles (persisted, subscribable) */
import { createStorage } from './core/store.js';
import { createLogger } from './core/logger.js';
import { EventBus } from './core/util.js';
import { setTimePrefs } from './core/time.js';
import { DEFAULT_SETTINGS, DEFAULT_CATEGORIES, DEFAULT_PRESETS, DEFAULT_CYCLES } from './data/defaults.js';

export const AppBus = new EventBus();
export const storage = createStorage();
export const logger = createLogger(storage);

function clone(x) { return JSON.parse(JSON.stringify(x)); }

export const State = {
  settings: clone(DEFAULT_SETTINGS),
  categories: clone(DEFAULT_CATEGORIES),
  presets: clone(DEFAULT_PRESETS),
  cycles: clone(DEFAULT_CYCLES),
};

function deepMerge(base, patch) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!patch || typeof patch !== 'object') return out;
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

let initialized = false;
export function initState() {
  if (initialized) return;
  const s = storage.read('settings', null);
  State.settings = deepMerge(clone(DEFAULT_SETTINGS), s || {});
  State.categories = storage.read('categories', null) || clone(DEFAULT_CATEGORIES);
  State.presets = storage.read('presets', null) || clone(DEFAULT_PRESETS);
  State.cycles = storage.read('cycles', null) || clone(DEFAULT_CYCLES);
  // backfill ids if missing
  for (const list of [State.categories, State.presets, State.cycles]) {
    for (const it of list) if (!it.id) it.id = 'g-' + Math.random().toString(36).slice(2, 9);
  }
  storage.write('settings', State.settings);
  storage.write('categories', State.categories);
  storage.write('presets', State.presets);
  storage.write('cycles', State.cycles);
  applyTimePrefs();
  initialized = true;
}

export function applyTimePrefs() {
  setTimePrefs(State.settings);
}

export function saveSettings(patch, { silent = false } = {}) {
  State.settings = deepMerge(State.settings, patch);
  storage.write('settings', State.settings);
  applyTimePrefs();
  AppBus.emit('settings:changed', State.settings);
  if (!silent) logger.log('settings_changed', { meta: { keys: Object.keys(patch || {}) } });
}

export function saveCategories(list) {
  State.categories = list;
  storage.write('categories', list);
  AppBus.emit('data:changed', { kind: 'categories' });
}
export function savePresets(list) {
  State.presets = list;
  storage.write('presets', list);
  AppBus.emit('data:changed', { kind: 'presets' });
}
export function saveCycles(list) {
  State.cycles = list;
  storage.write('cycles', list);
  AppBus.emit('data:changed', { kind: 'cycles' });
}

export function categoryById(id) {
  return State.categories.find(c => c.id === id) || null;
}
