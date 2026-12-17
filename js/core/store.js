/* RBTimer — persistence layer: namespaced, versioned, export/import, quota-aware */

export const STORAGE_PREFIX = 'rbtimer.v1.';
export const ALL_KEYS = ['settings', 'categories', 'presets', 'cycles', 'sessions', 'events', 'runtime', 'meta'];
export const SCHEMA_VERSION = 1;

export class MemoryAdapter {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

function detectAdapter() {
  try {
    if (typeof localStorage !== 'undefined') { localStorage.setItem(STORAGE_PREFIX + '__t', '1'); localStorage.removeItem(STORAGE_PREFIX + '__t'); return localStorage; }
  } catch { /* fallthrough */ }
  return new MemoryAdapter();
}

export function createStorage(adapter) {
  const a = adapter || detectAdapter();
  let quotaWarned = false;
  const key = k => STORAGE_PREFIX + k;

  function read(k, fallback = null) {
    try {
      const raw = a.getItem(key(k));
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      console.error('[store] read failed:', k, e);
      return fallback;
    }
  }

  function write(k, v) {
    try {
      a.setItem(key(k), JSON.stringify(v));
      return true;
    } catch (e) {
      console.error('[store] write failed:', k, e);
      if (!quotaWarned && typeof document !== 'undefined') {
        quotaWarned = true;
        document.dispatchEvent(new CustomEvent('rbtimer:quota'));
      }
      return false;
    }
  }

  function remove(k) { try { a.removeItem(key(k)); } catch { /* ignore */ } }

  function clearAll() { for (const k of ALL_KEYS) remove(k); }

  function exportAll() {
    const data = {};
    for (const k of ALL_KEYS) data[k] = read(k, k === 'events' ? [] : null);
    return { app: 'rbtimer', schema: SCHEMA_VERSION, exportedAt: Date.now(), data };
  }

  /** import a backup object. mode: 'replace' | 'merge'. Returns summary. */
  function importAll(obj, mode = 'replace') {
    if (!obj || obj.app !== 'rbtimer' || !obj.data) throw new Error('invalid_backup');
    const d = obj.data;
    const counts = { sessions: 0, events: 0, cycles: 0, presets: 0, categories: 0 };

    if (mode === 'replace') {
      clearAll();
      for (const k of ALL_KEYS) if (d[k] !== undefined && d[k] !== null) write(k, d[k]);
      for (const k of ['sessions', 'events', 'cycles', 'presets', 'categories']) counts[k] = Array.isArray(d[k]) ? d[k].length : 0;
      return counts;
    }

    // merge — dedupe by id, keep newest
    const byId = (list) => { const m = new Map(); for (const it of list || []) if (it && it.id) m.set(it.id, it); return m; };
    const mergeList = (curKey, incKey, newer) => {
      const cur = byId(read(curKey, []));
      for (const it of byId(d[incKey] || []).values()) {
        const old = cur.get(it.id);
        if (!old || newer(it, old)) cur.set(it.id, it);
      }
      const out = [...cur.values()];
      write(curKey, out);
      return out.length;
    };
    counts.sessions = mergeList('sessions', 'sessions', (n, o) => (n.updatedAt ?? n.endedAt ?? 0) > (o.updatedAt ?? o.endedAt ?? 0));
    counts.events = mergeList('events', 'events', (n, o) => (n.t ?? 0) > (o.t ?? 0));
    counts.cycles = mergeList('cycles', 'cycles', (n, o) => (n.updatedAt ?? 0) > (o.updatedAt ?? 0));
    counts.presets = mergeList('presets', 'presets', (n, o) => (n.updatedAt ?? 0) > (o.updatedAt ?? 0));
    counts.categories = mergeList('categories', 'categories', (n, o) => (n.updatedAt ?? 0) > (o.updatedAt ?? 0));
    if (d.settings) {
      const cur = read('settings', {}) || {};
      write('settings', { ...cur, ...d.settings, alarm: { ...(cur.alarm || {}), ...(d.settings.alarm || {}) }, goals: { ...(cur.goals || {}), ...(d.settings.goals || {}) } });
    }
    return counts;
  }

  function usageBytes() {
    let bytes = 0;
    for (const k of ALL_KEYS) { const raw = a.getItem(key(k)); if (raw) bytes += raw.length * 2; }
    return bytes;
  }

  return { read, write, remove, clearAll, exportAll, importAll, usageBytes, adapter: a };
}
