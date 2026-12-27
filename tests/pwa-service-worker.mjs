// PWA AgriRéseau : cache v3 network-first (HTML/CSS/JS/manifest), repli
// hors ligne, anciens caches supprimés, API jamais en cache, enregistrement
// avec updateViaCache 'none' + registration.update() + reload unique.
// Service worker exécuté dans un faux environnement (caches/fetch simulés),
// aucun réseau, aucune production.
// Run: node tests/pwa-service-worker.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const swSource = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
const index = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const workerJs = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));

// ---------- Faux environnement service worker ----------
const ORIGIN = 'https://agrireseau.online';
let online = true;
let serverBodies = {}; // pathname -> body (200) ; absent -> 404
const fetchCalls = [];

async function fakeFetch(input, options = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
  fetchCalls.push({ pathname: url.pathname, search: url.search, cache: options.cache });
  if (!online) throw new TypeError('offline');
  if (!(url.pathname in serverBodies)) return new Response('not found', { status: 404 });
  return new Response(serverBodies[url.pathname], { status: 200 });
}

function keyOf(key) {
  const raw = typeof key === 'string' ? key : key.url;
  return new URL(raw, ORIGIN).href;
}
class FakeCache {
  constructor() { this.store = new Map(); }
  async put(key, response) { this.store.set(keyOf(key), { status: response.status, body: await response.text() }); }
  async match(key, options = {}) {
    const wanted = new URL(keyOf(key));
    for (const [href, entry] of this.store) {
      const candidate = new URL(href);
      if (options.ignoreSearch ? candidate.pathname === wanted.pathname : href === wanted.href) {
        return new Response(entry.body, { status: entry.status });
      }
    }
    return undefined;
  }
}
const cacheStores = new Map();
const fakeCaches = {
  async open(name) {
    if (!cacheStores.has(name)) cacheStores.set(name, new FakeCache());
    return cacheStores.get(name);
  },
  async keys() { return [...cacheStores.keys()]; },
  async delete(name) { return cacheStores.delete(name); },
  async match(key, options) {
    for (const cache of cacheStores.values()) {
      const hit = await cache.match(key, options);
      if (hit) return hit;
    }
    return undefined;
  },
};

const listeners = {};
let skipWaitingCalled = false;
let claimCalled = false;
const sandbox = {
  console, URL, Response, Promise, Error, TypeError,
  fetch: fakeFetch,
  caches: fakeCaches,
  self: {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: async () => { skipWaitingCalled = true; },
    clients: { claim: async () => { claimCalled = true; } },
  },
};
vm.createContext(sandbox);
vm.runInContext(swSource, sandbox);
assert.ok(listeners.install && listeners.activate && listeners.fetch, 'listeners install/activate/fetch');

async function dispatch(type, request) {
  const event = {
    request,
    _waited: null, _responded: null,
    waitUntil(p) { this._waited = p; },
    respondWith(p) { this._responded = p; },
  };
  listeners[type](event);
  return event;
}
const req = (path, mode = 'cors', method = 'GET') => ({ url: ORIGIN + path, mode, method });

// Ancien cache v2 avec un app.js périmé, comme sur une PWA installée.
const oldCache = await fakeCaches.open('agrireseau-v2');
await oldCache.put('/app.js', new Response('ANCIEN APP.JS'));
await oldCache.put('/index.html', new Response('ANCIEN INDEX'));
await fakeCaches.open('autre-cache');

// ---------- Install : précache frais versionné, icône 404 tolérée ----------
serverBodies = {
  '/': 'INDEX V3', '/index.html': 'INDEX V3', '/app.js': 'APP V3',
  '/commercial-ui.js': 'COMMERCIAL V3', '/reference-data.js': 'REFS V3',
  '/style.css': 'CSS V3', '/manifest.webmanifest': '{"name":"AgriRéseau"}',
  '/icon-192.png': 'ICON192',
  // /icon-512.png absent -> 404, ne doit pas bloquer l'installation
};
fetchCalls.length = 0;
let event = await dispatch('install');
await event._waited;
assert.equal(skipWaitingCalled, true, 'skipWaiting après précache');
assert.ok(fetchCalls.length >= 7, 'précache effectué');
assert.ok(fetchCalls.every(c => c.search === '?v=20261227-3' && c.cache === 'reload'),
  'précache versionné + cache reload (contourne le cache-first v2)');
const v3 = cacheStores.get('agrireseau-v3');
assert.ok(v3, 'cache agrireseau-v3 créé');
assert.equal(await (await v3.match('/app.js')).text(), 'APP V3', 'nouveau app.js précaché, pas l\'ancien');

// ---------- Activate : anciens caches supprimés, clients.claim ----------
event = await dispatch('activate');
await event._waited;
assert.deepEqual(await fakeCaches.keys(), ['agrireseau-v3'], 'v2 et autres caches supprimés');
assert.equal(claimCalled, true, 'clients.claim');

// ---------- Network-first : le réseau gagne sur le cache ----------
serverBodies['/app.js'] = 'APP V3.1';
event = await dispatch('fetch', req('/app.js?v=20261227-3', 'script'));
assert.equal(await (await event._responded).text(), 'APP V3.1', 'app.js frais servi malgré le cache');
assert.equal(await (await v3.match('/app.js')).text(), 'APP V3.1', 'cache mis à jour sous l\'URL canonique');

serverBodies['/style.css'] = 'CSS V3.1';
event = await dispatch('fetch', req('/style.css?v=20261227-3', 'style'));
assert.equal(await (await event._responded).text(), 'CSS V3.1', 'style.css frais servi');

serverBodies['/manifest.webmanifest'] = '{"name":"AgriRéseau v3.1"}';
event = await dispatch('fetch', req('/manifest.webmanifest'));
assert.match(await (await event._responded).text(), /v3\.1/, 'manifest frais servi');

serverBodies['/'] = 'INDEX V3.1';
serverBodies['/commercial'] = 'INDEX V3.1'; // SPA : le serveur renvoie index.html
event = await dispatch('fetch', req('/commercial', 'navigate'));
assert.equal(await (await event._responded).text(), 'INDEX V3.1', 'navigation /commercial fraîche (SPA)');

// ---------- Repli hors ligne ----------
online = false;
event = await dispatch('fetch', req('/style.css?v=20261227-3', 'style'));
assert.equal(await (await event._responded).text(), 'CSS V3.1', 'CSS depuis le cache hors ligne');
event = await dispatch('fetch', req('/commercial', 'navigate'));
assert.match(await (await event._responded).text(), /INDEX V3/, 'navigation hors ligne -> index en cache');
online = true;

// ---------- API / externe / non-GET : jamais interceptés, jamais en cache ----------
for (const [path, mode, method] of [
  ['/api/platform/stats', 'cors', 'GET'],
  ['/api/auth/me', 'cors', 'GET'],
  ['/api/commercial/stats', 'cors', 'GET'],
  ['/api/auth/login', 'cors', 'POST'],
  ['/app.js', 'script', 'POST'],
]) {
  event = await dispatch('fetch', req(path, mode, method));
  assert.equal(event._responded, null, `${method} ${path} laissé au réseau sans cache`);
}
event = await dispatch('fetch', { url: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', mode: 'script', method: 'GET' });
assert.equal(event._responded, null, 'ressource externe laissée au réseau');
for (const href of v3.store.keys()) {
  assert.ok(!new URL(href).pathname.startsWith('/api/'), `aucune API en cache (${href})`);
}

// ---------- Enregistrement (index.html) et cohérence des versions ----------
assert.match(index, /register\('\/sw\.js', \{ updateViaCache: 'none' \}\)/, 'updateViaCache none');
assert.match(index, /registration\.update\(\)/, 'registration.update()');
assert.match(index, /controllerchange/, 'reload sur controllerchange');
assert.match(index, /agrireseau-sw-reloaded.*20261227-3/s, 'verrou anti-boucle par version (sessionStorage)');
assert.match(index, /style\.css\?v=20261227-3/, 'style.css versionné');
assert.match(index, /app\.js\?v=20261227-3/, 'app.js versionné');
assert.match(appJs, /commercial-ui\.js\?v=20261227-3/, 'import commercial-ui versionné');
assert.match(appJs, /reference-data\.js\?v=20261227-3/, 'import reference-data versionné');
assert.doesNotMatch(appJs, /serviceWorker\.register/, 'un seul enregistrement (index.html, indépendant d\'app.js)');
assert.match(swSource, /agrireseau-v3/, 'cache versionné v3');
assert.match(index, /Coopératives référencées/, 'compteur honnête inchangé');
assert.equal(manifest.scope, '/');
assert.equal(manifest.start_url, '/');
assert.ok(manifest.icons.length >= 2, 'icônes manifest');

// ---------- Worker : proxy API intact, code en no-cache ----------
assert.match(workerJs, /agrireseau-pro\.onrender\.com/, 'proxy Render conservé');
assert.match(workerJs, /startsWith\("\/api\/"\)/, 'route /api/* conservée');
assert.match(workerJs, /Cache-Control", "no-cache"/, 'HTML/CSS/JS/manifest/SW en no-cache côté Worker');

// Worker exécuté : en-têtes no-cache sur le code, proxy API inchangé.
const worker = (await import('../worker.js')).default;
const assetsEnv = { ASSETS: { fetch: async () => new Response('asset', { status: 200, headers: { 'Cache-Control': 'public, max-age=86400' } }) } };
for (const path of ['/', '/index.html', '/sw.js', '/app.js', '/style.css', '/manifest.webmanifest']) {
  const res = await worker.fetch(new Request(ORIGIN + path), assetsEnv, {});
  assert.equal(res.headers.get('Cache-Control'), 'no-cache', `Worker no-cache ${path}`);
}
const iconRes = await worker.fetch(new Request(ORIGIN + '/icon-192.png'), assetsEnv, {});
assert.equal(iconRes.headers.get('Cache-Control'), 'public, max-age=86400', 'icônes non forcées en no-cache');
const realFetch = globalThis.fetch;
let upstreamUrl = null;
globalThis.fetch = async (url) => { upstreamUrl = String(url); return new Response('{"ok":true}', { status: 200, headers: { 'Set-Cookie': 'sid=x' } }); };
try {
  const apiRes = await worker.fetch(new Request(ORIGIN + '/api/auth/me'), assetsEnv, {});
  assert.match(upstreamUrl, /agrireseau-pro\.onrender\.com\/api\/auth\/me/, 'API proxifiée vers Render');
  assert.equal(apiRes.headers.get('Set-Cookie'), 'sid=x', 'cookies de session transmis');
  assert.notEqual(apiRes.headers.get('Cache-Control'), 'no-cache', 'en-têtes API non réécrits par le Worker');
} finally { globalThis.fetch = realFetch; }

// Worker : repli SPA (/commercial) et run_worker_first.
const spaEnv = { ASSETS: { fetch: async (input) => {
  const path = new URL(typeof input === 'string' ? input : input.url).pathname;
  return new Response('INDEX SPA', { status: 200, headers: { 'Content-Type': 'text/html' } }); // repli SPA d'ASSETS, même pour un .png absent
} } };
const commercialRes = await worker.fetch(new Request(ORIGIN + '/commercial'), spaEnv, {});
assert.equal(commercialRes.status, 200, '/commercial servi en 200 par le Worker (SPA)');
assert.equal(await commercialRes.text(), 'INDEX SPA', '/commercial reçoit index.html à la même adresse');
assert.equal(commercialRes.headers.get('Cache-Control'), 'no-cache', 'HTML SPA en no-cache');
const missingPng = await worker.fetch(new Request(ORIGIN + '/absent.png'), spaEnv, {});
assert.equal(missingPng.status, 404, 'fichier absent reste 404, pas de repli SPA');
const throwingEnv = { ASSETS: { fetch: async (input) => {
  const path = new URL(typeof input === 'string' ? input : input.url).pathname;
  if (path !== '/') throw new Error('assets boom');
  return new Response('INDEX SPA', { status: 200 });
} } };
const fallbackRes = await worker.fetch(new Request(ORIGIN + '/commercial'), throwingEnv, {});
assert.equal(fallbackRes.status, 200, 'ASSETS en erreur -> repli index, pas de 500');
const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
assert.match(wrangler, /"binding": "ASSETS"/, 'liaison ASSETS déclarée (sinon env.ASSETS absent)');
assert.match(wrangler, /"run_worker_first": true/, 'Worker invoqué avant les assets (en-têtes + SPA)');
assert.match(wrangler, /"name": "agrireseauonline"/, 'Worker agrireseauonline');

console.log('PWA service worker: OK (v3 network-first, repli offline, API jamais en cache, reload unique)');
