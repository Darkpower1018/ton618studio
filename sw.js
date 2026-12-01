const CACHE_NAME = "ton618-shell-v3";
const APP_SHELL = ["/", "/manifest.json", "/app-icon.svg?v=2"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith("ton618-shell-") && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});


self.addEventListener("push", event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { title: "TON618 Studio", body: event.data ? event.data.text() : "你有一則新通知。" };
  }
  const title = payload.title || "TON618 Studio 管理通知";
  const options = {
    body: payload.body || "你有一筆新的管理通知。",
    icon: "/app-icon.svg?v=2",
    badge: "/app-icon.svg?v=2",
    tag: payload.tag || "ton618-admin-notification",
    data: { url: payload.url || "/admin.html?page=orders" },
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = new URL(
    event.notification.data?.url || "/admin.html?page=orders",
    self.location.origin
  ).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl);
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);

  // 不快取登入、訂單、付款、API 或 Supabase 資料，避免顯示過期或私人資料。
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put("/", copy));
        }
        return response;
      }).catch(() => caches.match("/"))
    );
    return;
  }

  if (url.pathname === "/manifest.json" || url.pathname === "/app-icon.svg") {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request))
    );
  }
});
