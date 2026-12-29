// Pocketly PWA Service Worker
const CACHE_NAME = 'pocketly-pwa-v2';
// Mascot assets (the Lottie JSON is ~2.7MB) get their own cache-first
// cache so repeat visits don't re-download or revalidate them. Bump
// this version whenever the mascot file changes; the activate handler
// below deletes the previous mascot cache.
const MASCOT_CACHE = 'pocketly-mascot-v22';
// Custom navigation SVG icons get their own cache-first cache.
// Bump this version whenever any icon in /icons/ changes.
const ICONS_CACHE = 'pocketly-icons-v2';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== MASCOT_CACHE && key !== ICONS_CACHE) {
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
  if (url.origin === self.location.origin && url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.open(ICONS_CACHE).then((cache) =>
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

// Web Push: show notifications sent by /api/cron/notifications.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }

  const title = data.title || 'Pocketly';
  const options = {
    body: data.body || '',
    icon: data.icon || '/mascot/pocky-192.png',
    badge: data.badge || '/mascot/pocky-badge-96.png',
    image: data.image,
    tag: data.tag,
    data: { url: data.url || '/dashboard' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Tap on a notification: focus an existing tab on that route, or open one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/dashboard';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          try {
            if (new URL(client.url).pathname === targetUrl && 'focus' in client) {
              return client.focus();
            }
          } catch {
            // Ignore malformed client URLs.
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});
