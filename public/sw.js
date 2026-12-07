// Cache static assets only: never persist authenticated HTML, private APIs or message attachments.
const CACHE = "tract-shell-v8";
const PUBLIC_ASSETS = [
  "/offline.html",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable.png",
  "/apple-touch-icon.png",
  "/topography.svg",
  "/fonts/inter-regular.woff2",
  "/fonts/inter-medium.woff2",
  "/fonts/inter-semibold.woff2",
  "/fonts/inter-bold.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Keep the worker compatible with older Android Chrome versions: no
      // Promise.allSettled and no optional chaining in this file, because it
      // is served as-is and a syntax error would make the app uninstallable.
      await Promise.all(
        PUBLIC_ASSETS.map((asset) =>
          cache
            .add(new Request(asset, { cache: "reload" }))
            .catch(() => null),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith("tract-shell-") && key !== CACHE)
              .map((key) => caches.delete(key)),
          ),
        ),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;

  // Never cache the personalised App Router response or authenticated APIs.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await caches.match("/offline.html");
        return (
          offline ||
          new Response(
            "Сейчас нет соединения. Перезагрузите страницу после восстановления сети.",
            {
              status: 503,
              headers: {
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": "no-store",
              },
            },
          )
        );
      }),
    );
    return;
  }

  if (url.pathname.startsWith("/api/") || url.pathname.includes("_rsc")) return;
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname === "/offline.html" ||
    url.pathname === "/topography.svg" ||
    /\.(svg|png|webmanifest)$/.test(url.pathname)
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok && !response.headers.has("set-cookie")) {
              event.waitUntil(
                caches
                  .open(CACHE)
                  .then((cache) => cache.put(request, response.clone())),
              );
            }
            return response;
          }),
      ),
    );
  }
});

self.addEventListener("push", (event) => {
  let message = { title: "Tract", body: "Новое сообщение" };
  try {
    message = { ...message, ...event.data.json() };
  } catch {}
  event.waitUntil(
    (async () => {
      const clientsList = await clients.matchAll({ type: "window" });
      if (clientsList.some((client) => client.visibilityState === "visible"))
        return;
      await self.registration.showNotification(message.title, {
        body: message.body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag: message.chatId || "tract",
        data: { chatId: message.chatId },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (open) => {
        const current = open.find(
          (client) => new URL(client.url).origin === location.origin,
        );
        const chatId =
          event.notification.data && event.notification.data.chatId
            ? event.notification.data.chatId
            : "";
        if (current) {
          await current.focus();
          current.postMessage({ type: "open-chat", chatId: chatId });
        } else {
          await clients.openWindow("/?chat=" + encodeURIComponent(chatId));
        }
      }),
  );
});
