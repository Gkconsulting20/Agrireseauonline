// AgriRéseau — service worker PWA
// network-first pour les navigations, cache-first pour les statics même origine.
// Les appels API (/api/*) et les ressources externes ne sont JAMAIS mis en cache.
// v2 (20 déc. 2026) : correctif déconnexion espace commercial — sans ce
// changement de nom, le cache-first servait l'ancien app.js indéfiniment.
const CACHE = 'agrireseau-v2';
const CORE = [
  '/',
  '/index.html',
  '/app.js',
  '/commercial-ui.js',
  '/reference-data.js',
  '/style.css',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/assets/logo.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // API et ressources externes : laisser passer, sans cache.
  if (url.pathname.startsWith('/api/') || url.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return res;
      });
    })
  );
});
