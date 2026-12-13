// Pocketly PWA Service Worker
const CACHE_NAME = 'pocketly-pwa-v2';
// Mascot assets (the Lottie JSON is ~2.7MB) get their own cache-first
// cache so repeat visits don't re-download or revalidate them. Bump
// this version whenever the mascot file changes; the activate handler
// below deletes the previous mascot cache.
const MASCOT_CACHE = 'pocketly-mascot-v13';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== MASCOT_CACHE) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith('/mascot/')) {
    // Cache-first for mascot assets: serve from cache when present,
    // otherwise fetch once and store for subsequent visits.
    event.respondWith(
      caches.open(MASCOT_CACHE).then((cache) =>
        cache.match(event.request).then((hit) => {
          if (hit) return hit;
          return fetch(event.request).then((res) => {
            if (res.ok) cache.put(event.request, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  event.respondWith(
    fetch(event.request).catch(() => {
      return caches.match(event.request);
    })
  );
});
