/* global self, caches, fetch, URL */
const scope = new URL(self.location.href).searchParams.get("scope");
const shellCache = scope ? "eduflow-browser-shell:" + scope : "eduflow-browser-shell-v1";
const releaseAsset = scope ? /^\/assets\/[\w./-]+$/ : /^\/assets\/student-[\w-]+\//;
const excludedNavigation = /^\/(?:api|auth|rest|storage|assets|published)(?:\/|$)/;

self.addEventListener("install", (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-eduflow-shell" || !Array.isArray(event.data.assets) ||
      (event.data.scope ?? null) !== scope) return;
  event.waitUntil((async () => {
    const cache = await caches.open(shellCache);
    const paths = event.data.assets.slice(0, 150).map(value => new URL(value, self.location.origin))
      .filter(url => url.origin === self.location.origin && releaseAsset.test(url.pathname) &&
        /\.(?:js|mjs|css|svg|woff2?)$/.test(url.pathname) && !url.search)
      .map(url => url.pathname);
    if (!scope) paths.push("/");
    await Promise.allSettled([...new Set(paths)].map(path => cache.add(path)));
    if (!scope) return;
    // A rollout may have replaced "/" since this client verified its bundle.
    // Cache only the public shell which still points to that exact entry.
    const entry = event.data.entry;
    if (!paths.includes(entry) || !await cache.match(entry)) return;
    const shell = await fetch("/", { credentials:"same-origin", mode:"same-origin", redirect:"error", cache:"no-store" });
    if (shell.ok && shell.headers.get("content-type")?.includes("text/html") &&
        (await shell.clone().text()).includes('src="' + entry + '"')) await cache.put("/", shell);
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && !excludedNavigation.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(shellCache);
      try {
        const response = await fetch(request);
        if (!scope && response.ok && response.headers.get("content-type")?.includes("text/html")) {
          await cache.put("/", response.clone()).catch(() => undefined);
        }
        return response;
      } catch (error) {
        return await cache.match("/") ?? Promise.reject(error);
      }
    })());
    return;
  }
  if (releaseAsset.test(url.pathname) && !url.search && /\.(?:js|mjs|css|svg|woff2?)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(shellCache);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => undefined);
      return response;
    })());
  }
});
