// Service worker halaman sopir (scope /p/). Tidak pernah menyimpan respons API: hanya halaman
// dan aset statis, agar foto dan data resi tidak tertinggal di cache browser.
const CACHE = "uniair-sopir-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

const bolehDisimpan = (url) =>
  url.origin === self.location.origin &&
  (url.pathname.startsWith("/p/") ||
    url.pathname.startsWith("/assets/") ||
    /\.(js|css|woff2?|png|svg|ico|webmanifest)$/.test(url.pathname));

self.addEventListener("message", (event) => {
  if (event.data?.type !== "simpan" || !Array.isArray(event.data.urls)) return;
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        event.data.urls
          .map((u) => new URL(u))
          .filter(bolehDisimpan)
          .map((u) => cache.add(u.href).catch(() => undefined)),
      ),
    ),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (!bolehDisimpan(url)) return;

  if (req.mode === "navigate") {
    // Halaman: jaringan dulu, cache bila offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(
          async () => (await caches.match(req)) ?? (await caches.match("/p/")) ?? Response.error(),
        ),
    );
    return;
  }

  // Aset ber-hash: cache dulu, jaringan bila belum ada.
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ??
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
