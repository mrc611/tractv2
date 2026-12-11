import * as webpush from "web-push";
import { db } from "@/db";
import { appKeys, pushSubscriptions, members, users, chats } from "@/db/schema";
import { eq, and, ne, inArray, sql } from "drizzle-orm";
import { ApiError } from "./server";
export async function vapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
  const [stored] = await db
    .select()
    .from(appKeys)
    .where(eq(appKeys.id, "web-push-v1"));
  if (stored) return stored;
  const keys = webpush.generateVAPIDKeys();
  await db
    .insert(appKeys)
    .values({ id: "web-push-v1", ...keys })
    .onConflictDoNothing();
  const [saved] = await db
    .select()
    .from(appKeys)
    .where(eq(appKeys.id, "web-push-v1"));
  return saved;
}
export async function subscribe(userId: string, sub: unknown) {
  const s = sub as {
    endpoint?: string;
    keys?: { auth?: string; p256dh?: string };
  } | null;
  if (
    !s?.endpoint ||
    s.endpoint.length > 1800 ||
    !s.keys?.auth ||
    !s.keys.p256dh
  )
    throw new ApiError("Некорректная push-подписка");
  const url = new URL(s.endpoint);
  const allowed = [
    "fcm.googleapis.com",
    "android.googleapis.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
  ];
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    (!allowed.includes(url.hostname) &&
      !url.hostname.endsWith(".push.services.mozilla.com") &&
      !url.hostname.endsWith(".notify.windows.com") &&
      !url.hostname.endsWith(".push.apple.com"))
  )
    throw new ApiError("Этот сервис push-уведомлений не поддерживается");
  if (
    !/^[A-Za-z0-9_-]{20,32}$/.test(s.keys.auth) ||
    !/^[A-Za-z0-9_-]{85,90}$/.test(s.keys.p256dh)
  )
    throw new ApiError("Некорректные ключи подписки");
  const keys = { auth: s.keys.auth, p256dh: s.keys.p256dh };
  // Cap devices per user: every message fans out to all stored endpoints,
  // so an unbounded list turns each notification into thousands of sends.
  const existing = await db
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
  if (
    existing.length >= 10 &&
    !existing.some((row) => row.endpoint === s.endpoint)
  )
    throw new ApiError("Слишком много устройств с push-уведомлениями");
  await db
    .insert(pushSubscriptions)
    .values({ endpoint: s.endpoint, userId, keys })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, keys },
    });
}
// A ringing call has to reach every device of the callee, exactly like a
// message does.
export async function notifyCall(
  callee: string,
  callerName: string,
  video: boolean,
  origin: string,
  callId: string,
) {
  const recipients = await db
    .select({ sub: pushSubscriptions, preferences: users.preferences })
    .from(pushSubscriptions)
    .innerJoin(users, eq(users.id, pushSubscriptions.userId))
    .where(eq(pushSubscriptions.userId, callee));
  const enabled = recipients.filter((r) => r.preferences.notifications !== false);
  if (!enabled.length) return;
  const keys = await vapid();
  await Promise.allSettled(
    enabled.map(async ({ sub }) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          JSON.stringify({
            kind: "call",
            callId,
            title: callerName,
            body: video ? "Видеозвонок" : "Входящий звонок",
          }),
          {
            TTL: 60,
            timeout: 7000,
            vapidDetails: {
              subject: process.env.VAPID_SUBJECT || origin,
              publicKey: keys.publicKey,
              privateKey: keys.privateKey,
            },
          },
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410)
          await db
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.endpoint, sub.endpoint));
      }
    }),
  );
}
export async function notifyChat(
  chatId: string,
  senderId: string,
  title: string,
  secret: boolean,
  origin: string,
) {
  const recipients = await db
    .select({ sub: pushSubscriptions, preferences: users.preferences })
    .from(pushSubscriptions)
    .innerJoin(members, eq(members.userId, pushSubscriptions.userId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.chatId, chatId),
        ne(members.userId, senderId),
        eq(members.muted, false),
      ),
    );
  // Notifications are on unless the account explicitly turned them off, so
  // accounts created before the preference existed still receive them.
  const enabled = recipients.filter((r) => r.preferences.notifications !== false);
  if (!enabled.length) return;
  const keys = await vapid();
  // Exact total for the app icon badge (same rule as the client: saved
  // messages don't count). A failure just leaves the worker's estimate.
  const unread = new Map<string, number>();
  try {
    const ids = [...new Set(enabled.map((r) => r.sub.userId))];
    const rows = await db
      .select({
        userId: members.userId,
        total: sql<number>`coalesce(sum(${members.unread}), 0)::int`,
      })
      .from(members)
      .innerJoin(chats, eq(chats.id, members.chatId))
      .where(and(inArray(members.userId, ids), ne(chats.kind, "saved")))
      .groupBy(members.userId);
    for (const row of rows) unread.set(row.userId, Number(row.total));
  } catch {
    /* badge falls back to +1 in the worker */
  }
  await Promise.allSettled(
    enabled.map(async ({ sub }) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          JSON.stringify({
            unread: unread.get(sub.userId),
            title: secret ? "Tract · Секретный чат" : title,
            body: secret
              ? "Новое защищённое сообщение"
              : "Вам отправили новое сообщение",
            chatId,
          }),
          {
            TTL: 3600,
            timeout: 7000,
            vapidDetails: {
              subject: process.env.VAPID_SUBJECT || origin,
              publicKey: keys.publicKey,
              privateKey: keys.privateKey,
            },
          },
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410)
          await db
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.endpoint, sub.endpoint));
      }
    }),
  );
}
