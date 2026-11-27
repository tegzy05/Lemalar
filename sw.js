// Сервис-воркер: файлы сайта отдаются мгновенно из памяти телефона и тихо обновляются в фоне
// (новая версия появляется со следующего открытия). Данные (баллы, карточки) всегда берутся с сервера.
// После изменения файлов сайта увеличьте номер версии ниже — тогда телефоны скачают всё заново.
const CACHE = "lemalar-v9";
const SHELL = ["./", "index.html", "style.css", "config.js", "manifest.webmanifest",
  "js/util.js", "js/gas.js", "js/data.js", "js/student.js", "js/teacher.js", "js/classes.js", "js/app.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  // сразу из кэша, параллельно — обновление из сети; если в кэше нет — из сети
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req, { cache: "no-cache" }).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
