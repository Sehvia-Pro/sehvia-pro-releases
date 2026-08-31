const CACHE_NAME = 'sehvia-offline-v313-00';
const APP_FILES = ['./', './index.html?v=313.00', './sehvia-domain.js?v=313.00', './sehvia-recovery.js?v=313.00', './sehvia-invoice-cockpit-core.js?v=313.00', './sehvia-statistics-core.js?v=313.00', './sehvia-statistics-cockpit.js?v=313.00', './papierkram-import-data.js?v=313.00', './sehvia-app.js?v=313.00', './sehvia-diagnostics.js?v=313.00', './sehvia-core.js?v=313.00', './sehvia-core-adapter.js?v=313.00', './sehvia-core-integration.js?v=313.00', './sehvia-stempel.png?v=313.00', './sehvia-unterschrift.png?v=313.00', './sehvia-invoice-logo.png?v=313.00', './sehvia-invoice-footer.png?v=313.00', './sehvia-invoice-qr.png?v=313.00', './sehvia-logo-transparent.png?v=313.00', './sehvia-website-qr.png?v=313.00', './brillenpass-vorderseite.svg?v=313.00', './brillenpass-rueckseite.svg?v=313.00', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('sehvia-offline-') && key !== CACHE_NAME).map(key => caches.delete(key))
  )));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html?v=313.00'))));
});
