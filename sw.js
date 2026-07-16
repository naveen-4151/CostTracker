/* DailyCost service worker — offline app shell cache.
   Bump CACHE whenever the shell changes so clients update.

   NOTE: hosts like Cloudflare Pages redirect "/x.html" -> "/x" (308).
   A service worker may NOT hand a *redirected* response back to a page
   navigation — Chrome fails it ("site can't be reached"). So every network
   response here is rebuilt into a plain, non-redirected response, and the
   network fetch always follows redirects explicitly. */
const CACHE = "dailycost-v3";

const SHELL = [
  "index.html",
  "login.html",
  "home.html",
  "history.html",
  "reports.html",
  "categories.html",
  "styles.css",
  "app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "icons/favicon-32.png",
];

// Rebuild a response so it is never flagged "redirected".
async function plain(res) {
  if (!res || !res.redirected) return res;
  const body = await res.clone().arrayBuffer();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Cache each item independently so one failure never aborts the install.
    await Promise.all(SHELL.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { redirect: "follow", cache: "no-cache" }));
        if (res.ok) await cache.put(url, await plain(res.clone()));
      } catch (_) { /* ignore individual failures */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  // Network-first, following redirects, then fall back to cache when offline.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(new Request(req.url, { redirect: "follow" }));
      if (res.ok) cache.put(req, await plain(res.clone()));
      return await plain(res);
    } catch (_) {
      const cached = await cache.match(req);
      if (cached) return cached;
      if (req.mode === "navigate") {
        return (await cache.match("index.html")) || (await cache.match("login.html")) || Response.error();
      }
      return Response.error();
    }
  })());
});
