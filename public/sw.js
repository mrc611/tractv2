// Cache static assets only: never persist authenticated HTML, private APIs or message attachments.
// The app may be served under a sub-path (TRACT_BASE_PATH); the worker scope
// is that path, so derive it here instead of hard-coding "/".
const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, "");
const p = (path) => BASE + path;
const CACHE = "tract-shell-v13";
const PUBLIC_ASSETS = [
  p("/offline.html"),
  p("/icon-v3.svg"),
  p("/icon-192-v3.png"),
  p("/icon-192-v2.png"),
  p("/icon-512-v2.png"),
  p("/icon-maskable-v2.png"),
  p("/apple-touch-icon-v2.png"),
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

// App icon badge. The page sends the real unread total; pushes that arrive
// while no page is open increment a counter persisted in Cache Storage
// (worker globals do not survive between events).
const BADGE_CACHE = "tract-badge-v1";
const BADGE_KEY = p("/__badge");
const canBadge = () =>
  !!(self.registration && self.navigator && "setAppBadge" in self.navigator);
const readBadge = async () => {
  try {
    const cache = await caches.open(BADGE_CACHE);
    const res = await cache.match(BADGE_KEY);
    const n = res ? parseInt(await res.text(), 10) : 0;
    return n > 0 ? n : 0;
  } catch (e) {
    return 0;
  }
};
const writeBadge = async (count) => {
  try {
    const cache = await caches.open(BADGE_CACHE);
    await cache.put(BADGE_KEY, new Response(String(count)));
  } catch (e) {}
};
const applyBadge = async (count) => {
  if (!canBadge()) return;
  try {
    if (count > 0) await self.navigator.setAppBadge(count);
    else await self.navigator.clearAppBadge();
  } catch (e) {}
};

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data && event.data.type === "badge") {
    const count = Math.max(0, Number(event.data.count) || 0);
    event.waitUntil(writeBadge(count));
  }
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
        const offline = await caches.match(p("/offline.html"));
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
  if (url.pathname.startsWith(p("/api/media/"))) {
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
  if (url.pathname.startsWith(p("/api/")) || url.pathname.includes("_rsc")) return;
  if (
    url.pathname.startsWith(p("/_next/static/")) ||
    url.pathname.startsWith(p("/fonts/")) ||
    (url.pathname.startsWith(p("/reactions/v1/")) && url.pathname.endsWith(".webp")) ||
    url.pathname === p("/offline.html") ||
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

function isApplePush() {
  return self.registration.pushManager
    .getSubscription()
    .then((sub) => Boolean(sub && /\.push\.apple\.com$/.test(new URL(sub.endpoint).hostname)))
    .catch(() => false);
}

// Browsers may rotate the endpoint (Chrome, Firefox). Re-subscribe with the
// same server key and tell the server, so pushes keep arriving without the
// user opening the app. iOS does not fire this; the page re-checks on launch.
self.addEventListener("pushsubscriptionchange", (event) => {
  const old = event.oldSubscription;
  const key = old && old.options ? old.options.applicationServerKey : null;
  event.waitUntil(
    (async () => {
      const sub =
        event.newSubscription ||
        (key
          ? await self.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: key,
            })
          : null);
      if (!sub) return;
      await fetch(p("/api/tract"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "push-subscribe", subscription: sub.toJSON() }),
      });
    })().catch(() => {}),
  );
});

self.addEventListener("push", (event) => {
  let message = { title: "Tract", body: "Новое сообщение" };
  try {
    message = { ...message, ...event.data.json() };
  } catch {}
  const isCall = message.kind === "call";
  event.waitUntil(
    (async () => {
      if (!isCall) {
        // Prefer a server-sent total; otherwise count pushes since the page
        // last reported the real number.
        const count =
          typeof message.unread === "number" && message.unread >= 0
            ? message.unread
            : (await readBadge()) + 1;
        await writeBadge(count);
        await applyBadge(count);
      }
      const clientsList = await clients.matchAll({ type: "window" });
      if (clientsList.some((client) => client.visibilityState === "visible")) {
        // The open app already shows the message. Safari, however, revokes
        // the push subscription after a few pushes that show nothing, so on
        // Apple endpoints a notification is posted and removed at once.
        if (!(await isApplePush()) || isCall) return;
        const tag = "tract-visible-" + Date.now();
        await self.registration.showNotification(message.title, {
          body: message.body,
          tag: tag,
          silent: true,
          icon: p("/icon-192-v3.png"),
        });
        const shown = await self.registration.getNotifications({ tag: tag });
        shown.forEach((n) => n.close());
        return;
      }
      const options = {
        body: message.body,
        icon: p("/icon-192-v3.png"),
        badge: p("/icon-192-v2.png"),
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
      fetch(p("/api/tract"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "call-end", id: callId, decline: true }),
      }).catch(() => {}),
    );
    return;
  }
  const path = callId
    ? p("/?call=") + encodeURIComponent(callId)
    : data.chatId
      ? p("/?chat=") + encodeURIComponent(data.chatId)
      : p("/");
  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (open) => {
        const current = open.find(
          (client) => new URL(client.url).origin === location.origin &&
            new URL(client.url).pathname.startsWith(BASE + "/"),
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
