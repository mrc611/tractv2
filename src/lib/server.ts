import { db } from "@/db";
import { withBase } from "@/lib/base";
import {
  users,
  sessions,
  chats,
  members,
  messages,
  calls,
  contacts,
  contactRemovals,
  rateLimits,
  securityEvents,
  messageHidden,
  messageViews,
  userDevices,
  stories,
} from "@/db/schema";
import {
  and,
  eq,
  ne,
  gt,
  inArray,
  or,
  desc,
  sql,
  lte,
  lt,
  like,
  isNotNull,
  notExists,
  gte,
} from "drizzle-orm";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { removeStoryFiles } from "./story-media";
import { ApiError } from "./server-errors";
import { checkPassword, hashPassword } from "./password";
import type { Person, Snapshot } from "./types";
export { ApiError } from "./server-errors";
export { checkPassword, hashPassword } from "./password";
export type DbUser = typeof users.$inferSelect;
export const fail = (message: string, status = 400): never => {
  throw new ApiError(message, status);
};
export function value(v: unknown, max = 500, min = 1) {
  if (typeof v !== "string" || v.trim().length < min || v.length > max)
    throw new ApiError("Проверьте введённые данные");
  return v.trim();
}
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
// The reserved @611 account is the workspace superuser: administrators
// delegated by @611 may only view the user list and mint invites, while
// profile edits, deletions and account creation belong to @611 alone.
export function isSuperuser(u: { handle?: string | null; role: string }) {
  return u.handle === "611" && u.role === "admin";
}
// Fire-and-forget security audit entry. Telemetry must never break the
// request it describes, so failures are swallowed. IPs are hashed.
export async function logSecurity(
  kind: string,
  userId: string | null,
  ip: string | null,
  detail?: string | null,
) {
  try {
    await db.insert(securityEvents).values({
      id: randomUUID(),
      kind,
      userId,
      ipHash: ip ? digest("ip:" + ip).slice(0, 16) : null,
      detail: detail ? detail.slice(0, 64) : null,
    });
  } catch {
    /* audit logging is best-effort */
  }
}
export async function currentUser() {
  const token = (await cookies()).get("tract_session")?.value;
  if (!token) return null;
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(eq(sessions.token, digest(token)), gt(sessions.expires, new Date())),
    )
    .limit(1);
  return row?.user ?? null;
}
export type SessionCookiePolicy = {
  secure: boolean;
  sameSite: "lax" | "none";
  partitioned: boolean;
};

export function sessionCookiePolicy(request: Request): SessionCookiePolicy {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    .trim()
    .toLowerCase();
  const origin = request.headers.get("origin");
  const originIsSecure = origin ? new URL(origin).protocol === "https:" : false;
  const secure =
    new URL(request.url).protocol === "https:" ||
    forwardedProto === "https" ||
    originIsSecure;

  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    .trim();
  const hostname = (
    forwardedHost ||
    request.headers.get("host") ||
    new URL(request.url).host
  )
    .split(":")[0]
    .toLowerCase();
  const embeddedPreview =
    hostname === "arena.site" || hostname.endsWith(".arena.site");
  const partitioned =
    secure &&
    (embeddedPreview || process.env.SESSION_COOKIE_PARTITIONED === "true");
  const requestNone =
    process.env.SESSION_COOKIE_SAMESITE?.toLowerCase() === "none";

  return {
    secure,
    sameSite: secure && (partitioned || requestNone) ? "none" : "lax",
    partitioned,
  };
}

export async function session(userId: string, policy: SessionCookiePolicy) {
  const token = randomBytes(36).toString("base64url");
  const agent = ((await headers()).get("user-agent") || "").slice(0, 200);
  await db.insert(sessions).values({
    token: digest(token),
    userId,
    agent,
    expires: new Date(Date.now() + 30 * 86400000),
  });
  (await cookies()).set("tract_session", token, {
    httpOnly: true,
    sameSite: policy.sameSite,
    secure: policy.secure,
    partitioned: policy.partitioned,
    maxAge: 30 * 86400,
    path: "/",
  });
}
export async function logout(policy: SessionCookiePolicy) {
  const jar = await cookies(),
    token = jar.get("tract_session")?.value;
  if (token) await db.delete(sessions).where(eq(sessions.token, digest(token)));
  jar.set("tract_session", "", {
    httpOnly: true,
    sameSite: policy.sameSite,
    secure: policy.secure,
    partitioned: policy.partitioned,
    maxAge: 0,
    path: "/",
  });
}
// The media sweep touches every message of a chat, so snapshot() only runs it
// once a minute instead of on each poll and page render.
let lastMediaSweep = 0;
let lastCallSweep = 0;
let lastRateSweep = 0;
export async function limit(key: string, max: number) {
  const since = new Date(Date.now() - 15 * 60000);
  const [row] = await db
    .insert(rateLimits)
    .values({ key: digest(key) })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.starts} < ${since.toISOString()} then 1 else ${rateLimits.count} + 1 end`,
        starts: sql`case when ${rateLimits.starts} < ${since.toISOString()} then now() else ${rateLimits.starts} end`,
      },
    })
    .returning();
  if (row.count > max) {
    // Record only the first blocked attempt per window to keep the trail
    // readable; the key prefix identifies the abused endpoint class.
    if (row.count === max + 1)
      void logSecurity("rate_limited", null, null, key.split(":")[0]);
    fail("Слишком много попыток. Повторите через 15 минут.", 429);
  }
}
// Avatar visibility per the avatarVisibility preference: "none" hides the
// avatar from everyone but yourself; "contacts" shows it only to contacts;
// "everyone" (default) keeps the current behavior.
export function visibleAvatar(
  p: DbUser,
  viewerId: string,
  viewerContacts: Set<string>,
): string {
  if (p.id === viewerId) return p.avatar;
  const mode = p.preferences?.avatarVisibility ?? "everyone";
  if (mode === "none") return "";
  if (mode === "contacts" && !viewerContacts.has(p.id)) return "";
  return p.avatar;
}
export async function publicUsersWithDevices(
  rows: DbUser[],
): Promise<Person[]> {
  if (!rows.length) return [];
  const ids = rows.map((u) => u.id);
  const deviceRows = await db
    .select()
    .from(userDevices)
    .where(inArray(userDevices.userId, ids))
    .orderBy(userDevices.createdAt);
  const byUser = new Map<string, { id: string; publicKey: string; name?: string }[]>();
  for (const d of deviceRows) {
    const list = byUser.get(d.userId) || [];
    list.push({ id: d.deviceId, publicKey: d.publicKey, name: d.name || undefined });
    byUser.set(d.userId, list);
  }
  return rows.map((u) => {
    const devices = [...(byUser.get(u.id) || [])];
    // Legacy single-device accounts have only users.publicKey and no device
    // row yet; expose it as the synthetic "primary" device so senders can
    // address its relay queue until that client registers a real device id.
    if (u.publicKey && !devices.some((d) => d.publicKey === u.publicKey))
      devices.unshift({ id: "primary", publicKey: u.publicKey });
    return {
      ...publicUser(u),
      devices,
      publicKeys: devices.map((d) => d.publicKey),
    };
  });
}
export function publicUser(u: DbUser): Person {
  // The online flag can be turned off in privacy settings; then the user's
  // live heartbeat is not reported to others (or to themselves).
  const online =
    u.preferences?.onlineStatus !== false &&
    u.lastSeen.getTime() > Date.now() - 180000;
  return {
    id: u.id,
    name: u.name,
    handle: u.handle,
    avatar: u.avatar,
    bio: u.bio,
    online,
    publicKey: u.publicKey,
    role: u.role,
  };
}
export async function access(userId: string, chatId: unknown) {
  const id = value(chatId, 160);
  const [row] = await db
    .select({ chat: chats, member: members })
    .from(members)
    .innerJoin(chats, eq(chats.id, members.chatId))
    .where(and(eq(members.userId, userId), eq(members.chatId, id)))
    .limit(1);
  if (!row) throw new ApiError("Чат недоступен", 403);
  return row;
}
export async function messageAccess(userId: string, id: unknown) {
  const [m] = await db
    .select()
    .from(messages)
    .where(eq(messages.id, value(id, 160)))
    .limit(1);
  if (!m || (m.expiresAt && m.expiresAt.getTime() <= Date.now()))
    throw new ApiError("Сообщение удалено", 404);
  return { message: m, ...(await access(userId, m.chatId)) };
}
export async function snapshot(u: DbUser): Promise<Snapshot> {
  if (u.lastSeen.getTime() < Date.now() - 30000)
    await db
      .update(users)
      .set({ lastSeen: new Date() })
      .where(eq(users.id, u.id));
  const mine = await db
    .select({ chat: chats, member: members })
    .from(members)
    .innerJoin(chats, eq(chats.id, members.chatId))
    .where(eq(members.userId, u.id));
  const ids = mine.map((r) => r.chat.id);
  if (ids.length)
    await db
      .delete(messages)
      .where(
        and(
          inArray(messages.chatId, ids),
          isNotNull(messages.expiresAt),
          lte(messages.expiresAt, new Date()),
        ),
      );
  const now = Date.now();
  if (now - lastRateSweep > 60000) {
    lastRateSweep = now;
    await db
      .delete(rateLimits)
      .where(lt(rateLimits.starts, new Date(now - 24 * 3600000)));
    await db
      .delete(securityEvents)
      .where(lt(securityEvents.createdAt, new Date(now - 30 * 86400000)));
  }
  // Call history keeps only the minimum: who called whom, when, status and
  // duration. SDP/ICE are cleared when the call ends, and old rows are pruned.
  if (now - lastCallSweep > 60000) {
    lastCallSweep = now;
    await db
      .update(calls)
      .set({
        status: "missed",
        offer: null,
        answer: null,
        candidates: [],
      })
      .where(
        and(
          eq(calls.status, "ringing"),
          lt(calls.createdAt, new Date(now - 2 * 60000)),
        ),
      );
    await db
      .delete(calls)
      .where(lt(calls.createdAt, new Date(now - 90 * 86400000)));
    // Stories expire after their own period (6/12/24 h); rows past the
    // widest window are removed for everyone, files along with them.
    const staleStories = await db
      .select({ filePath: stories.filePath, posterPath: stories.posterPath })
      .from(stories)
      .where(lt(stories.createdAt, new Date(now - 172800000)));
    if (staleStories.length)
      await removeStoryFiles(
        staleStories.flatMap((s) => [s.filePath, s.posterPath]),
      );
    await db
      .delete(stories)
      .where(lt(stories.createdAt, new Date(now - 172800000)));
  }
  // Photos and voice messages remain available until the message is deleted.
  // Only generic file attachments are pruned from the server after an hour.
  const sweepAt = Date.now();
  if (ids.length && sweepAt - lastMediaSweep > 60000) {
    lastMediaSweep = sweepAt;
    await db
      .update(messages)
      .set({ media: sql`concat('/api/media/', ${messages.id})` })
      .where(
        and(
          inArray(messages.chatId, ids),
          isNotNull(messages.media),
          like(messages.media, "data:%"),
          eq(messages.type, "file"),
          lt(messages.createdAt, new Date(sweepAt - 60 * 60000)),
        ),
      );
  }
  const [allMembers, allMessages, log] = await Promise.all([
    ids.length
      ? db.select().from(members).where(inArray(members.chatId, ids))
      : [],
    ids.length
      ? db
          .select({
            id: messages.id,
            chatId: messages.chatId,
            senderId: messages.senderId,
            text: messages.text,
            type: messages.type,
            fileName: messages.fileName,
            duration: messages.duration,
            replyTo: messages.replyTo,
            forwardedFrom: messages.forwardedFrom,
            authorSignature: messages.authorSignature,
            richJson: messages.richJson,
            encrypted: messages.encrypted,
            edited: messages.edited,
            reactions: messages.reactions,
            createdAt: messages.createdAt,
            media: sql<
              string | null
            >`case when ${messages.type} = 'voice' then ${withBase("/api/media/")}::text || ${messages.id}::text || '?v=' || ${messages.mediaVersion}::text when ${messages.media} like 'data:%' or ${messages.media} like '/api/media/%' then ${withBase("/api/media/")}::text || ${messages.id}::text || '?v=' || ${messages.mediaVersion}::text else ${messages.media} end`,
          })
          .from(messages)
          .where(
            and(
              inArray(messages.chatId, ids),
              // Messages hidden "only for me" stay for the other members.
              notExists(
                db
                  .select({ hit: sql`1` })
                  .from(messageHidden)
                  .where(
                    and(
                      eq(messageHidden.messageId, messages.id),
                      eq(messageHidden.userId, u.id),
                    ),
                  ),
              ),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(600)
      : [],
    db
      .select({
        id: calls.id,
        caller: calls.caller,
        callee: calls.callee,
        status: calls.status,
        video: calls.video,
        duration: calls.duration,
        createdAt: calls.createdAt,
      })
      .from(calls)
      .where(or(eq(calls.caller, u.id), eq(calls.callee, u.id)))
      .orderBy(desc(calls.createdAt))
      .limit(70),
  ]);
  // Channel-post view counts. Only the aggregate leaves the server; the
  // per-viewer rows stay private. Posts published before view tracking
  // existed have no rows yet, so channel posts floor at the author's view.
  const chatById = new Map(mine.map((r) => [r.chat.id, r.chat]));
  const viewCounts = new Map<string, number>();
  const viewedByMe = new Set<string>();
  if (allMessages.length) {
    const rows = await db
      .select({
        messageId: messageViews.messageId,
        views: sql<number>`count(*)::int`,
        viewed: sql<boolean>`bool_or(${messageViews.userId} = ${u.id})`,
      })
      .from(messageViews)
      .where(
        inArray(
          messageViews.messageId,
          allMessages.map((m) => m.id),
        ),
      )
      .groupBy(messageViews.messageId);
    for (const row of rows) {
      viewCounts.set(row.messageId, row.views);
      if (row.viewed) viewedByMe.add(row.messageId);
    }
  }
  // Which of my chats actually contain messages. Messenger-style: an opened
  // but never-written direct chat must not appear in the chat list, so the
  // client hides direct chats with hasMessages=false. (A single distinct
  // scan, independent of the 600-message window below.)
  const messageChatRows = ids.length
    ? await db
        .selectDistinct({ chatId: messages.chatId })
        .from(messages)
        .where(inArray(messages.chatId, ids))
    : [];
  const hasMessagesSet = new Set(messageChatRows.map((r) => r.chatId));
  // Direct/secret peers of chats that already have history are needed once
  // below to backfill legacy direct chats into the contacts table; peers of
  // merely-opened empty chats grant nothing (no contact, no visibility).
  const directPeerIds = new Set(
    mine
      .filter(
        ({ chat }) =>
          (chat.kind === "direct" || chat.kind === "secret") &&
          hasMessagesSet.has(chat.id),
      )
      .flatMap(({ chat }) =>
        allMembers
          .filter((m) => m.chatId === chat.id && m.userId !== u.id)
          .map((m) => m.userId),
      ),
  );
  // Visibility rule: the directory (contacts tab, pickers, search) shows a
  // person only after they were added to contacts. Contextual visibility is
  // narrower than the directory but needed for conversations to work:
  // co-members of a shared group stay visible to each other inside that
  // group (name, @ID, avatar, tap-to-profile to add them as a contact),
  // while channel co-subscribers and call-history counterparts do not gain
  // any visibility. Channel posts are attributed to the channel itself.
  // The deliberate ways to become a contact are unchanged:
  //  - the first message in a direct chat makes the peer a contact of the
  //    sender (opening the chat alone creates neither), and
  //  - accepting a secret-chat invite adds the inviter as a contact.
  // Administrators still receive the whole workspace because the admin
  // panel needs it; their contacts tab and pickers are filtered
  // client-side by contactIds like everyone else's. Finding someone new
  // happens through lookup by @ID, which requires the target's
  // discoverable flag.
  const groupPeerIds = new Set(
    mine
      .filter(({ chat }) => chat.kind === "group")
      .flatMap(({ chat }) =>
        allMembers
          .filter((m) => m.chatId === chat.id && m.userId !== u.id)
          .map((m) => m.userId),
      ),
  );
  // Channel subscribers are visible only to the channel owner (for the
  // owner-only subscriber list); a subscriber receives just the count.
  const ownedChannelPeerIds = new Set(
    mine
      .filter(({ chat }) => chat.kind === "channel" && chat.owner === u.id)
      .flatMap(({ chat }) =>
        allMembers
          .filter((m) => m.chatId === chat.id && m.userId !== u.id)
          .map((m) => m.userId),
      ),
  );
  const contactIds = (
    await db
      .select({ contactId: contacts.contactId })
      .from(contacts)
      .where(eq(contacts.ownerId, u.id))
  ).map((r) => r.contactId);
  const contactSet = new Set(contactIds);
  // Peers the user explicitly removed stay removed: without this block the
  // backfill below would re-add them on the very next snapshot.
  const removedSet = new Set(
    (
      await db
        .select({ contactId: contactRemovals.contactId })
        .from(contactRemovals)
        .where(eq(contactRemovals.ownerId, u.id))
    ).map((r) => r.contactId),
  );
  const missingDirectPeers = [...directPeerIds].filter(
    (id) => !contactSet.has(id) && !removedSet.has(id),
  );
  if (missingDirectPeers.length) {
    await db
      .insert(contacts)
      .values(
        missingDirectPeers.map((contactId) => ({
          ownerId: u.id,
          contactId,
        })),
      )
      .onConflictDoNothing();
    for (const id of missingDirectPeers) contactSet.add(id);
    contactIds.push(...missingDirectPeers);
  }
  for (let i = contactIds.length - 1; i >= 0; i--)
    if (removedSet.has(contactIds[i])) contactIds.splice(i, 1);
  const visibleRows = (
    u.role === "admin"
      ? await db
          .select()
          .from(users)
          .where(eq(users.workspace, u.workspace))
      : await db
          .select()
          .from(users)
          .where(
            inArray(users.id, [
              u.id,
              ...contactSet,
              // A removed contact who shares a chat stays visible inside
              // that chat (names/avatars), just not in the directory.
              ...directPeerIds,
              ...groupPeerIds,
              ...ownedChannelPeerIds,
            ]),
          )
  ).filter(
    (p) =>
      p.id === u.id ||
      u.role === "admin" ||
      contactSet.has(p.id) ||
      groupPeerIds.has(p.id) ||
      ownedChannelPeerIds.has(p.id),
  );
  const peopleWithDevices = await publicUsersWithDevices(visibleRows);
  const people = visibleRows.map((p, i) => ({
    ...peopleWithDevices[i],
    workspaceMember: p.workspace === u.workspace,
    avatar: visibleAvatar(p, u.id, contactSet),
  }));
  const [meWithDevices] = await publicUsersWithDevices([u]);
  // Active stories of contacts (admins see the whole workspace). Metadata
  // only — photo bytes are served per story from /api/story/[id].
  const storyUserIds =
    u.role === "admin"
      ? visibleRows.map((p) => p.id)
      : [u.id, ...contactSet];
  // Each story carries its own publication lifetime (6/12/24 h, Telegram
  // style); fetch the widest window (48 h) and keep only unexpired rows.
  const storyRowsRaw = storyUserIds.length
    ? await db
        .select({
          id: stories.id,
          userId: stories.userId,
          kind: stories.kind,
          periodHours: stories.periodHours,
          text: stories.text,
          durationSeconds: stories.durationSeconds,
          status: stories.status,
          posterPath: stories.posterPath,
          createdAt: stories.createdAt,
        })
        .from(stories)
        .where(
          and(
            inArray(stories.userId, storyUserIds),
            gte(stories.createdAt, new Date(Date.now() - 172800000)),
          ),
        )
        .orderBy(desc(stories.createdAt))
        .limit(200)
    : [];
  const storyRows = storyRowsRaw.filter(
    (s) =>
      s.status !== "failed" &&
      s.createdAt.getTime() + s.periodHours * 3600000 > Date.now(),
  );
  return {
    me: {
      ...meWithDevices,
      email: u.email,
      workspace: u.workspace,
      preferences: u.preferences,
      discoverable: u.discoverable,
    },
    people,
    contactIds,
    chats: mine.map(({ chat: c, member: m }) => {
      const fullMemberIds = allMembers
        .filter((x) => x.chatId === c.id)
        .map((x) => x.userId);
      const peer =
        c.kind === "direct" || c.kind === "secret"
          ? people.find((p) => p.id !== u.id && fullMemberIds.includes(p.id))
          : null;
      const others = allMembers.filter(
        (m) => m.chatId === c.id && m.userId !== u.id,
      );
      const isChannel = c.kind === "channel";
      const ownsChannel = isChannel && c.owner === u.id;
      // Subscribers receive only their own presence in a channel, never the
      // identities of other subscribers. The owner keeps the full roster
      // for the owner-only subscriber list.
      const memberIds =
        isChannel && !ownsChannel ? [u.id] : fullMemberIds;
      return {
        ...c,
        readAt:
          isChannel && !ownsChannel
            ? new Date(0).toISOString()
            : new Date(
                // The double check means "read by everyone": the slowest
                // member gates it, not the fastest.
                others.length
                  ? Math.min(...others.map((m) => m.readAt.getTime()))
                  : 0,
              ).toISOString(),
        typingIds: isChannel
          ? []
          : others
              .filter(
                (m) => m.typingAt && m.typingAt.getTime() > Date.now() - 5900,
              )
              .map((m) => m.userId),
        kind: c.kind as Snapshot["chats"][0]["kind"],
        hasMessages: hasMessagesSet.has(c.id),
        name: peer?.name ?? c.name,
        avatar: peer?.avatar ?? c.avatar,
        memberIds,
        subscriberCount: isChannel ? fullMemberIds.length : undefined,
        pinned: m.pinned,
        muted: m.muted,
        unread: m.unread,
        createdAt: c.createdAt.toISOString(),
      };
    }),
    messages: allMessages.reverse().map((m) => {
      const sourceChat = chatById.get(m.chatId);
      const isChannel = sourceChat?.kind === "channel";
      const ownsChannel = isChannel && sourceChat.owner === u.id;
      // In a channel a subscriber sees the channel as the author, not the
      // owner's account id or other subscribers who reacted. Reaction
      // counters stay exact; only the viewer's own reaction keeps its id.
      const reactions = isChannel
        ? Object.fromEntries(
            Object.entries(m.reactions).map(([emoji, ids]) => [
              emoji,
              ids.map((id) =>
                id === u.id || ownsChannel
                  ? id
                  : "hidden:" + digest(m.id + ":" + id).slice(0, 16),
              ),
            ]),
          )
        : m.reactions;
      return {
        ...m,
        senderId:
          isChannel && !ownsChannel && m.senderId !== u.id
            ? m.chatId
            : m.senderId,
        reactions,
        views: isChannel
          ? Math.max(1, viewCounts.get(m.id) || 0)
          : undefined,
        viewed: isChannel ? viewedByMe.has(m.id) : undefined,
        authorSignature: isChannel ? m.authorSignature || null : null,
        // «Статья» block documents exist only on channel posts; everywhere
        // else the plain `text` remains the whole story.
        richJson: isChannel ? m.richJson || null : null,
        type: m.type as Snapshot["messages"][0]["type"],
        createdAt: m.createdAt.toISOString(),
      };
    }),
    calls: log.map((c) => ({
      ...c,
      status:
        c.status === "ringing" && c.createdAt.getTime() < Date.now() - 60000
          ? // Only the person who received the call can have missed it; for
            // the caller it is an unanswered (cancelled) call.
            c.callee === u.id
            ? "missed"
            : "cancelled"
          : c.status,
      createdAt: c.createdAt.toISOString(),
    })),
    stories: storyRows.map(({ durationSeconds, posterPath, status, ...s }) => ({
      ...s,
      duration: durationSeconds,
      status: (status || "ready") as Snapshot["stories"][number]["status"],
      hasPoster: !!posterPath,
      kind: s.kind as Snapshot["stories"][number]["kind"],
      createdAt: s.createdAt.toISOString(),
    })),
  };
}
