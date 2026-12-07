import { api } from "./types";

// Every device has to register its own endpoint, otherwise only the device
// that enabled notifications once receives pushes.
export function pushAvailable() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function subscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  if (existing) return existing;
  const { publicKey } = await api<{ publicKey: string }>("push-config");
  const raw = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/"));
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
  });
}

export async function enablePush() {
  const sub = await subscription();
  if (sub) await api("push-subscribe", { subscription: sub.toJSON() });
}

export async function disablePush() {
  if (!pushAvailable()) return;
  const registration = await navigator.serviceWorker.ready;
  const sub = await registration.pushManager.getSubscription();
  if (!sub) return;
  await api("push-unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// Re-registers silently when the browser already granted permission.
export async function ensurePush() {
  if (!pushAvailable() || Notification.permission !== "granted") return;
  await enablePush();
}
