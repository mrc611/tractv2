// Channels are regular chats (kind "channel") owned by their creator: only
// the owner may publish, everyone else is a subscriber. The official Tract
// channel is created and seeded here, idempotently, at every container start
// (scripts/ensure-tract-channel.ts). Its fixed id lets registration paths
// subscribe new users without a lookup, and its posts carry the changelog.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { channelOptOuts, chats, members, messages, users } from "../db/schema";
import { CHANGELOG } from "./changelog";

export const TRACT_CHANNEL_ID = "61100000-0000-4000-8000-000000000611";
export const TRACT_CHANNEL_NAME = "Tract";
export const TRACT_CHANNEL_DESCRIPTION =
  "Официальный канал Tract: новости, журнал изменений и важные уведомления.";

function postId(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Chronological: older changelog entries first, then the welcome post, then
// the login announcement on top. Fixed ids make seeding idempotent.
export function tractChannelPosts(): { id: string; text: string }[] {
  const posts: { seed: string; text: string }[] = [];
  for (const entry of [...CHANGELOG].reverse())
    posts.push({
      seed: `tract-changelog-${entry.id}`,
      text:
        `${entry.title} (${entry.date})\n\n` +
        entry.items.map((i) => `• ${i.title} — ${i.text}`).join("\n"),
    });
  posts.push(
    {
      seed: "tract-channel-welcome",
      text:
        "Добро пожаловать в официальный канал Tract.\n\n" +
        "Здесь публикуются журнал изменений, анонсы новых функций и важные уведомления. " +
        "Подписка оформлена автоматически — от канала можно отписаться в любой момент.",
    },
    {
      seed: "tract-logins-announcement",
      text:
        "Вход теперь по логину (ID), а не по номеру телефона.\n\n" +
        "Ваш пароль не изменился — просто входите по своему @ID. Рекомендуем:\n" +
        "• Если ваш ID совпадает с внутренним идентификатором, смените его в настройках.\n" +
        "• Перед отправкой проверяйте, что получатель — именно тот @ID.\n" +
        "• Для чувствительных тем используйте секретные чаты: сообщения шифруются на устройствах (611/2) и не хранятся на сервере.\n" +
        "• Контакты теперь живут отдельно от чатов: удаление переписки не удаляет контакт.",
    },
  );
  return posts.map((p) => ({ id: postId(p.seed), text: p.text }));
}

// The channel's creator is the reserved @611 admin when that account exists;
// otherwise the first administrator owns it so the channel always has a poster.
export async function ensureTractChannel(): Promise<string | null> {
  const [byHandle] = await db
    .select()
    .from(users)
    .where(eq(users.handle, "611"))
    .limit(1);
  let owner = byHandle;
  if (owner && owner.role !== "admin") {
    await db.update(users).set({ role: "admin" }).where(eq(users.id, owner.id));
    owner = { ...owner, role: "admin" };
  }
  if (!owner) {
    const [admin] = await db
      .select()
      .from(users)
      .where(eq(users.role, "admin"))
      .limit(1);
    owner = admin;
    if (owner)
      console.log(
        `No @611 account found; the Tract channel will be owned by admin ${owner.id}.`,
      );
  }
  if (!owner) {
    console.log("No administrator account yet; skipping the Tract channel.");
    return null;
  }
  await db
    .insert(chats)
    .values({
      id: TRACT_CHANNEL_ID,
      name: TRACT_CHANNEL_NAME,
      kind: "channel",
      avatar: "group:channel",
      description: TRACT_CHANNEL_DESCRIPTION,
      owner: owner.id,
    })
    .onConflictDoNothing();
  await db
    .update(chats)
    .set({ owner: owner.id })
    .where(eq(chats.id, TRACT_CHANNEL_ID));

  const optedOut = new Set(
    (
      await db
        .select({ userId: channelOptOuts.userId })
        .from(channelOptOuts)
        .where(eq(channelOptOuts.chatId, TRACT_CHANNEL_ID))
    ).map((r) => r.userId),
  );
  const allUsers = await db.select({ id: users.id }).from(users);
  const subscriberIds = allUsers
    .map((u) => u.id)
    .filter((id) => !optedOut.has(id));
  if (subscriberIds.length)
    await db
      .insert(members)
      .values(subscriberIds.map((userId) => ({ chatId: TRACT_CHANNEL_ID, userId })))
      .onConflictDoNothing();

  const posts = tractChannelPosts();
  const base = Date.parse("2026-12-10T00:00:00.000Z");
  if (posts.length)
    await db
      .insert(messages)
      .values(
        posts.map((p, i) => ({
          id: p.id,
          chatId: TRACT_CHANNEL_ID,
          senderId: owner.id,
          text: p.text,
          type: "text",
          createdAt: new Date(base + i * 60000),
        })),
      )
      .onConflictDoNothing();

  return TRACT_CHANNEL_ID;
}
