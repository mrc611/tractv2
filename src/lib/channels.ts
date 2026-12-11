// Channels are regular chats (kind "channel") owned by their creator: only
// the owner may publish, everyone else is a subscriber. The official Tract
// channel is created and seeded here, idempotently, at every container start
// (scripts/ensure-tract-channel.ts). Its fixed id lets registration paths
// subscribe new users without a lookup, and its posts carry the changelog.
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import {
  channelOptOuts,
  chats,
  members,
  messages,
  seedPosts,
  users,
} from "../db/schema";
import { CHANGELOG } from "./changelog";

export const TRACT_CHANNEL_ID = "61100000-0000-4000-8000-000000000611";
export const TRACT_CHANNEL_NAME = "Tract";
export const TRACT_CHANNEL_DESCRIPTION =
  "Официальный канал Tract: новости, журнал изменений и важные уведомления.";

function postId(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Chronological: older changelog entries first, then the welcome post.
// Fixed ids and the seed ledger keep seeding from re-posting anything.
export function tractChannelPosts(): { seed: string; id: string; text: string }[] {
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
  );
  return posts.map((p) => ({ seed: p.seed, id: postId(p.seed), text: p.text }));
}

// The channel's creator is the reserved @611 admin when that account exists;
// otherwise the first administrator owns it so the channel always has a poster.
export async function ensureTractChannel(): Promise<string | null> {
  const [existingChannel] = await db
    .select({ id: chats.id })
    .from(chats)
    .where(eq(chats.id, TRACT_CHANNEL_ID))
    .limit(1);
  const [byHandle] = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.handle, "611"),
        eq(
          users.workspace,
          process.env.TRACT_WORKSPACE_ID?.trim() || "tract-main",
        ),
      ),
    )
    .limit(1);
  // Only an account that is already an administrator may own the channel:
  // the handle alone must never be promoted, or anyone who somehow claimed
  // @611 would become superuser on the next restart.
  let owner = byHandle?.role === "admin" ? byHandle : undefined;
  if (byHandle && !owner)
    console.log(
      `Account @611 (${byHandle.id}) is not an administrator; not promoting it.`,
    );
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

  // Posts are published once per seed. The ledger remembers them, so a post
  // the channel creator deleted stays deleted across container restarts, and
  // only a changelog entry added since the last deploy is published.
  const posts = tractChannelPosts();
  const seeded = new Set(
    (await db.select({ seed: seedPosts.seed }).from(seedPosts)).map(
      (row) => row.seed,
    ),
  );
  const pending = posts.filter((p) => !seeded.has(p.seed));
  if (pending.length) {
    // A channel that already exists was seeded by an older build, before the
    // ledger did: adopt its posts instead of publishing them a second time.
    if (!existingChannel) {
      const base = Date.parse("2026-12-10T00:00:00.000Z");
      await db
        .insert(messages)
        .values(
          pending.map((p, i) => ({
            id: p.id,
            chatId: TRACT_CHANNEL_ID,
            senderId: owner.id,
            text: p.text,
            type: "text",
            createdAt: new Date(base + i * 60000),
          })),
        )
        .onConflictDoNothing();
    } else if (seeded.size > 0) {
      // New changelog entries go out with the real publish time.
      const start = Date.now();
      await db
        .insert(messages)
        .values(
          pending.map((p, i) => ({
            id: p.id,
            chatId: TRACT_CHANNEL_ID,
            senderId: owner.id,
            text: p.text,
            type: "text",
            createdAt: new Date(start + i * 1000),
          })),
        )
        .onConflictDoNothing();
    }
    await db
      .insert(seedPosts)
      .values(pending.map((p) => ({ seed: p.seed })))
      .onConflictDoNothing();
  }

  return TRACT_CHANNEL_ID;
}
