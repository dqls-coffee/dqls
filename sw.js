// DQLS service worker: keeps the app itself available offline.
// When you change any app file, bump the version so phones pick up the new files.
var VERSION = 'dqls-v26'; var PUSH_API = 'https://script.google.com/macros/s/AKfycbyCOztVsmIIyhJWMKp4sVdX_oIWQx3CzgwvhmaC-j3Po5j5f0em0MW04s_GasaQt8Mb/exec'; self.addEventListener('push', function (e) { e.waitUntil(self.registration.pushManager.getSubscription().then(function (s) { if (!s) return []; return fetch(PUSH_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'pushMsg', endpoint: s.endpoint }) }).then(function (r) { return r.json(); }).then(function (r) { return (r && r.messages) || []; }); }).catch(function () { return []; }).then(function (m) { if (!m.length) m = [{ title: 'DQLS', body: 'New update - open the app' }]; return Promise.all(m.map(function (x, i) { return self.registration.showNotification(x.title || 'DQLS', { body: x.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'dqls-' + (x.at || Date.now()) + '-' + i, renotify: true }); })); })); }); self.addEventListener('notificationclick', function (e) { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (l) { for (var i = 0; i < l.length; i++) { if ('focus' in l[i]) return l[i].focus(); } return self.clients.openWindow('./'); })); });
var FILES = ['./', 'index.html', 'app.js', 'config.js', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});

// App files: try the network first (so updates arrive), fall back to the cache when offline.
// Requests to Google (the data) are never cached here.
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(VERSION).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true }).then(function (r) {
        return r || caches.match('index.html');
      });
    })
  );
});
