// Cache static assets only: never persist authenticated HTML, private APIs or message attachments.
const CACHE = "tract-shell-v11";
const PUBLIC_ASSETS = [
  "/offline.html",
  "/icon-v2.svg",
  "/icon-192-v2.png",
  "/icon-512-v2.png",
  "/icon-maskable-v2.png",
  "/apple-touch-icon-v2.png",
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

  // Media lives on the device after the first download. The server only
  // relays it until every chat member has a copy.
  if (url.pathname.startsWith("/api/media/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open("tract-media-v1");
        const cached = await cache.match(request.url);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.status === 200)
          await cache.put(request.url, response.clone());
        else if (response.status === 206)
          fetch(request.url)
            .then((full) => {
              if (full.ok) return cache.put(request.url, full);
            })
            .catch(() => {});
        return response;
      })(),
    );
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname.includes("_rsc")) return;
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname === "/offline.html" ||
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
  const isCall = message.kind === "call";
  event.waitUntil(
    (async () => {
      const clientsList = await clients.matchAll({ type: "window" });
      if (clientsList.some((client) => client.visibilityState === "visible"))
        return;
      const options = {
        body: message.body,
        icon: "/icon-192-v2.png",
        badge: "/icon-192-v2.png",
        tag: isCall ? "tract-call" : message.chatId || "tract",
        renotify: true,
        data: {
          chatId: message.chatId || "",
          callId: isCall ? message.callId || "" : "",
        },
      };
      if (isCall) {
        // Android and desktop keep the alert on screen and offer buttons;
        // iOS shows a plain notification and opens the app on tap.
        options.requireInteraction = true;
        options.vibrate = [300, 120, 300, 120, 600];
        options.actions = [
          { action: "accept", title: "Ответить" },
          { action: "decline", title: "Отклонить" },
        ];
      }
      await self.registration.showNotification(message.title, options);
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const callId = data.callId || "";
  // Declining is the only call action a browser can do without the page:
  // WebRTC, the microphone and the answer all live in a window.
  if (event.action === "decline" && callId) {
    event.waitUntil(
      fetch("/api/tract", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "call-end", id: callId, decline: true }),
      }).catch(() => {}),
    );
    return;
  }
  const path = callId
    ? "/?call=" + encodeURIComponent(callId)
    : data.chatId
      ? "/?chat=" + encodeURIComponent(data.chatId)
      : "/";
  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (open) => {
        const current = open.find(
          (client) => new URL(client.url).origin === location.origin,
        );
        if (current) {
          await current.focus();
          current.postMessage(
            callId
              ? { type: "open-call", callId: callId }
              : { type: "open-chat", chatId: data.chatId || "" },
          );
        } else {
          await clients.openWindow(path);
        }
      }),
  );
});
