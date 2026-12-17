/* RBTimer service worker — offline-first app shell.
 * Data lives in localStorage (not handled here). Version bump invalidates the cache. */
const VERSION = 'rbtimer-v1.0.4';
const PRECACHE = [
  './',
  'index.html',
  'css/styles.css',
  'manifest.webmanifest',
  'js/main.js',
  'js/runtime.js',
  'js/state.js',
  'js/i18n.js',
  'js/core/util.js',
  'js/core/time.js',
  'js/core/store.js',
  'js/core/logger.js',
  'js/core/engine.js',
  'js/core/analytics.js',
  'js/core/alarm.js',
  'js/data/defaults.js',
  'js/ui/icons.js',
  'js/ui/components.js',
  'js/ui/charts.js',
  'js/ui/shell.js',
  'js/ui/views/home.js',
  'js/ui/views/cycles.js',
  'js/ui/views/dashboard.js',
  'js/ui/views/analytics.js',
  'js/ui/views/history.js',
  'js/ui/views/settings.js',
  'assets/fonts/Vazirmatn-Regular.woff2',
  'assets/fonts/Vazirmatn-Medium.woff2',
  'assets/fonts/Vazirmatn-SemiBold.woff2',
  'assets/fonts/Vazirmatn-Bold.woff2',
  'assets/fonts/Vazirmatn-ExtraBold.woff2',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-192.png',
  'assets/icons/icon-maskable-512.png',
  'assets/icons/favicon.svg',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;

  // SPA navigation: network first, fall back to cached shell (offline)
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then(res => {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put('index.html', copy));
          return res;
        })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  // static assets: stale-while-revalidate
  e.respondWith(
    caches.match(e.request).then(cached => {
      const fetcher = fetch(e.request).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(e.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || fetcher;
    })
  );
});
