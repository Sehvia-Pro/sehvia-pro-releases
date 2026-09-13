const CACHE_NAME = 'sehvia-offline-v314-09';
const APP_FILES = ['./', './index.html?v=314.09', './sehvia-domain.js?v=314.09', './sehvia-recovery.js?v=314.09', './sehvia-invoice-cockpit-core.js?v=314.09', './sehvia-statistics-core.js?v=314.09', './sehvia-statistics-cockpit.js?v=314.09', './sehvia-app.js?v=314.09', './sehvia-diagnostics.js?v=314.09', './sehvia-core.js?v=314.09', './sehvia-core-adapter.js?v=314.09', './sehvia-core-integration.js?v=314.09', './sehvia-stempel.png?v=314.09', './sehvia-unterschrift.png?v=314.09', './sehvia-invoice-logo.png?v=314.09', './sehvia-invoice-footer.png?v=314.09', './sehvia-invoice-qr.png?v=314.09', './sehvia-logo-transparent.png?v=314.09', './sehvia-website-qr.png?v=314.09', './brillenpass-vorderseite.svg?v=314.09', './brillenpass-rueckseite.svg?v=314.09', './manifest.webmanifest', './icon.svg'];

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
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html?v=314.09'))));
});
