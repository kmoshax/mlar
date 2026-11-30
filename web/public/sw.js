importScripts("site-files.js");

const CACHE = "mlar";
const files = [...self.siteFiles, "site-files.js"];

const isSiteRequest = (request) =>
  request.method === "GET" && request.url.startsWith(self.registration.scope);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(dropFilesFromOlderBuilds().then(() => clients.claim()));
});

self.addEventListener("fetch", (event) => {
  if (isSiteRequest(event.request)) event.respondWith(cachedThenRefreshed(event.request));
});

async function dropFilesFromOlderBuilds() {
  const cache = await caches.open(CACHE);
  const current = new Set(files.map((file) => new URL(file, self.registration.scope).href));
  for (const request of await cache.keys()) {
    if (!current.has(request.url)) await cache.delete(request);
  }
}

async function cachedThenRefreshed(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const refreshed = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached ?? refreshed;
}
