// Planda's service worker: the app opens instantly, and offline.
//
// - Pages: from the network, falling back to the last copy on this device when the
//   network is down or slow (3 s). Every address in the app is the one page (index.html).
// - Built files (/assets/…, names change when they do): kept, served from here.
// - Other files (icons, fonts, theme.js): from here, refreshed in the background.
// - Your data (GET /api/state): from the network, falling back to the last answer when
//   offline. Saves always go to the network; the app keeps offline edits on the device
//   and saves them when you're back (src/shared/outbox.ts).
// - Signing out clears everything kept here. The calendar feed (/cal/) is never touched.

const VERSION = 'v1';
const PAGES = `planda-pages-${VERSION}`;
const FILES = `planda-files-${VERSION}`;
const DATA = `planda-data-${VERSION}`;
const KEEP = [PAGES, FILES, DATA];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith('planda-') && !KEEP.includes(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

const keepable = (res) => res && res.ok && res.type === 'basic' && !res.redirected;

async function clearAll() {
  for (const name of await caches.keys()) if (name.startsWith('planda-')) await caches.delete(name);
}

/** The network, unless it fails or takes longer than `wait`; then the kept copy. */
async function networkFirst(request, cacheName, wait, key = request) {
  const cache = await caches.open(cacheName);
  const net = fetch(request).then((res) => {
    if (keepable(res)) cache.put(key, res.clone());
    return res;
  });
  if (!wait) {
    try {
      return await net;
    } catch (err) {
      const kept = await cache.match(key);
      if (kept) return kept;
      throw err;
    }
  }
  let timer;
  const slow = new Promise((resolve) => (timer = setTimeout(resolve, wait)));
  try {
    const first = await Promise.race([net, slow]);
    if (first) return first;
    return (await cache.match(key)) || (await net);
  } catch (err) {
    const kept = await cache.match(key);
    if (kept) return kept;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(FILES);
  const kept = await cache.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (keepable(res)) cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(FILES);
  const kept = await cache.match(request);
  const fresh = fetch(request).then((res) => {
    if (keepable(res)) cache.put(request, res.clone());
    return res;
  });
  if (kept) {
    event.waitUntil(fresh.catch(() => {}));
    return kept;
  }
  return fresh;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api/logout') {
    event.waitUntil(clearAll());
    return;
  }
  if (request.method !== 'GET' || url.pathname.startsWith('/cal/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      networkFirst(request, PAGES, 3000, new Request(`${url.origin}/`)).catch(
        () =>
          new Response(
            '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Offline</title><body style="font:17px system-ui;padding:40px;text-align:center"><h1>You’re offline</h1><p>Open Planda once while online and it’ll work offline after that.</p>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          ),
      ),
    );
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/state') event.respondWith(networkFirst(request, DATA, 0));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request, event));
});
