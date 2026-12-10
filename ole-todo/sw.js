/* Oles to-do. Scope is /ole-todo/ only — do not claim the rest of the site. */
const CACHE = "ole-todo-shell-v1";
const SHELL = [
  "/ole-todo/",
  "/ole-todo/index.html",
  "/ole-todo/app.css",
  "/ole-todo/app.js",
  "/ole-todo/manifest.webmanifest",
  "/ole-todo/icon-192.png",
  "/ole-todo/icon-512.png",
  "/ole-todo/icon-maskable-512.png",
  "/ole-todo/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const response = await fetch(url, { cache: "no-cache" });
            if (response.ok && response.type === "basic" && !response.redirected) {
              await cache.put(url, response);
            }
          } catch {
            /* A missing shell file must not block install. */
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("ole-todo-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith("/ole-todo/")) return;
  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok && fresh.type === "basic" && !fresh.redirected) {
      try {
        await cache.put(request, fresh.clone());
      } catch {
        /* Show the response even if this cache rejects it. */
      }
    }
    return fresh;
  } catch {
    const cached =
      (await caches.match(request, { ignoreSearch: true })) ||
      (await caches.match("/ole-todo/index.html")) ||
      (await caches.match("/ole-todo/"));
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = (await caches.match("/ole-todo/index.html")) || (await caches.match("/ole-todo/"));
      if (shell) return shell;
    }
    throw new Error("offline");
  }
}
