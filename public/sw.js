/* Brick Battle service worker (written by dev/sync.mjs; do not edit public/sw.js by hand).
 *
 * Purpose: the game opens and plays with NO network (a flight, a car, a cabin).
 *  - On install every file of the game (page, styles, scripts, the brick pictures, icons) is stored on the device.
 *  - A request for one of those files goes to the network first, so a refresh always shows the newest version when
 *    there is a connection; if the network does not answer within 4 s, or there is none, the stored copy is used.
 *  - /api/... is never touched: accounts, saves and online play need the real server. With no network the page
 *    sees that and runs on the device's own storage (which holds a copy of the signed-in player's things).
 */
const VERSION = 'ffd301b6fa6d';
const CACHE = 'bb-' + VERSION;
const FILES = ["./","css/app.css","icons/app-512.png","icons/app.svg","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-32.png","icons/icon-512.png","icons/icon.svg","js/account.js","js/app.js","js/cutout.js","js/figure.js","js/library.js","js/maths.js","js/missions.js","js/net.js","js/online.js","js/sound.js","js/speech.js","js/store.js","js/tutor.js","js/vehicles.js","js/vendor/NOTICE.txt","js/vendor/jsQR-LICENSE.txt","js/vendor/jsQR.js","js/vendor/qrcode.js","js/words.js","lib/30862.png","lib/30863.png","lib/30864.png","lib/30865.png","lib/30866.png","lib/30867.png","lib/30868.png","lib/30869.png","lib/30870.png","lib/30871.png","lib/30872.png","lib/30873.png","lib/30874.png","lib/30875.png","lib/30876.png","lib/30877.png","lib/30878.png","lib/30879.png","lib/30880.png","lib/30881.png","lib/30882.png","lib/30883.png","lib/30884.png","lib/30885.png","lib/30886.png","lib/30887.png","lib/30888.png","lib/30889.png","lib/30890.png","lib/30891.png","lib/30892.png","lib/30893.png","lib/30894.png","lib/30895.png","lib/30896.png","lib/30897.png","lib/30898.png","lib/30899.png","lib/30900.png","lib/30901.png","lib/30902.png","lib/30904.png","lib/30906.png","lib/30907b.png","lib/30907h.png","lib/30908.png","lib/30909.png","lib/30910.png","lib/30912b.png","lib/30912h.png","lib/30913.png","lib/30917b.png","lib/30917h.png","lib/30918.png","lib/30919.png","lib/30920.png","lib/30921.png","lib/30922.png","lib/30923.png","lib/30928.png","lib/30929.png","lib/30934.png","lib/30935b.png","lib/30935h.png","lib/30937.png","lib/30938.png","lib/30939.png","lib/30940.png","lib/30941.png","lib/30942.png","lib/30943.png","lib/30944.png","lib/30945.png","lib/30946.png","lib/30947.png","manifest.webmanifest"];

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
