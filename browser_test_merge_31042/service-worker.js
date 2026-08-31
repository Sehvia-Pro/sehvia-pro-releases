const CACHE_NAME = 'sehvia-offline-v312-01';
const APP_FILES = ['./', './index.html?v=312.01', './sehvia-domain.js?v=312.01', './sehvia-recovery.js?v=312.01', './sehvia-invoice-cockpit-core.js?v=312.01', './sehvia-statistics-core.js?v=312.01', './sehvia-statistics-cockpit.js?v=312.01', './papierkram-import-data.js?v=312.01', './sehvia-app.js?v=312.01', './sehvia-core.js?v=312.01', './sehvia-core-adapter.js?v=312.01', './sehvia-core-integration.js?v=312.01', './sehvia-stempel.png?v=312.01', './sehvia-unterschrift.png?v=312.01', './sehvia-invoice-logo.png?v=312.01', './sehvia-invoice-footer.png?v=312.01', './sehvia-invoice-qr.png?v=312.01', './sehvia-logo-transparent.png?v=312.01', './sehvia-website-qr.png?v=312.01', './brillenpass-vorderseite.svg?v=312.01', './brillenpass-rueckseite.svg?v=312.01', './manifest.webmanifest', './icon.svg'];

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
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html?v=312.01'))));
});
