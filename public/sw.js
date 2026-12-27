// Keeps the game playable without a connection once it has been opened: everything it loads from
// its own address is kept, served from the copy first, and refreshed in the background.
// (The store keeps the game's first name, so that what a browser already holds is still used.)
const CACHE = 'alpenglow-v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // (only the game's own older stores: other pages may live at the same address and keep theirs)
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('alpenglow-')).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // the page itself is the same whatever follows the question mark
      const key = req.mode === 'navigate' ? new Request(new URL('.', location.href).href) : req;
      const hit = await cache.match(key);
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') cache.put(key, res.clone());
          return res;
        })
        .catch(() => hit);
      // files with a fingerprint in their name never change: the copy is as good as the original
      if (hit && /\/assets\//.test(req.url)) return hit;
      return hit ? Promise.race([fresh, new Promise((r) => setTimeout(() => r(hit), 1500))]) : fresh;
    }),
  );
});
