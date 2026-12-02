const ADMIN_CACHE = "ton618-admin-shell-v2";

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key === ADMIN_CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("push", event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { title: "TON618 Studio 管理通知", body: event.data ? event.data.text() : "你有一則新通知。" };
  }
  event.waitUntil(self.registration.showNotification(payload.title || "TON618 Studio 管理通知", {
    body: payload.body || "你有一筆新的管理通知。",
    icon: "https://qtceqmnbeobsndpwnisf.supabase.co/storage/v1/object/public/works/app-icons/admin.png",
    badge: "https://qtceqmnbeobsndpwnisf.supabase.co/storage/v1/object/public/works/app-icons/admin.png",
    tag: payload.tag || "ton618-admin-notification",
    data: { url: payload.url || "/admin-app/orders" },
    renotify: true
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || "/admin-app/orders", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin + "/admin-app/") && "focus" in client) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl);
  })());
});
