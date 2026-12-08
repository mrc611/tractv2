// App icon unread counter (Badging API). Works in installed PWAs on iOS 16.4+
// (with notification permission), Android Chrome and desktop Chromium.
type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

export function syncAppBadge(total: number) {
  if (typeof navigator === "undefined") return;
  const count = Math.max(0, Math.floor(total) || 0);
  const nav = navigator as BadgeNavigator;
  try {
    const result =
      count > 0
        ? nav.setAppBadge && nav.setAppBadge(count)
        : nav.clearAppBadge && nav.clearAppBadge();
    if (result) result.catch(() => {});
  } catch {}
  // Let the service worker restart its fallback counter from the real total.
  try {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    sw.ready
      .then((reg) => reg.active && reg.active.postMessage({ type: "badge", count }))
      .catch(() => {});
  } catch {}
}
