const CHECK_INTERVAL = 30 * 60 * 1000;

type PwaWindow = Window & { __tractPwaStarted?: boolean };
type VersionResponse = { build?: string };

export function startPwa(build: string) {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const root = window as PwaWindow;
  if (root.__tractPwaStarted) return;
  root.__tractPwaStarted = true;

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
    reloadNow();
  };
  const checkVersion = async () => {
    if (reloading || !navigator.onLine) return;
    try {
      const response = await fetch("/api/version", { cache: "no-store" });
      if (!response.ok) return;
      const latest = ((await response.json()) as VersionResponse).build || "";
      if (!latest) return;
      if (!knownBuild) knownBuild = latest;
      else if (latest !== knownBuild) applyUpdate();
    } catch {
      /* The next visibility change retries. */
    }
  };
  const checkWorker = () => {
    if (document.visibilityState === "visible" && navigator.onLine)
      void registration?.update().catch(() => {});
  };

  void navigator.serviceWorker
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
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
