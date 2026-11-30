const CACHE_NAME = 'sehvia-offline-v314-103';
const APP_FILES = ['./', './index.html?v=314.103', './sehvia-domain.js?v=314.103', './sehvia-recovery.js?v=314.103', './sehvia-invoice-cockpit-core.js?v=314.103', './sehvia-commerce-core.js?v=314.103', './sehvia-statistics-core.js?v=314.103', './sehvia-statistics-cockpit.js?v=314.103', './sehvia-storage-service.js?v=314.103', './sehvia-app.js?v=314.103', './sehvia-employees.js?v=314.103', './sehvia-multi-glasses.js?v=314.103', './sehvia-diagnostics.js?v=314.103', './papierkram-live.js?v=314.103', './sehvia-full-backup.js?v=314.103', './sehvia-glass-availability.js?v=314.103', './sehvia-ux-shell.js?v=314.103', './sehvia-white-label.js?v=314.103', './sehvia-license.js?v=314.103', './sehvia-deployment.js?v=314.103', './sehvia-app-update.js?v=314.103', './sehvia-demo.js?v=314.103', './sehvia-privacy.js?v=314.103', './sehvia-frames.js?v=314.103', './sehvia-gkv.js?v=314.103', './sehvia-customer-import.js?v=314.103', './sehvia-cl-followup.js?v=314.103', './sehvia-tablet-performance.js?v=314.103', './sehvia-core.js?v=314.103', './sehvia-core-adapter.js?v=314.103', './sehvia-core-integration.js?v=314.103', './sehvia-stempel.png?v=314.103', './sehvia-unterschrift.png?v=314.103', './sehvia-invoice-logo.png?v=314.103', './sehvia-invoice-footer.png?v=314.103', './sehvia-invoice-qr.png?v=314.103', './sehvia-logo-transparent.png?v=314.103', './sehvia-website-qr.png?v=314.103', './brillenpass-vorderseite.svg?v=314.103', './brillenpass-rueckseite.svg?v=314.103', './manifest.webmanifest', './favicon.ico', './icon-192.png', './icon-512.png', './assets/pv-workplace.png'];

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
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html?v=314.103'))));
});
