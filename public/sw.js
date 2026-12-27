// AgriRéseau — service worker PWA.
// HTML, CSS, JS et manifest : network-first afin qu'une PWA installée
// affiche immédiatement la dernière version déployée, avec repli cache
// hors ligne (même correction que le site orionexa.net, cache v4).
// Images : stale-while-revalidate.
// Les appels API (/api/*, auth, espace commercial, compteurs) et les
// ressources externes ne sont JAMAIS mis en cache.
// v3 (27 déc. 2026) : remplace le cache-first v2 qui servait l'ancien
// app.js/style.css indéfiniment tant que le nom du cache n'était pas
// changé à la main à chaque correction.
const CACHE_NAME = 'agrireseau-v3';
const ASSET_VERSION = '20261227-3';
// Code indispensable au repli hors ligne : le précache doit réussir.
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/app.js',
  '/commercial-ui.js',
  '/reference-data.js',
  '/style.css',
  '/manifest.webmanifest'
];
// Icônes : précache au mieux, un échec ne doit pas bloquer l'installation
// du nouveau service worker (sinon l'ancien resterait en place).
const OPTIONAL_ASSETS = [
  '/icon-192.png',
  '/icon-512.png'
];

function versionedUrl(path) {
  const url = new URL(path, self.location.origin);
  url.searchParams.set('v', ASSET_VERSION);
  return url.href;
}

async function precacheFresh(cache) {
  await Promise.all(CORE_ASSETS.map(async (path) => {
    // La requête versionnée + cache:'reload' empêche l'ancien service
    // worker (cache-first v2, correspondance sans ignoreSearch) de
    // recopier son ancien HTML/CSS/JS dans le nouveau cache.
    const response = await fetch(versionedUrl(path), { cache: 'reload' });
    if (!response.ok) throw new Error(`Precache failed: ${path} ${response.status}`);
    await cache.put(path, response);
  }));
  await Promise.all(OPTIONAL_ASSETS.map(async (path) => {
    try {
      const response = await fetch(versionedUrl(path), { cache: 'reload' });
      if (response.ok) await cache.put(path, response);
    } catch (error) { /* icône absente : repli hors ligne sans icône */ }
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(precacheFresh)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

function isCodeAsset(url, request) {
  return request.mode === 'navigate'
    || url.pathname === '/'
    || url.pathname === '/manifest.webmanifest'
    || /\.(?:css|js|webmanifest|html)$/i.test(url.pathname);
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok) {
      const canonical = new URL(request.url);
      canonical.searchParams.delete('v');
      await cache.put(canonical.href, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request, { ignoreSearch: true })
      || (request.mode === 'navigate'
        ? (await caches.match('/index.html')) || (await caches.match('/'))
        : null);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // API et ressources externes : laisser passer, sans cache. Les données
  // (auth, compteurs honnêtes, espace commercial) viennent toujours du
  // réseau, jamais d'une copie figée.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (url.origin !== self.location.origin) return;

  if (isCodeAsset(url, request)) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Images et autres statiques : cache immédiat + revalidation.
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request).then(async (response) => {
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
