// Caches the app itself so it opens fast and installs as a PWA. Map tiles, routes and search
// are never cached here: they need the network (and the tile/search policies forbid prefetching).
const CACHE = 'lanewise-shell-v4';
// Only the app's own old shell caches are cleared on update: the natural voice's model and
// saved lines live in other caches and must survive app updates.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'manifest.webmanifest', 'icons/icon-192.png'])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lanewise-shell-') && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Network first (fresh app), cache as fallback when offline.
  e.respondWith(
    fetch(e.request)
      // Only keep good, complete responses for the app's own files (never errors or redirects).
      .then((r) => { if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('./'))),
  );
});
