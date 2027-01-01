// Only the player document belongs here. The App adapter owns runtime verification and storage.
const player = self.registration.scope;
const store = 'tekona-player:' + player;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(store).then(cache => cache.add(player)));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  url.search = '';
  if (event.request.mode !== 'navigate' || ![player, player + 'index.html'].includes(url.href)) return;
  const response = fetch(event.request);
  event.waitUntil(response.then(result => {
    if (!result.ok || result.redirected) return;
    const copy = result.clone();
    return caches.open(store).then(cache => cache.put(player, copy));
  }).catch(() => {}));
  event.respondWith(response.catch(async error => {
    const cached = await caches.match(player, {cacheName: store});
    if (!cached) throw error;
    return cached;
  }));
});
