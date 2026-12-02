const CACHE_NAME = 'sehvia-offline-v314-119';
const APP_FILES = ['./', './index.html?v=314.119', './sehvia-domain.js?v=314.119', './sehvia-recovery.js?v=314.119', './sehvia-invoice-cockpit-core.js?v=314.119', './sehvia-commerce-core.js?v=314.119', './sehvia-statistics-core.js?v=314.119', './sehvia-statistics-cockpit.js?v=314.119', './sehvia-storage-service.js?v=314.119', './sehvia-app.js?v=314.119', './sehvia-employees.js?v=314.119', './sehvia-multi-glasses.js?v=314.119', './sehvia-diagnostics.js?v=314.119', './papierkram-live.js?v=314.119', './sehvia-full-backup.js?v=314.119', './sehvia-glass-availability.js?v=314.119', './sehvia-ux-shell.js?v=314.119', './sehvia-white-label.js?v=314.119', './sehvia-accounting-bridge.js?v=314.119', './sehvia-license.js?v=314.119', './sehvia-deployment.js?v=314.119', './sehvia-app-update.js?v=314.119', './sehvia-demo.js?v=314.119', './sehvia-privacy.js?v=314.119', './sehvia-frames.js?v=314.119', './sehvia-gkv.js?v=314.119', './sehvia-customer-import.js?v=314.119', './sehvia-cl-followup.js?v=314.119', './sehvia-tablet-performance.js?v=314.119', './sehvia-core.js?v=314.119', './sehvia-core-adapter.js?v=314.119', './sehvia-core-integration.js?v=314.119', './sehvia-stempel.png?v=314.119', './sehvia-unterschrift.png?v=314.119', './sehvia-invoice-logo.png?v=314.119', './sehvia-invoice-footer.png?v=314.119', './sehvia-invoice-qr.png?v=314.119', './sehvia-logo-transparent.png?v=314.119', './sehvia-website-qr.png?v=314.119', './brillenpass-vorderseite.svg?v=314.119', './brillenpass-rueckseite.svg?v=314.119', './manifest.webmanifest', './favicon.ico', './icon-192.png', './icon-512.png', './assets/pv-workplace.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('sehvia-offline-') && key !== CACHE_NAME).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html?v=314.119'))));
});
