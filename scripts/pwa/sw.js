// Serves the app offline. The build fills in the version and file list (scripts/pwa/plugin.ts).
const VERSION = "__VERSION__";
const FILES = ["__FILES__"];
// Sites under one github.io account share their caches, so only ever touch ours.
const PREFIX = "psx-music-";
const CACHE = PREFIX + VERSION;

// No skipWaiting: an open page still needs the old version's workers. The new one starts once all are closed.
self.addEventListener("install", (e) => {
  const fresh = FILES.map((f) => new Request(f, {cache: "reload"}));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(fresh)));
});

self.addEventListener("activate", (e) => {
  const clean = async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
  };
  e.waitUntil(clean());
});

self.addEventListener("fetch", (e) => {
  const {request} = e;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  const cached = async () => {
    const cache = await caches.open(CACHE);
    const wanted = request.mode === "navigate" ? "index.html" : request;
    // Some servers send "Vary: Origin", which would hide the script and style from the page.
    return (await cache.match(wanted, {ignoreVary: true})) ?? fetch(request);
  };
  e.respondWith(cached());
});
