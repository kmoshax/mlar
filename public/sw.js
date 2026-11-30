// Keeps the whole site in a cache so it works offline, and refreshes it in the background.
// The build fills in the list of files (see astro.config.mjs).
const files = [];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open("mlar").then((cache) => cache.addAll(files)));
  self.skipWaiting();
});

// drop files left over from older builds
self.addEventListener("activate", (event) => {
  const current = new Set(files.map((file) => new URL(file, self.registration.scope).href));
  event.waitUntil(
    caches
      .open("mlar")
      .then(async (cache) => {
        for (const request of await cache.keys()) if (!current.has(request.url)) await cache.delete(request);
      })
      .then(() => clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    caches.open("mlar").then(async (cache) => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const fresh = fetch(event.request)
        .then((response) => {
          if (response.ok) cache.put(event.request, response.clone());
          return response;
        })
        .catch(() => cached);
      return cached ?? fresh;
    }),
  );
});
