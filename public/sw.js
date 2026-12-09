// Service worker : l'app s'ouvre hors ligne avec les derniers produits vus,
// mais en ligne elle prend TOUJOURS la dernière version sur le serveur (réseau d'abord).
const VERSION = 'wz-v5';
const SHELL = ['/', '/app.js', '/styles.css', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  // cache: 'reload' : ignorer le cache HTTP du navigateur, sinon on risque de recopier l'ancienne version
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Réseau d'abord pour tout ce qui vient du serveur ; le cache ne sert que hors ligne.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // photos externes : réseau direct
  e.respondWith(fetch(req, url.pathname.startsWith('/api/') ? undefined : { cache: 'no-cache' })
    .then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    })
    .catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('/') : undefined))));
});
