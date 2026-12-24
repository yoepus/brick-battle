/* Brick Battle service worker (written by dev/sync.mjs; do not edit public/sw.js by hand).
 *
 * Purpose: the game opens and plays with NO network (a flight, a car, a cabin).
 *  - On install every file of the game (page, styles, scripts, the brick pictures, icons) is stored on the device.
 *  - A request for one of those files goes to the network first, so a refresh always shows the newest version when
 *    there is a connection; if the network does not answer within 4 s, or there is none, the stored copy is used.
 *  - /api/... is never touched: accounts, saves and online play need the real server. With no network the page
 *    sees that and runs on the device's own storage (which holds a copy of the signed-in player's things).
 */
const VERSION = '__VERSION__';
const CACHE = 'bb-' + VERSION;
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    // one by one, so a single missing file cannot stop the rest from being stored
    await Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'reload' })).catch(() => null)));
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('bb-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? './' : req;   // any way of opening the game is the one page
    const stored = () => cache.match(key, { ignoreSearch: true });
    try {
      const fresh = await Promise.race([
        fetch(req),
        new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))
      ]);
      if (fresh && fresh.ok && fresh.type === 'basic') cache.put(key, fresh.clone()).catch(() => {});
      else if (fresh && fresh.status >= 500) { const s = await stored(); if (s) return s; }
      return fresh;
    } catch (err) {
      const s = await stored();
      if (s) return s;
      throw err;
    }
  })());
});
