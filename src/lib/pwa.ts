import { withBase } from "@/lib/base";
const CHECK_INTERVAL = 30 * 60 * 1000;

type PwaWindow = Window & { __tractPwaStarted?: boolean };
type VersionResponse = { build?: string; version?: string };

function hardenTouch() {
  // The interface behaves like a native messenger: long-press and double-tap
  // never select text or open the browser's copy/callout menu. Text fields
  // keep the native behaviour so typing, selecting and pasting still work.
  const editable = (target: EventTarget | null) =>
    target instanceof Element &&
    Boolean(
      target.closest("input, textarea, select, [contenteditable='true']"),
    );
  for (const type of [
    "contextmenu",
    "selectstart",
    "dragstart",
    "dblclick",
  ] as const)
    document.addEventListener(
      type,
      (event) => {
        if (!editable(event.target)) event.preventDefault();
      },
      { passive: false },
    );
  // Pinch zoom on iOS ignores the viewport tag in some PWA builds.
  for (const type of ["gesturestart", "gesturechange", "gestureend"] as const)
    document.addEventListener(type, (event) => event.preventDefault(), {
      passive: false,
    });
  // Unlock audio on the first touch so incoming call ringtones are allowed by
  // the browser's autoplay policy later.
  const unlock = () => {
    try {
      const audio = new AudioContext();
      void audio.resume().catch(() => {});
      (window as Window & { __tractAudio?: AudioContext }).__tractAudio = audio;
    } catch {
      /* Audio is unavailable; calls fall back to vibration. */
    }
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}

/** Remove device copies of attachments when the account on this device changes. */
export async function clearMediaCache() {
  if (typeof caches === "undefined") return;
  try {
    await caches.delete("tract-media-v1");
  } catch {
    /* Cache Storage can be unavailable in private mode. */
  }
}

export function isInstalledPwa() {
  if (typeof window === "undefined") return false;
  return (
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function startPwa(build: string) {
  if (typeof window === "undefined") return;
  const root = window as PwaWindow;
  if (root.__tractPwaStarted) return;
  root.__tractPwaStarted = true;
  hardenTouch();
  if (!("serviceWorker" in navigator)) return;

  const installed = isInstalledPwa();
  let knownBuild = build,
    registration: ServiceWorkerRegistration | undefined,
    controlled = Boolean(navigator.serviceWorker.controller),
    reloading = false,
    pending = false;

  const reloadNow = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };
  const applyUpdate = () => {
    if (document.documentElement.dataset.tractCall === "1") {
      pending = true;
      return;
    }
    // Installed PWAs get the persistent "Обновить" banner instead of a
    // surprise reload; the user decides when to restart the app.
    if (installed) return;
    reloadNow();
  };
  const checkVersion = async () => {
    if (reloading || !navigator.onLine) return;
    try {
      const response = await fetch(withBase("/api/version"), {
        cache: "no-store",
      });
      if (!response.ok) return;
      const latest = ((await response.json()) as VersionResponse).build || "";
      if (!latest) return;
      if (!knownBuild) knownBuild = latest;
      else if (latest !== knownBuild) {
        // Reload at most once per latest build in this tab: if the version
        // endpoint keeps reporting a build that never equals the page's
        // (split frontend/backend serving), reloading cannot converge and
        // must not loop. A different future build may reload again.
        let attempted: string | null = null;
        try {
          attempted = window.sessionStorage.getItem("tract-pwa-reload-build");
        } catch {
          /* Storage can be unavailable in private mode. */
        }
        if (attempted === latest) return;
        try {
          window.sessionStorage.setItem("tract-pwa-reload-build", latest);
        } catch {
          /* Storage can be unavailable in private mode. */
        }
        applyUpdate();
      }
    } catch {
      /* The next visibility change retries. */
    }
  };
  const checkWorker = () => {
    if (document.visibilityState === "visible" && navigator.onLine)
      void registration?.update().catch(() => {});
  };

  void navigator.serviceWorker
    .register(withBase("/sw.js"), {
      scope: withBase("/"),
      updateViaCache: "none",
    })
    .then((reg) => {
      registration = reg;
      checkWorker();
      void checkVersion();
    })
    .catch(() => {});

  // skipWaiting + clients.claim in sw.js mean a new worker activates at once.
  // Reload for real updates, but not for the very first install.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    if (installed) return;
    applyUpdate();
  });

  const wake = () => {
    checkWorker();
    void checkVersion();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wake();
  });
  window.addEventListener("online", wake);
  window.setInterval(() => {
    if (document.visibilityState === "visible") wake();
  }, CHECK_INTERVAL);
  window.addEventListener("tract:call-ended", () => {
    if (!pending) return;
    pending = false;
    reloadNow();
  });
}

/**
 * Force a fresh app shell without touching the account session.
 *
 * Cache Storage is the only thing cleared: the session cookie, localStorage,
 * IndexedDB and the device-only secret chats stay intact. The media cache is
 * deliberately preserved because the server deletes delivered attachments and
 * the phone is the only remaining copy.
 */
export async function forcePwaUpdate(): Promise<
  "reload" | "offline" | "unsupported"
> {
  if (typeof window === "undefined") return "unsupported";
  if (!navigator.onLine) return "offline";
  if (!("serviceWorker" in navigator) || !("caches" in window))
    return "unsupported";

  // Confirm the network is really usable before deleting the offline shell.
  try {
    const response = await fetch(withBase("/api/version"), {
      cache: "no-store",
    });
    if (!response.ok) return "offline";
  } catch {
    return "offline";
  }

  try {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith("tract-shell-"))
        .map(async (key) => {
          const cache = await caches.open(key);
          const requests = await cache.keys();
          // Drop stale build files, but keep offline.html and the icons so
          // the offline screen still works if the next launch has no network.
          await Promise.all(
            requests
              .filter((request) =>
                new URL(request.url).pathname.includes("/_next/static/"),
              )
              .map((request) => cache.delete(request)),
          );
        }),
    );
  } catch {
    /* Cache Storage can be unavailable in private mode. */
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.update();
      if (registration.waiting)
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
    } else {
      await navigator.serviceWorker.register(withBase("/sw.js"), {
        scope: withBase("/"),
        updateViaCache: "none",
      });
    }
  } catch {
    /* The reload below still fetches the latest HTML and assets. */
  }

  // Give the waiting worker a moment to activate, then reload in place.
  window.setTimeout(() => window.location.reload(), 180);
  return "reload";
}
