// Loads the newest version when online; falls back to the saved copy when offline or slow.
const CACHE = 'care-log-v1';
const FILES = ['./', 'index.html', 'style.css', 'logic.js', 'photos.js', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  // Removes only old copies of the app's files. Records are kept in localStorage, not here.
  for (const k of await caches.keys()) if (k.startsWith('care-log-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const fresh = caches.open(CACHE).then(async c => {
    const r = await fetch(e.request.url, { cache: 'no-cache' });
    if (r.ok) await c.put(e.request.url, r.clone());
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith((async () => {
    const slow = new Promise(r => setTimeout(r, 3000));
    const first = await Promise.race([fresh.catch(() => null), slow]);
    if (first && first.ok) return first;
    const saved = await (await caches.open(CACHE)).match(e.request, { ignoreSearch: true });
    return saved || fresh;
  })());
});
