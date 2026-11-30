// FieldTrack Service Worker (PWA Shell & Asset Caching)
// Version: 3.0.0

const CACHE_NAME = "fieldtrack-shell-v3";
const STATIC_ASSETS = [
  new Request("/", { credentials: "omit", redirect: "error" }),
  "/icons/icon-192.svg",
  "/icons/icon-512.svg",
  "/icons/icon-maskable.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        // Pre-caching failure should not crash the worker installation
        console.warn("[SW] Pre-caching encountered an issue:", err);
      })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key.startsWith("fieldtrack-shell-") && key !== CACHE_NAME) {
              return caches.delete(key);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Only handle GET requests; never cache or intercept state-changing mutations
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);

  // Skip cross-origin requests and Supabase REST/Auth API endpoints
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }

  // Static assets (CSS, JS bundles, images, icons): Stale-While-Revalidate
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/")
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          const fetchPromise = fetch(request)
            .then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200) {
                cache.put(request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => cached);

          return cached || fetchPromise;
        })
      )
    );
    return;
  }

  // Private pages and app downloads must go through the current session.
  if (request.mode === "navigate" && url.pathname === "/" && !url.search) {
    event.respondWith(
      fetch(request).catch(async () =>
        (await (await caches.open(CACHE_NAME)).match("/")) || Response.error()
      )
    );
  }
});

// ============================================================================
// Phase 5: Web Push Notification Delivery & Action Click Routing
// ============================================================================

self.addEventListener("push", (event) => {
  if (!event.data) {
    return;
  }

  event.waitUntil(
    self.registration.showNotification("FieldTrack", {
      body: "Open your inbox to view a new update.",
      icon: "/icons/icon-192.svg",
      badge: "/icons/icon-maskable.svg",
      tag: "fieldtrack-notification",
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow("/notifications"));
});
