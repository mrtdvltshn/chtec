// Офлайн: все файлы приложения лежат в кэше устройства. Книги сюда не попадают — они в IndexedDB.
const VERSION = "0.1.0-073bbd3b4e";
const ASSETS = ["./","./app.js","./css/app.css","./css/fonts.css","./fonts/jetbrains-mono-cyrillic.woff2","./fonts/jetbrains-mono-latin.woff2","./fonts/literata-cyrillic.woff2","./fonts/literata-latin.woff2","./fonts/onest-cyrillic.woff2","./fonts/onest-latin.woff2","./icons/apple-touch-icon.png","./icons/favicon-32.png","./icons/icon-192.png","./icons/icon-512.png","./icons/icon-maskable-512.png","./index.html","./manifest.webmanifest","./sample.js","./scan.js"];
const CACHE = 'chtec-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('chtec-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).catch(() => {
      if (req.mode === 'navigate') return caches.match('./index.html');
      return Response.error();
    })),
  );
});
