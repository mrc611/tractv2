import { NextRequest, after } from "next/server";
import { vapid, subscribe, notifyChat, notifyCall } from "@/lib/push";
import { publish } from "@/lib/events";
import { putSecret, takeSecrets } from "@/lib/secret-relay";
import { ENVELOPE_RE } from "@/lib/protocol";
import { stripRichText } from "@/lib/rich-text";
import {
  MAX_RICH_JSON_CHARS,
  richDocToText,
  sanitizeRichDoc,
} from "@/lib/rich-blocks";
import { getReaction } from "@/lib/reactions";
import { createHash, createHmac, randomUUID, randomBytes } from "node:crypto";
import { db } from "@/db";
import {
  users,
  avatars,
  chats,
  members,
  messages,
  calls,
  contacts,
  contactRemovals,
  channelOptOuts,
  pushSubscriptions,
  sessions,
  mediaDeliveries,
  messageHidden,
  messageViews,
  invites,
  loginHandoffs,
  recoveryCodes,
  securityEvents,
  rateLimits,
  userDevices,
  stories,
} from "@/db/schema";
import { TRACT_CHANNEL_ID } from "@/lib/channels";
import {
  eq,
  and,
  ne,
  inArray,
  notInArray,
  or,
  sql,
  lte,
  lt,
  isNull,
  desc,
  gt,
  gte,
} from "drizzle-orm";
import {
  ApiError,
  access,
  checkPassword,
  currentUser,
  digest,
  fail,
  hashPassword,
  isSuperuser,
  limit,
  logSecurity,
  logout,
  messageAccess,
  publicUser,
  publicUsersWithDevices,
  session,
  sessionCookiePolicy,
  snapshot,
  value,
  visibleAvatar,
} from "@/lib/server";
import { removeStoryFiles } from "@/lib/story-media";
export const dynamic = "force-dynamic";
// SDP is a line protocol: the final CRLF is required by WebRTC parsers.
function sessionDescription(input: unknown) {
  const description = value(input, 150000).replace(/\r\n|\r/g, "\n");
  if (!description.startsWith("v=0\n"))
    throw new ApiError("Некорректные параметры звонка");
  return description.replace(/\n/g, "\r\n") + "\r\n";
}
// A syntactically valid, deliberately unmatchable hash. Used when the login
// is unknown so the scrypt work (and therefore the response time) is the
// same as for an existing account.
const DUMMY_PASSWORD_HASH = "0".repeat(32) + ":" + "0".repeat(128);
const MEDIA_DATA =
  /^data:(image\/(png|jpeg|webp|gif)|audio\/[a-z0-9.+-]+(?:;\s*codecs=[a-z0-9.,+-]+)?|application\/[a-z0-9.+-]+|text\/plain);base64,[A-Za-z0-9+/=]+$/i;
function mediaData(input: unknown) {
  const media = value(input, 6000000);
  if (!MEDIA_DATA.test(media)) fail("Формат файла не поддерживается");
  return media;
}
// Sticker messages reference a catalog asset parsed from GitHub (see
// scripts/import-animated-assets.mjs) by path instead of an uploaded blob:
// /animated-emoji/v1/<category>/<file>.tgs or the sticker pack path.
const STICKER_RE =
  /^\/(animated-emoji\/v1|stickers\/claude-code\/v1)\/[A-Za-z0-9_+\-/]+\.tgs$/;
function stickerMedia(input: unknown) {
  const raw = typeof input === "string" ? input.trim() : "";
  const path = raw.startsWith("/") ? raw : `/${raw}`;
  if (!STICKER_RE.test(path) || path.includes(".."))
    fail("Неизвестный стикер");
  return path;
}
// The channel-post footer signature is a label chosen by the owner at
// publish time. The server derives it from the owner's profile instead of
// trusting free-form client text, so a profile cannot be impersonated.
function channelSignature(
  mode: unknown,
  author: { name: string; handle?: string | null },
) {
  if (mode === undefined || mode === null || mode === "" || mode === "none")
    return "";
  if (mode === "name") return author.name.trim().slice(0, 80);
  if (mode === "handle")
    return author.handle
      ? "@" + author.handle
      : author.name.trim().slice(0, 80);
  fail("Неверная подпись автора");
}
function signatureMode(body: Record<string, unknown>) {
  return body.authorSignatureMode ?? body.signatureMode;
}
// «Статья» bodies arrive as untrusted editor JSON (or a JSON string).
// Rebuild them from the allowlist before storing: only known block/mark
// types survive, links and images are scheme-checked, sizes are capped.
// The stored `text` is always the document's plain form, so previews,
// search, pins and non-rich contexts never need the block model.
function articleFromBody(input: unknown) {
  let docInput: unknown = input;
  if (typeof input === "string") {
    if (input.length > MAX_RICH_JSON_CHARS) fail("Статья слишком большая");
    try {
      docInput = JSON.parse(input);
    } catch {
      fail("Повреждённый документ статьи");
    }
  }
  const doc = sanitizeRichDoc(docInput);
  if (!doc) return fail("Пустой или повреждённый документ статьи");
  return { json: JSON.stringify(doc), text: richDocToText(doc) };
}
// Attachments live on the server for an hour only; a device that still has the
// file must upload it again when it forwards or saves the message.
function copiedMedia(source: string | null, supplied: unknown) {
  if (!source) return null;
  if (source.startsWith("data:")) return source;
  if (typeof supplied === "string") return mediaData(supplied);
  return fail(
    "Вложение больше не хранится на сервере. Откройте его на устройстве, где оно сохранено, и отправьте заново.",
    409,
  );
}
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

// Read at most `max` bytes before allocating the whole body. A Content-Length
// check alone is bypassable with chunked transfer encoding.
async function readBody(req: NextRequest, max: number) {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      fail("Размер файла не должен превышать 4 МБ", 413);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
}
function error(e: unknown) {
  if (e instanceof ApiError) return json({ error: e.message }, e.status);
  const cause = (e as { cause?: { code?: string; constraint?: string } })
    ?.cause;
  if (cause?.code === "23505")
    return json(
      {
        error: String(cause.constraint || "").includes("handle")
          ? "Этот ID уже занят"
          : "Этот email уже используется",
      },
      409,
    );
  console.error(
    "Tract request failed",
    e instanceof Error ? e.message : "Unknown error",
  );
  return json(
    { error: "Не удалось сохранить изменения. Попробуйте ещё раз." },
    500,
  );
}
export async function GET() {
  try {
    const u = await currentUser();
    if (!u) return json({ error: "Требуется вход" }, 401);
    await limit("sync:" + u.id, 1800);
    return json(await snapshot(u));
  } catch (e) {
    return error(e);
  }
}
// Actions that change visible state. Every successful one wakes the other
// devices of the workspace through /api/events.
const MUTATING = new Set([
  "profile",
  "preferences",
  "device-key",
  "device-revoke",
  "create-chat",
  "create-channel",
  "channel-join",
  "channel-leave",
  "add-contact",
  "remove-contact",
  "chat-edit",
  "chat-delete",
  "chat-pin",
  "chat-mute",
  "chat-timer",
  "send",
  "edit-message",
  "delete-message",
  "delete-messages",
  "react",
  "pin-message",
  "forward-message",
  "save-message",
  "mark-views",
  "read",
  "typing",
  "call-start",
  "call-answer",
  "call-end",
  "call-delete",
  "push-subscribe",
  "push-unsubscribe",
  "admin-edit",
  "admin-delete",
]);
export async function POST(req: NextRequest) {
  const info: { workspace?: string; action?: string } = {};
  const response = await handlePost(req, info);
  if (response.ok && info.workspace && MUTATING.has(info.action || ""))
    publish(info.workspace);
  return response;
}
async function handlePost(
  req: NextRequest,
  info: { workspace?: string; action?: string },
) {
  try {
    const fetchSite = req.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")
      return json({ error: "Запрос с другого сайта запрещён" }, 403);
    const origin = req.headers.get("origin");
    if (origin) {
      let originHost: string;
      try {
        originHost = new URL(origin).host;
      } catch {
        return json({ error: "Некорректный источник запроса" }, 403);
      }
      if (
        ![
          req.nextUrl.host,
          req.headers.get("host"),
          req.headers.get("x-forwarded-host"),
        ].includes(originHost)
      )
        return json({ error: "Запрос с другого сайта запрещён" }, 403);
    }
    const cookiePolicy = sessionCookiePolicy(req);
    const declaredLength = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > 6600000)
      fail("Размер файла не должен превышать 4 МБ", 413);
    const source = await readBody(req, 6600000);
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(source);
    } catch {
      throw new ApiError("Некорректный запрос");
    }
    const action = value(b.action, 40);
    // Only a trusted reverse proxy may report the client address; otherwise
    // anyone can dodge the login throttle by spoofing the header.
    const ip =
      process.env.TRUST_PROXY === "true"
        ? req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local"
        : "local";
    if (action === "logout") {
      await logout(cookiePolicy);
      return json({ ok: true });
    }
    let u = await currentUser();
    if (action === "handoff-login") {
      // Code shown in Safari, typed into the installed iOS app.
      await limit("handoff:" + ip, 20);
      await limit("handoff-global", 300);
      const code = value(b.code, 20)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
      if (code.length !== 6) throw new ApiError("Введите 6 символов кода");
      const [h] = await db
        .delete(loginHandoffs)
        .where(eq(loginHandoffs.code, digest("handoff:" + code)))
        .returning();
      if (!h || h.expiresAt.getTime() <= Date.now())
        throw new ApiError("Код неверный или устарел", 401);
      await logout(cookiePolicy);
      await session(h.userId, cookiePolicy);
      return json({ ok: true });
    }
    if (action === "login") {
      // Login is by @ID handle only.
      const rawLogin =
        typeof b.login === "string"
          ? b.login
          : typeof b.handle === "string"
            ? b.handle
            : "";
      const login = rawLogin.trim().replace(/^@+/, "").toLowerCase();
      await limit("login:" + ip, 65);
      await limit("account:" + (login || "unknown"), 20);
      const [p] = login
        ? await db
            .select()
            .from(users)
            .where(eq(users.handle, login))
            .limit(1)
        : [];
      if (!p || !checkPassword(b.password, p.password || DUMMY_PASSWORD_HASH)) {
        void logSecurity("login_failed", p?.id ?? null, ip, login || null);
        throw new ApiError("Неверный логин или пароль", 401);
      }
      void logSecurity("login_ok", p.id, ip, login || null);
      await logout(cookiePolicy);
      await session(p.id, cookiePolicy);
      return json({ ok: true });
    }
    if (action === "register") {
      await limit("register:" + ip, 35);
      const inviteRaw =
        typeof b.invite === "string" ? b.invite.trim() : "";
      let invite: typeof invites.$inferSelect | undefined;
      if (inviteRaw) {
        [invite] = await db
          .select()
          .from(invites)
          .where(eq(invites.token, digest(inviteRaw)))
          .limit(1);
        if (
          !invite ||
          invite.usedAt ||
          invite.expiresAt.getTime() <= Date.now()
        ) {
          void logSecurity("invite_failed", null, ip, "bad-or-used-invite");
          fail("Приглашение недействительно или уже использовано", 403);
        }
      }
      // Accounts are created by an administrator; a public sign-up form does
      // not exist. An invite link is the only self-service path.
      if (!invite)
        fail(
          "Самостоятельная регистрация закрыта: аккаунт создаёт администратор",
          403,
        );
      const handleRaw =
          typeof b.login === "string" && b.login.trim()
            ? b.login
            : typeof b.handle === "string"
              ? b.handle
              : "";
      const handle = handleRaw.trim().replace(/^@+/, "").toLowerCase();
      if (!/^[a-z0-9_]{3,32}$/.test(handle))
        fail("ID: 3–32 символа, латиница, цифры и подчёркивание");
      // @611 is the reserved superuser identity (see isSuperuser): only the
      // environment bootstrap may claim it, never an invite registration.
      if (handle === "611") fail("Этот ID зарезервирован", 403);
      const password = hashPassword(b.password),
        name = value(b.name, 60, 2);
      const id = await db.transaction(async (tx) => {
        // Serialize first-user registration and environment bootstrap so only
        // one account can ever claim the initial administrator role.
        await tx.execute(sql`select pg_advisory_xact_lock(611611001)`);
        const [exists] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.handle, handle))
          .limit(1);
        if (exists) fail("Этот ID уже занят", 409);
        const [total] = await tx
          .select({ value: sql<number>`count(*)::int` })
          .from(users);
        const userId = randomUUID();
        await tx.insert(users).values({
          id: userId,
          workspace:
            invite?.workspace ||
            process.env.TRACT_WORKSPACE_ID?.trim() ||
            "tract-main",
          name,
          handle,
          password,
          avatar: "",
          bio: "",
          role: invite?.role || (total.value === 0 ? "admin" : "user"),
          demo: false,
          preferences: {
            notifications: false,
            sounds: false,
            enterSend: true,
            animations: true,
          },
        });
        const savedId = randomUUID();
        await tx.insert(chats).values({
          id: savedId,
          name: "Избранное",
          kind: "saved",
          avatar: "group:saved",
          owner: userId,
        });
        await tx.insert(members).values({ chatId: savedId, userId });
        // Every new account is subscribed to the official Tract channel.
        const [tractChannel] = await tx
          .select({ id: chats.id })
          .from(chats)
          .where(eq(chats.id, TRACT_CHANNEL_ID))
          .limit(1);
        if (tractChannel)
          await tx
            .insert(members)
            .values({ chatId: TRACT_CHANNEL_ID, userId })
            .onConflictDoNothing();
        if (invite) {
          const [claimed] = await tx
            .update(invites)
            .set({ usedAt: new Date(), usedBy: userId })
            .where(
              and(eq(invites.token, invite.token), isNull(invites.usedAt)),
            )
            .returning({ token: invites.token });
          if (!claimed) fail("Приглашение уже использовано", 409);
        }
        return userId;
      });
      await logout(cookiePolicy);
      await session(id, cookiePolicy);
      void logSecurity("register_ok", id, ip, handle);
      return json({ ok: true });
    }
    if (action === "recovery-redeem") {
      await limit("recovery-redeem:" + ip, 20);
      const rawLogin =
        typeof b.login === "string"
          ? b.login
          : typeof b.handle === "string"
            ? b.handle
            : "";
      const login = rawLogin.trim().replace(/^@+/, "").toLowerCase();
      const code = String(b.code || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "");
      const nextPassword = value(b.password, 128, 8);
      if (!login || code.length < 8) fail("Введите ID и код восстановления");
      const [p] = await db
        .select()
        .from(users)
        .where(eq(users.handle, login))
        .limit(1);
      if (!p) throw new ApiError("Пользователь не найден", 404);
      await limit("recovery-account:" + p.id, 10);
      const codeHash = digest("recovery:" + code);
      const [row] = await db
        .select()
        .from(recoveryCodes)
        .where(
          and(
            eq(recoveryCodes.userId, p.id),
            eq(recoveryCodes.codeHash, codeHash),
            isNull(recoveryCodes.usedAt),
          ),
        )
        .limit(1);
      if (!row) {
        void logSecurity("recovery_failed", p.id, ip, login || null);
        throw new ApiError("Код восстановления недействителен", 401);
      }
      await db.transaction(async (tx) => {
        // Claim the code atomically so two concurrent redeems cannot both win.
        const [claimed] = await tx
          .update(recoveryCodes)
          .set({ usedAt: new Date() })
          .where(
            and(eq(recoveryCodes.id, row.id), isNull(recoveryCodes.usedAt)),
          )
          .returning({ id: recoveryCodes.id });
        if (!claimed) fail("Код восстановления недействителен", 401);
        await tx
          .update(users)
          .set({ password: hashPassword(nextPassword) })
          .where(eq(users.id, p.id));
        await tx.delete(sessions).where(eq(sessions.userId, p.id));
      });
      void logSecurity("recovery_ok", p.id, ip, login || null);
      return json({ ok: true });
    }
    if (!u) throw new ApiError("Сессия завершена. Войдите ещё раз.", 401);
    const me = u;
    const uid = me.id;
    info.workspace = me.workspace;
    info.action = action;
    const allowAdmin = () => {
      if (me.role !== "admin") {
        void logSecurity("admin_forbidden", uid, ip, action);
        fail("Нужны права администратора", 403);
      }
    };
    // Only the reserved @611 superuser manages accounts. Delegated
    // administrators may view the user list and mint invites, nothing else.
    const allowSuperuser = () => {
      if (!isSuperuser(me)) {
        void logSecurity("admin_forbidden", uid, ip, action);
        fail("Только суперюзер @611 может выполнять это действие", 403);
      }
    };
    const getChat = () => access(uid, b.chatId);
    const originUrl =
      "https://" +
      (req.headers.get("x-forwarded-host") ||
        req.headers.get("host") ||
        req.nextUrl.host);
    const push = (c: typeof chats.$inferSelect) =>
      after(() =>
        notifyChat(
          c.id,
          uid,
          c.kind === "group" || c.kind === "channel" ? c.name : me.name,
          c.kind === "secret",
          originUrl,
        ),
      );
    if (action === "push-config") {
      const k = await vapid();
      return json({ publicKey: k.publicKey });
    }
    if (action === "push-subscribe") {
      await limit("push:" + uid, 30);
      await subscribe(uid, b.subscription);
      return json({ ok: true });
    }
    if (action === "push-unsubscribe") {
      await db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, uid),
            eq(pushSubscriptions.endpoint, value(b.endpoint, 1800)),
          ),
        );
      return json({ ok: true });
    }
    if (action === "typing") {
      const { chat } = await getChat();
      // Subscribers never type in a channel; keep the read receipts quiet.
      if (chat.kind === "channel") return json({ ok: true });
      await db
        .update(members)
        .set({ typingAt: new Date() })
        .where(and(eq(members.userId, uid), eq(members.chatId, chat.id)));
      return json({ ok: true });
    }
    if (action === "chat-timer") {
      const { chat } = await getChat();
      const sec = Number(b.seconds);
      if (chat.kind !== "secret" || ![0, 30, 300, 3600, 86400].includes(sec))
        fail("Недопустимый таймер");
      await db
        .update(chats)
        .set({ timerSeconds: sec })
        .where(eq(chats.id, chat.id));
      return json({ ok: true });
    }
    const getMessage = () => messageAccess(uid, b.id);
    if (action === "handoff-create") {
      await limit("handoff-create:" + uid, 30);
      await db
        .delete(loginHandoffs)
        .where(
          or(
            eq(loginHandoffs.userId, uid),
            lte(loginHandoffs.expiresAt, new Date()),
          ),
        );
      // No 0/O/1/I/L so the code is easy to retype; 248 = 8 * 31 avoids bias.
      const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
      const expiresAt = new Date(Date.now() + 15 * 60000);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = Array.from(randomBytes(32))
          .filter((n) => n < 248)
          .slice(0, 6)
          .map((n) => alphabet[n % alphabet.length])
          .join("");
        if (code.length !== 6) continue;
        const inserted = await db
          .insert(loginHandoffs)
          .values({ code: digest("handoff:" + code), userId: uid, expiresAt })
          .onConflictDoNothing()
          .returning();
        if (inserted.length)
          return json({ code, expiresAt: expiresAt.toISOString() });
      }
      fail("Не удалось создать код, попробуйте ещё раз", 500);
    }
    if (action === "invite-create") {
      allowAdmin();
      await limit("invite:" + uid, 40);
      const token = randomBytes(24).toString("base64url"),
        expiresAt = new Date(Date.now() + 7 * 86400000);
      await db.insert(invites).values({
        token: digest(token),
        workspace: me.workspace,
        createdBy: uid,
        role: "user",
        expiresAt,
      });
      void logSecurity("invite_created", uid, ip, null);
      return json({ token, expiresAt: expiresAt.toISOString() });
    }
    if (action === "change-password") {
      await limit("password:" + uid, 30);
      const next = value(b.next, 128, 8);
      if (!checkPassword(b.current, me.password))
        fail("Текущий пароль неверен", 403);
      await db
        .update(users)
        .set({ password: hashPassword(next) })
        .where(eq(users.id, uid));
      const current = digest(req.cookies.get("tract_session")?.value || "");
      await db
        .delete(sessions)
        .where(and(eq(sessions.userId, uid), ne(sessions.token, current)));
      return json({ ok: true });
    }
    if (action === "recovery-codes-status") {
      const rows = await db
        .select({ usedAt: recoveryCodes.usedAt })
        .from(recoveryCodes)
        .where(eq(recoveryCodes.userId, uid));
      return json({
        total: rows.length,
        unused: rows.filter((row) => !row.usedAt).length,
      });
    }
    if (action === "recovery-codes-generate") {
      await limit("recovery-generate:" + uid, 5);
      await db
        .delete(recoveryCodes)
        .where(
          and(eq(recoveryCodes.userId, uid), isNull(recoveryCodes.usedAt)),
        );
      const codes: string[] = [];
      for (let i = 0; i < 8; i++) {
        const code = randomBytes(6).toString("hex").toUpperCase();
        codes.push(code);
        await db.insert(recoveryCodes).values({
          id: randomUUID(),
          userId: uid,
          codeHash: digest("recovery:" + code),
        });
      }
      return json({ codes });
    }
    if (action === "recovery-codes-revoke") {
      await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, uid));
      return json({ ok: true });
    }
    if (action === "profile") {
      const changes: Partial<typeof users.$inferInsert> = {};
      if (typeof b.name === "string") changes.name = value(b.name, 60, 2);
      if (typeof b.bio === "string") changes.bio = value(b.bio, 180, 0);
      if (typeof b.email === "string") {
        const raw = b.email.trim();
        if (raw) {
          if (raw.length > 254) fail("Некорректный email");
          const email = raw.toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            fail("Некорректный email");
          const [clash] = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.email, email), ne(users.id, uid)))
            .limit(1);
          if (clash) fail("Этот email уже используется", 409);
          changes.email = email;
        } else {
          changes.email = null;
        }
      }
      if (typeof b.handle === "string") {
        const handle = b.handle
          .trim()
          .replace(/^@+/, "")
          .toLowerCase();
        // The reserved @611 superuser identity must never be renamed or
        // cleared — it is the root of the workspace role model.
        if (me.handle === "611" && handle !== "611")
          fail("ID @611 нельзя изменить", 403);
        if (handle === "611" && me.handle !== "611")
          fail("Этот ID зарезервирован", 403);
        if (handle && !/^[a-z0-9_]{3,32}$/.test(handle))
          fail("ID: 3–32 символа, латиница, цифры и подчёркивание");
        if (handle) {
          const [clash] = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.handle, handle), ne(users.id, uid)))
            .limit(1);
          if (clash) fail("Этот ID уже занят", 409);
        }
        changes.handle = handle || null;
      }
      if (typeof b.discoverable === "boolean")
        changes.discoverable = b.discoverable;
      if (typeof b.avatar === "string") {
        const avatar = b.avatar.trim();
        if (!avatar) {
          await db.delete(avatars).where(eq(avatars.userId, uid));
          changes.avatar = "";
        } else {
          // The client sends an already squared JPEG data URL. Keep the bytes,
          // not the base64 copy, so a photo costs 25% less than the data URL.
          const match =
            /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(
              avatar,
            );
          if (!match) fail("Фото профиля не подходит — выберите другое");
          const data = Buffer.from(match![2], "base64");
          if (!data.byteLength || data.byteLength > 512 * 1024)
            fail("Фото профиля не подходит — выберите другое", 413);
          const mime = "image/" + match![1].toLowerCase();
          const etag = createHash("sha256")
            .update(data)
            .digest("hex")
            .slice(0, 12);
          await db
            .insert(avatars)
            .values({ userId: uid, mime, data, etag })
            .onConflictDoUpdate({
              target: avatars.userId,
              set: { mime, data, etag, updatedAt: new Date() },
            });
          changes.avatar = `/api/avatar/${uid}?v=${etag}`;
        }
      }
      if (!Object.keys(changes).length) fail("Нет изменений профиля");
      await db.update(users).set(changes).where(eq(users.id, uid));
      return json({ ok: true });
    }
    if (action === "preferences") {
      const key = value(b.key, 24);
      const booleanKeys = [
        "notifications",
        "sounds",
        "animations",
        "onlineStatus",
      ];
      if (!booleanKeys.includes(key) && key !== "avatarVisibility")
        fail("Неизвестная настройка");
      if (booleanKeys.includes(key)) {
        if (typeof b.enabled !== "boolean")
          fail("Неизвестная настройка");
      } else if (
        !["none", "contacts", "everyone"].includes(b.enabled as string)
      )
        fail("Неизвестная настройка");
      await db
        .update(users)
        .set({
          preferences: { ...me.preferences, [key]: b.enabled as string | boolean },
        })
        .where(eq(users.id, uid));
      return json({ ok: true });
    }
    if (action === "sessions-list") {
      const current = digest(req.cookies.get("tract_session")?.value || "");
      const rows = await db
        .select({
          token: sessions.token,
          agent: sessions.agent,
          createdAt: sessions.createdAt,
          expires: sessions.expires,
        })
        .from(sessions)
        .where(eq(sessions.userId, uid));
      return json({
        sessions: rows
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((row) => ({
            current: row.token === current,
            agent: row.agent,
            createdAt: row.createdAt.toISOString(),
          })),
      });
    }
    if (action === "sessions-end-others") {
      const current = digest(req.cookies.get("tract_session")?.value || "");
      await db
        .delete(sessions)
        .where(and(eq(sessions.userId, uid), ne(sessions.token, current)));
      return json({ ok: true });
    }
    if (action === "device-key") {
      // Multi-device secret identities: every device registers its own
      // X25519 public key under a device id derived from that key.
      // Registering a device never replaces another device's key.
      const publicKey = value(b.publicKey, 100);
      if (!/^[A-Za-z0-9+/]{43}=$/.test(publicKey)) fail("Некорректный ключ");
      const deviceId =
        typeof b.deviceId === "string" && b.deviceId.trim()
          ? value(b.deviceId.trim(), 80)
          : "primary";
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(deviceId))
        fail("Некорректный идентификатор устройства");
      const deviceName =
        typeof b.name === "string" ? value(b.name, 80, 0) : "";
      const [saved] = await db
        .select({ id: users.id, publicKey: users.publicKey })
        .from(users)
        .where(eq(users.id, uid))
        .limit(1);
      const isNew = await db.transaction(async (tx) => {
        const [sameDevice] = await tx
          .select({
            deviceId: userDevices.deviceId,
            publicKey: userDevices.publicKey,
          })
          .from(userDevices)
          .where(
            and(
              eq(userDevices.userId, uid),
              eq(userDevices.deviceId, deviceId),
            ),
          )
          .limit(1);
        // A device slot is bound to the key it first registered with; a
        // different key under the same id must not silently orphan the
        // private key matching the published one.
        if (sameDevice && sameDevice.publicKey !== publicKey)
          fail("Устройство уже зарегистрировано с другим ключом", 409);
        if (!sameDevice) {
          // Keep the device list bounded; evict the stalest non-primary
          // registration instead of refusing a genuinely new device.
          const rows = await tx
            .select()
            .from(userDevices)
            .where(eq(userDevices.userId, uid))
            .orderBy(userDevices.lastSeenAt);
          if (rows.length >= 20) {
            const victim =
              rows.find((r) => r.publicKey !== saved?.publicKey) || rows[0];
            if (victim)
              await tx
                .delete(userDevices)
                .where(
                  and(
                    eq(userDevices.userId, uid),
                    eq(userDevices.deviceId, victim.deviceId),
                  ),
                );
          }
        }
        await tx
          .insert(userDevices)
          .values({
            userId: uid,
            deviceId,
            publicKey,
            name: deviceName,
            lastSeenAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [userDevices.userId, userDevices.deviceId],
            set: {
              publicKey,
              lastSeenAt: new Date(),
              ...(deviceName ? { name: deviceName } : {}),
            },
          });
        // Legacy primary key: set once, never overwritten by other devices.
        await tx
          .update(users)
          .set({ publicKey })
          .where(and(eq(users.id, uid), isNull(users.publicKey)));
        return !sameDevice;
      });
      if (isNew) void logSecurity("device_key", uid, ip, deviceId.slice(0, 64));
      return json({ ok: true, deviceId });
    }
    if (action === "device-revoke") {
      const deviceId = value(b.deviceId, 80);
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(deviceId))
        fail("Некорректный идентификатор устройства");
      await db
        .delete(userDevices)
        .where(
          and(eq(userDevices.userId, uid), eq(userDevices.deviceId, deviceId)),
        );
      void logSecurity("device_revoke", uid, ip, deviceId.slice(0, 64));
      return json({ ok: true });
    }
    if (action === "lookup") {
      await limit("lookup:" + uid, 120);
      const raw = String(
        typeof b.query === "string"
          ? b.query
          : typeof b.handle === "string"
            ? b.handle
            : "",
      ).trim();
      const handle = raw.replace(/^@+/, "").toLowerCase();
      if (!/^[a-z0-9_]{3,32}$/.test(handle))
        throw new ApiError("Введите @ID", 400);
      const [p] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.handle, handle),
            eq(users.discoverable, true),
          ),
        )
        .limit(1);
      if (!p)
        throw new ApiError(
          "Пользователь с таким ID не найден или скрыт из поиска",
          404,
        );
      if (p.id === uid) throw new ApiError("Это ваш собственный ID", 400);
      const viewerContacts = await db
        .select({ contactId: contacts.contactId })
        .from(contacts)
        .where(eq(contacts.ownerId, me.id));
      const [person] = await publicUsersWithDevices([p]);
      person.avatar = visibleAvatar(p, me.id, new Set(viewerContacts.map((r) => r.contactId)));
      return json({ person });
    }
    if (action === "search") {
      // Instant discovery: the client debounces keystrokes and asks on
      // nearly every letter. People are matched by handle or name and
      // channels by name; only users who opted into being found appear.
      await limit("search:" + uid, 600);
      const q = String(typeof b.query === "string" ? b.query : "")
        .trim()
        .replace(/^@+/, "")
        .toLowerCase()
        .slice(0, 64);
      if (!q) return json({ people: [], channels: [] });
      const esc = q.replace(/[%_\\]/g, "\\$&");
      const contains = `%${esc}%`;
      const startsWith = `${esc}%`;
      const userRows = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.discoverable, true),
            ne(users.id, uid),
            or(
              sql`lower(${users.handle}) like ${contains}`,
              sql`lower(${users.name}) like ${contains}`,
            ),
          ),
        )
        .orderBy(
          sql`case
            when lower(${users.handle}) = ${q} then 0
            when lower(${users.handle}) like ${startsWith} then 1
            when lower(${users.handle}) like ${contains} then 2
            when lower(${users.name}) like ${startsWith} then 3
            else 4
          end`,
          sql`lower(${users.name})`,
        )
        .limit(8);
      const viewerContacts = await db
        .select({ contactId: contacts.contactId })
        .from(contacts)
        .where(eq(contacts.ownerId, me.id));
      const contactSet = new Set(viewerContacts.map((r) => r.contactId));
      const people = await publicUsersWithDevices(userRows);
      const byId = new Map(userRows.map((u) => [u.id, u]));
      for (const person of people) {
        const row = byId.get(person.id);
        if (row) person.avatar = visibleAvatar(row, me.id, contactSet);
      }
      const workspaceIds = (
        await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.workspace, me.workspace))
      ).map((r) => r.id);
      const chanRows = await db
        .select({
          id: chats.id,
          name: chats.name,
          avatar: chats.avatar,
          description: chats.description,
        })
        .from(chats)
        .where(
          and(
            eq(chats.kind, "channel"),
            or(
              eq(chats.id, TRACT_CHANNEL_ID),
              workspaceIds.length
                ? inArray(chats.owner, workspaceIds)
                : eq(chats.id, ""),
            ),
            sql`lower(${chats.name}) like ${contains}`,
          ),
        )
        .orderBy(sql`lower(${chats.name})`)
        .limit(8);
      let channels: {
        id: string;
        name: string;
        avatar: string;
        description: string;
        memberCount: number;
        joined: boolean;
      }[] = [];
      if (chanRows.length) {
        const ids = chanRows.map((c) => c.id);
        const optOuts = await db
          .select({ chatId: channelOptOuts.chatId })
          .from(channelOptOuts)
          .where(eq(channelOptOuts.userId, uid));
        const optSet = new Set(optOuts.map((o) => o.chatId));
        const counts = await db
          .select({
            chatId: members.chatId,
            n: sql<number>`count(*)::int`,
          })
          .from(members)
          .where(inArray(members.chatId, ids))
          .groupBy(members.chatId);
        const countMap = new Map(counts.map((c) => [c.chatId, c.n]));
        const mine = await db
          .select({ chatId: members.chatId })
          .from(members)
          .where(
            and(inArray(members.chatId, ids), eq(members.userId, uid)),
          );
        const joinedSet = new Set(mine.map((m) => m.chatId));
        channels = chanRows
          .filter((c) => !optSet.has(c.id))
          .map((c) => ({
            ...c,
            memberCount: countMap.get(c.id) || 0,
            joined: joinedSet.has(c.id),
          }));
      }
      return json({ people, channels });
    }
    if (action === "secret-send") {
      // One logical message fans out to one envelope copy per recipient
      // device (plus sync copies for the sender's own other devices), so the
      // budget counts API calls rather than logical messages.
      await limit("secret-send:" + uid, 1800);
      const toUser = value(b.toUser, 160),
        kind = value(b.kind, 12),
        chatId = value(b.chatId, 60),
        messageId = b.messageId ? value(b.messageId, 60) : null,
        text = typeof b.text === "string" ? value(b.text, 20000, 0) : "";
      const toDeviceId =
        typeof b.toDeviceId === "string" && b.toDeviceId.trim()
          ? value(b.toDeviceId.trim(), 80)
          : null;
      const fromDeviceId =
        typeof b.fromDeviceId === "string" && b.fromDeviceId.trim()
          ? value(b.fromDeviceId.trim(), 80)
          : null;
      if (
        toDeviceId !== null &&
        !/^[A-Za-z0-9_-]{1,80}$/.test(toDeviceId)
      )
        fail("Некорректный идентификатор устройства");
      if (
        fromDeviceId !== null &&
        !/^[A-Za-z0-9_-]{1,80}$/.test(fromDeviceId)
      )
        fail("Некорректный идентификатор устройства");
      if (
        !["invite", "message", "edit", "delete", "chat-delete"].includes(
          kind,
        )
      )
        fail("Неверный тип секретного события");
      if (!/^[0-9a-f-]{36}$/.test(chatId)) fail("Неверный секретный чат");
      if (kind === "message" && !ENVELOPE_RE.test(text)) {
        void logSecurity("secret_bad_envelope", uid, ip, kind);
        fail("Секретное сообщение должно быть зашифровано");
      }
      if (kind === "edit" && !ENVELOPE_RE.test(text)) {
        void logSecurity("secret_bad_envelope", uid, ip, kind);
        fail("Секретное сообщение должно быть зашифровано");
      }
      if ((kind === "edit" || kind === "delete") && !messageId)
        fail("Не указано сообщение");
      // A sync invite copy addressed to the sender's own other device
      // carries the peer's user id in `text`, because on that device the
      // envelope's `from` is the sender themself. Keep it an id, nothing else.
      if (kind === "invite" && text && !/^[A-Za-z0-9-]{1,160}$/.test(text))
        fail("Неверное приглашение в секретный чат");
      const [target] = await db
        .select({ id: users.id, role: users.role, publicKey: users.publicKey })
        .from(users)
        .where(eq(users.id, toUser))
        .limit(1);
      if (!target) fail("Получатель не найден", 404);
      // The addressed device must be a registered device of the recipient
      // (the synthetic "primary" slot covers legacy single-device clients).
      // Self-addressed copies are the sender's own-device sync stream.
      if (toDeviceId) {
        const addressed =
          toDeviceId === "primary"
            ? Boolean(target.publicKey)
            : Boolean(
                (
                  await db
                    .select({ deviceId: userDevices.deviceId })
                    .from(userDevices)
                    .where(
                      and(
                        eq(userDevices.userId, target.id),
                        eq(userDevices.deviceId, toDeviceId),
                      ),
                    )
                    .limit(1)
                )[0],
              );
        if (!addressed) fail("Получатель не найден", 404);
      }
      // Envelopes are RAM-only and are removed by the recipient device's
      // fetch. Nothing about a secret chat is written to PostgreSQL.
      putSecret({
        id: randomUUID(),
        from: uid,
        fromDeviceId,
        to: toUser,
        toDeviceId,
        kind: kind as "invite" | "message" | "edit" | "delete" | "chat-delete",
        chatId,
        messageId,
        text,
        createdAt: new Date().toISOString(),
      });
      publish(me.workspace);
      return json({ ok: true });
    }
    if (action === "secret-fetch") {
      await limit("secret-fetch:" + uid, 1800);
      const deviceId =
        typeof b.deviceId === "string" && b.deviceId.trim()
          ? value(b.deviceId.trim(), 80)
          : null;
      if (deviceId !== null && !/^[A-Za-z0-9_-]{1,80}$/.test(deviceId))
        fail("Некорректный идентификатор устройства");
      // Queue selection: a modern device takes its own queue; the device
      // that owns the legacy primary key also drains the legacy queues so
      // pre-upgrade envelopes are not stranded. Old clients (no device id)
      // keep the previous behaviour and drain the legacy queues.
      let queueIds: (string | null)[];
      if (!deviceId) {
        queueIds = [null, "primary"];
      } else if (deviceId === "primary") {
        queueIds = ["primary", null];
      } else {
        queueIds = [deviceId];
        const [ownDevice] = await db
          .select({ publicKey: userDevices.publicKey })
          .from(userDevices)
          .where(
            and(
              eq(userDevices.userId, uid),
              eq(userDevices.deviceId, deviceId),
            ),
          )
          .limit(1);
        if (ownDevice && me.publicKey && ownDevice.publicKey === me.publicKey)
          queueIds.push("primary", null);
      }
      const items = takeSecrets(uid, queueIds);
      // Envelopes are one-shot, so the sender's public profile (needed for
      // the name/avatar and the public keys) must ride along with this
      // response. The client only materialises a previously unknown sender
      // when accepting an invite, which is exactly when they become a
      // contact; other kinds use the profile transiently for decryption.
      const senderIds = [...new Set(items.map((item) => item.from))];
      const senderRows = senderIds.length
        ? await db
            .select()
            .from(users)
            .where(inArray(users.id, senderIds))
        : [];
      const senders = await publicUsersWithDevices(senderRows);
      return json({ items, senders });
    }
    if (action === "secret-ack") {
      // Kept for older clients: delivery is already one-shot in takeSecrets().
      await limit("secret-ack:" + uid, 600);
      return json({ ok: true });
    }
    if (action === "create-chat") {
      await limit("chat-create:" + uid, 60);
      const kind = value(b.kind, 12);
      if (kind === "secret")
        fail("Секретные чаты создаются только на устройстве");
      if (!["group", "direct"].includes(kind))
        fail("Неверный тип чата");
      const ids = [
        ...new Set(
          Array.isArray(b.people)
            ? b.people.filter(
                (p): p is string => typeof p === "string" && p !== uid,
              )
            : [],
        ),
      ];
      if (
        !ids.length ||
        ids.length > 60 ||
        (kind !== "group" && ids.length !== 1)
      )
        fail("Выберите участников чата");
      const participants = await db
        .select()
        .from(users)
        .where(
          and(
            inArray(users.id, ids),
          ),
        );
      if (participants.length !== ids.length) fail("Участник не найден");
      // Messenger-style: creating/opening the room alone makes nobody a
      // contact. The peer becomes the sender's contact only with the first
      // message in the direct chat (see "send" below). Clients open new
      // direct chats as device-local drafts and create the room lazily;
      // this endpoint also materialises such a draft on first send/call.
      if (kind !== "group") {
        const rooms = await db
          .select({ id: chats.id })
          .from(members)
          .innerJoin(chats, eq(chats.id, members.chatId))
          .where(and(eq(members.userId, uid), eq(chats.kind, kind)));
        if (rooms.length) {
          const [other] = await db
            .select()
            .from(members)
            .where(
              and(
                inArray(
                  members.chatId,
                  rooms.map((r) => r.id),
                ),
                eq(members.userId, ids[0]),
              ),
            );
          if (other) return json({ id: other.chatId });
        }
      }
      const id = randomUUID(),
        name = kind === "group" ? value(b.name, 70, 2) : participants[0].name;
      await db.transaction(async (t) => {
        await t.insert(chats).values({
          id,
          name,
          kind,
          avatar:
            kind === "group"
              ? "group:" +
                (b.style === "design"
                  ? "design"
                  : b.style === "weekend"
                    ? "weekend"
                    : "alpine")
                             : participants[0].avatar,
          owner: uid,
          description:
            kind === "group" ? value(b.description ?? "", 350, 0) : "",
        });
        await t
          .insert(members)
          .values([uid, ...ids].map((userId) => ({ chatId: id, userId })));
      });
      return json({ id });
    }
    if (action === "create-channel") {
      // Temporarily disabled: channel creation is still in development.
      // Existing channels (posting, editing, leaving) keep working.
      fail("Создание каналов пока в разработке", 403);
      await limit("chat-create:" + uid, 60);
      const name = value(b.name, 70, 2),
        description = value(b.description ?? "", 350, 0);
      const ids = [
        ...new Set(
          Array.isArray(b.people)
            ? b.people.filter(
                (p): p is string => typeof p === "string" && p !== uid,
              )
            : [],
        ),
      ];
      if (ids.length > 60) fail("Слишком много подписчиков");
      const found = ids.length
        ? await db
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                inArray(users.id, ids),
              ),
            )
        : [];
      if (found.length !== ids.length) fail("Участник не найден");
      const id = randomUUID();
      await db.transaction(async (t) => {
        await t.insert(chats).values({
          id,
          name,
          kind: "channel",
          avatar: "group:channel",
          description,
          owner: uid,
        });
        await t
          .insert(members)
          .values([
            { chatId: id, userId: uid },
            ...ids.map((userId) => ({ chatId: id, userId })),
          ])
          .onConflictDoNothing();
      });
      return json({ id });
    }
    if (action === "channel-leave") {
      const { chat } = await getChat();
      if (chat.kind !== "channel") fail("Это не канал", 400);
      if (chat.owner === uid)
        fail("Создатель не может покинуть свой канал", 403);
      await db.transaction(async (t) => {
        await t
          .delete(members)
          .where(and(eq(members.chatId, chat.id), eq(members.userId, uid)));
        await t
          .insert(channelOptOuts)
          .values({ userId: uid, chatId: chat.id })
          .onConflictDoNothing();
      });
      return json({ ok: true });
    }
    if (action === "channel-join") {
      const chatId = value(b.chatId, 60);
      const [ch] = await db
        .select({ id: chats.id, owner: chats.owner })
        .from(chats)
        .where(and(eq(chats.id, chatId), eq(chats.kind, "channel")))
        .limit(1);
      if (!ch) fail("Канал не найден", 404);
      // Chats have no workspace column: the owner's workspace gates joining
      // a private channel. The official Tract channel is global by design.
      if (ch.id !== TRACT_CHANNEL_ID) {
        const [ownerRow] = await db
          .select({ workspace: users.workspace })
          .from(users)
          .where(eq(users.id, ch.owner))
          .limit(1);
        if (!ownerRow || ownerRow.workspace !== me.workspace)
          fail("Канал не найден", 404);
      }
      await db.transaction(async (t) => {
        await t
          .delete(channelOptOuts)
          .where(
            and(
              eq(channelOptOuts.userId, uid),
              eq(channelOptOuts.chatId, chatId),
            ),
          );
        await t
          .insert(members)
          .values({ chatId, userId: uid })
          .onConflictDoNothing();
      });
      return json({ ok: true });
    }
    if (action === "add-contact") {
      await limit("add-contact:" + uid, 240);
      const userId = value(b.userId, 160);
      const [target] = await db
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target || target.id === uid) fail("Пользователь не найден", 404);
      await db
        .insert(contacts)
        .values({ ownerId: uid, contactId: userId })
        .onConflictDoNothing();
      await db
        .delete(contactRemovals)
        .where(
          and(
            eq(contactRemovals.ownerId, uid),
            eq(contactRemovals.contactId, userId),
          ),
        );
      return json({ ok: true });
    }
    if (action === "remove-contact") {
      await limit("add-contact:" + uid, 240);
      const userId = value(b.userId, 160);
      await db
        .delete(contacts)
        .where(and(eq(contacts.ownerId, uid), eq(contacts.contactId, userId)));
      // Remember the removal so the snapshot backfill does not resurrect
      // this contact from shared chat history on the next sync.
      await db
        .insert(contactRemovals)
        .values({ ownerId: uid, contactId: userId })
        .onConflictDoNothing();
      return json({ ok: true });
    }
    if (
      action === "read" ||
      action === "chat-pin" ||
      action === "chat-mute" ||
      action === "chat-unread"
    ) {
      const { chat, member } = await getChat();
      await db
        .update(members)
        .set(
          action === "read"
            ? { unread: 0, readAt: new Date() }
            : action === "chat-unread"
              ? { unread: Math.max(1, member.unread), readAt: new Date(0) }
              : action === "chat-pin"
                ? { pinned: !member.pinned }
                : { muted: !member.muted },
        )
        .where(and(eq(members.chatId, chat.id), eq(members.userId, uid)));
      return json({ ok: true });
    }
    if (action === "mark-views") {
      await limit("views:" + uid, 3000);
      const requested = [
        ...(Array.isArray(b.ids) ? b.ids : []),
        ...(typeof b.id === "string" ? [b.id] : []),
      ].filter(
        (id): id is string => typeof id === "string" && id.length <= 160,
      );
      const ids = [...new Set(requested)].slice(0, 100);
      if (!ids.length) return json({ ok: true, ids: [] });
      // Only posts in channels the viewer actually belongs to can be marked;
      // viewer identities stay server-side and only counts are exposed.
      const rows = await db
        .select({ id: messages.id })
        .from(messages)
        .innerJoin(chats, eq(messages.chatId, chats.id))
        .innerJoin(members, eq(chats.id, members.chatId))
        .where(
          and(
            inArray(messages.id, ids),
            eq(chats.kind, "channel"),
            eq(members.userId, uid),
          ),
        );
      const validIds = [...new Set(rows.map((r) => r.id))];
      if (validIds.length)
        await db
          .insert(messageViews)
          .values(validIds.map((messageId) => ({ messageId, userId: uid })))
          .onConflictDoNothing();
      return json({ ok: true, ids: validIds });
    }
    if (action === "chat-edit") {
      await limit("chat-edit:" + uid, 120);
      const { chat } = await getChat();
      if (
        chat.owner !== uid ||
        (chat.kind !== "group" && chat.kind !== "channel")
      )
        fail("Редактировать может создатель", 403);
      const name = value(b.name, 70, 2),
        description = value(b.description ?? "", 350, 0);
      const personIds = Array.isArray(b.people)
        ? b.people.filter(
            (x): x is string => typeof x === "string" && x !== uid,
          )
        : null;
      if (personIds && personIds.length > 60) fail("Слишком много участников");
      await db.transaction(async (t) => {
        await t
          .update(chats)
          .set({
            name,
            description,
            ...(["alpine", "design", "weekend"].includes(String(b.style))
              ? { avatar: "group:" + String(b.style) }
              : {}),
          })
          .where(eq(chats.id, chat.id));
        if (personIds && chat.kind === "group") {
          const ids = [...new Set([uid, ...personIds])];
          const found = await t
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                inArray(users.id, ids),
              ),
            );
          if (found.length !== ids.length) fail("Участник не найден");
          const old = await t
            .select()
            .from(members)
            .where(eq(members.chatId, chat.id));
          const removed = old
            .filter((m) => !ids.includes(m.userId))
            .map((m) => m.userId);
          if (removed.length)
            await t
              .delete(members)
              .where(
                and(
                  eq(members.chatId, chat.id),
                  inArray(members.userId, removed),
                ),
              );
          await t
            .insert(members)
            .values(ids.map((userId) => ({ userId, chatId: chat.id })))
            .onConflictDoNothing();
        }
      });
      return json({ ok: true });
    }
    if (action === "chat-delete") {
      const { chat } = await getChat();
      if (chat.kind === "saved") fail("Избранное нельзя удалить");
      // A direct chat cannot exist with one participant: removing it on one
      // side has to remove it everywhere, otherwise the other side keeps an
      // orphaned conversation nobody can write into.
      if (chat.kind === "direct" || chat.owner === uid)
        await db.delete(chats).where(eq(chats.id, chat.id));
      else
        await db.transaction(async (t) => {
          await t
            .delete(members)
            .where(and(eq(members.chatId, chat.id), eq(members.userId, uid)));
          // Leaving a channel is remembered so seeding does not re-add it.
          if (chat.kind === "channel")
            await t
              .insert(channelOptOuts)
              .values({ userId: uid, chatId: chat.id })
              .onConflictDoNothing();
        });
      return json({ ok: true });
    }
    if (action === "send") {
      await limit("send:" + uid, 600);
      const { chat } = await getChat();
      if (chat.kind === "secret")
        fail("Секретные сообщения передаются напрямую между устройствами");
      // Channels are broadcast-only: subscribers read, the creator posts.
      if (chat.kind === "channel" && chat.owner !== uid)
        fail("Только создатель канала может публиковать сообщения", 403);
      const type = value(b.type ?? "text", 20);
      // «Статья»: a block document replaces the markup text entirely. The
      // stored text is the document's plain form (see articleFromBody).
      const wantsArticle = b.richJson !== undefined && b.richJson !== null;
      let article: ReturnType<typeof articleFromBody> | null = null;
      if (wantsArticle) {
        if (chat.kind !== "channel" || chat.owner !== uid)
          fail("Статья доступна только владельцу канала", 403);
        if (type !== "text")
          fail("Статья не может иметь отдельный тип вложения");
        article = articleFromBody(b.richJson);
        if (!article.text) fail("Статья пустая");
      }
      const text = article
        ? article.text
        : value(
            b.text ?? "",
            chat.kind === "secret"
              ? 20000
              : chat.kind === "channel"
                ? 10000
                : 6000,
            0,
          );
      if (!["text", "photo", "file", "voice"].includes(type))
        fail("Неверный формат сообщения");
      if (type !== "text") await limit("media-send:" + uid, 30);
      if (type === "text" && !text) fail("Введите сообщение");
      if (
        chat.kind === "secret" &&
        (type !== "text" ||
          !ENVELOPE_RE.test(text))
      )
        fail("Секретные сообщения должны быть зашифрованы на устройстве");
      const media = type === "text" ? null : mediaData(b.media);
      if (type === "photo" && !media?.startsWith("data:image/"))
        fail("Выберите изображение");
      if (type === "voice" && !media?.startsWith("data:audio/"))
        fail("Неверная аудиозапись");
      const id =
        typeof b.id === "string" && /^[0-9a-f-]{36}$/.test(b.id)
          ? b.id
          : randomUUID();
      const replyTo = typeof b.replyTo === "string" ? b.replyTo : null;
      if (replyTo) {
        const r = await messageAccess(uid, replyTo);
        if (r.chat.id !== chat.id) fail("Сообщение из другого чата");
      }
      const authorSignature =
        chat.kind === "channel"
          ? channelSignature(signatureMode(b), me)
          : "";
      await db.transaction(async (t) => {
        const created = await t
          .insert(messages)
          .values({
            id,
            chatId: chat.id,
            senderId: uid,
            text,
            type,
            media,
            fileName: b.fileName ? value(b.fileName, 160) : null,
            duration: Math.min(600, Math.max(0, Number(b.duration) || 0)),
            replyTo,
            expiresAt:
              chat.kind === "secret" && chat.timerSeconds
                ? new Date(Date.now() + chat.timerSeconds * 1000)
                : null,
            authorSignature,
            richJson: article?.json ?? null,
            encrypted: chat.kind === "secret",
          })
          .onConflictDoNothing()
          .returning({ id: messages.id });
        if (created.length) {
          if (media && type === "file")
            await t
              .insert(mediaDeliveries)
              .values({ messageId: id, userId: uid })
              .onConflictDoNothing();
          // The author has seen their own post; subscribers are added only
          // when the post actually becomes visible on their device.
          if (chat.kind === "channel")
            await t
              .insert(messageViews)
              .values({ messageId: id, userId: uid })
              .onConflictDoNothing();
          await t
            .update(members)
            .set({ unread: sql`${members.unread}+1` })
            .where(and(eq(members.chatId, chat.id), ne(members.userId, uid)));
          // First message in a direct chat makes the peer the sender's
          // contact (idempotent thereafter). Opening the chat, a call, or
          // receiving a message never creates a contact by itself.
          if (chat.kind === "direct") {
            const [other] = await t
              .select({ userId: members.userId })
              .from(members)
              .where(
                and(
                  eq(members.chatId, chat.id),
                  ne(members.userId, uid),
                ),
              )
              .limit(1);
            if (other)
              await t
                .insert(contacts)
                .values({ ownerId: uid, contactId: other.userId })
                .onConflictDoNothing();
          }
        }
        await t
          .update(members)
          .set({ typingAt: null })
          .where(and(eq(members.userId, uid), eq(members.chatId, chat.id)));
      });
      push(chat);
      return json({ id });
    }
    if (action === "edit-message" || action === "delete-message") {
      const { message: m, chat } = await getMessage();
      if (action === "delete-message") {
        // Any chat member may delete a message for everyone, except in
        // channels where only the creator moderates publications.
        if (chat.kind === "channel" && chat.owner !== uid)
          fail("Только создатель канала управляет его сообщениями", 403);
        await db.delete(messages).where(eq(messages.id, m.id));
        if (chat.pinId === m.id)
          await db
            .update(chats)
            .set({ pinId: null, pinText: "" })
            .where(eq(chats.id, chat.id));
      } else {
        if (m.senderId !== uid)
          fail("Можно изменять только свои сообщения", 403);
        const replacesMedia =
          typeof b.media === "string" && b.media.length > 0;
        // «Статья» edits carry the block document; its plain form becomes
        // the stored text. An explicit null converts the post back to an
        // ordinary markup post, and a text-only edit of an article clears
        // the document so stale blocks never outlive the new text.
        const wantsArticle = b.richJson !== undefined && b.richJson !== null;
        let article: ReturnType<typeof articleFromBody> | null = null;
        if (wantsArticle) {
          if (chat.kind !== "channel" || chat.owner !== uid)
            fail("Статья доступна только владельцу канала", 403);
          article = articleFromBody(b.richJson);
          if (!article.text && !replacesMedia && !m.media)
            fail("Статья пустая");
        }
        // A media post may keep an empty caption when its attachment is
        // being replaced or already exists; a text-only message may not
        // become empty.
        const text = article
          ? article.text
          : value(
              typeof b.text === "string" ? b.text : "",
              chat.kind === "secret"
                ? 20000
                : chat.kind === "channel"
                  ? 10000
                  : 6000,
              chat.kind === "secret" || (!replacesMedia && !m.media) ? 1 : 0,
            );
        const richJsonUpdate: Record<string, unknown> =
          b.richJson !== undefined
            ? { richJson: article?.json ?? null }
            : m.richJson
              ? { richJson: null }
              : {};
        if (
          chat.kind === "secret" &&
          !ENVELOPE_RE.test(text)
        )
          fail("Требуется шифрование");
        const signatureUpdate =
          chat.kind === "channel" && signatureMode(b) !== undefined
            ? { authorSignature: channelSignature(signatureMode(b), me) }
            : {};
        // Attaching a new file while editing replaces the media, which
        // is what the editor preview showed; omitting it keeps the old.
        const mediaUpdate: Record<string, unknown> = {};
        if (typeof b.media === "string" && b.media) {
          const nextType = value(b.type, 20);
          if (nextType !== "photo" && nextType !== "file")
            fail("Недопустимый тип вложения");
          mediaUpdate.media = mediaData(b.media);
          mediaUpdate.type = nextType;
          mediaUpdate.fileName = b.fileName ? value(b.fileName, 300) : null;
          mediaUpdate.duration = 0;
          mediaUpdate.mediaVersion = sql`${messages.mediaVersion} + 1`;
          // Delivery tracking belonged to the old attachment.
          await db
            .delete(mediaDeliveries)
            .where(eq(mediaDeliveries.messageId, m.id));
        }
        await db
          .update(messages)
          .set({
            text,
            edited: true,
            ...signatureUpdate,
            ...richJsonUpdate,
            ...mediaUpdate,
          })
          .where(eq(messages.id, m.id));
      }
      return json({ ok: true });
    }
    if (action === "delete-messages") {
      await limit("delete-many:" + uid, 120);
      const { chat } = await getChat();
      if (chat.kind === "secret")
        fail("Секретные сообщения удаляются только на устройстве");
      const scope = b.scope === "me" ? "me" : "everyone";
      const ids = Array.isArray(b.ids)
        ? [
            ...new Set(
              b.ids.filter((id): id is string => typeof id === "string"),
            ),
          ].slice(0, 500)
        : null;
      const where = and(
        eq(messages.chatId, chat.id),
        ids ? inArray(messages.id, ids) : undefined,
      );
      if (scope === "me") {
        const rows = await db
          .select({ id: messages.id })
          .from(messages)
          .where(where)
          .limit(20000);
        // Batches keep one INSERT under the Postgres parameter limit.
        for (let start = 0; start < rows.length; start += 500)
          await db
            .insert(messageHidden)
            .values(
              rows
                .slice(start, start + 500)
                .map((row) => ({ messageId: row.id, userId: uid })),
            )
            .onConflictDoNothing();
        return json({ ok: true, removed: rows.length });
      }
      // Any member may remove any message for everyone (channels: creator only).
      if (chat.kind === "channel" && chat.owner !== uid)
        fail("Только создатель канала управляет его сообщениями", 403);
      await db.delete(messages).where(where);
      if (chat.pinId) {
        const [pin] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.id, chat.pinId))
          .limit(1);
        if (!pin)
          await db
            .update(chats)
            .set({ pinId: null, pinText: "" })
            .where(eq(chats.id, chat.id));
      }
      return json({ ok: true });
    }
    if (action === "react") {
      const { message: m } = await getMessage();
      const e = value(b.emoji, 12);
      if (!getReaction(e)) fail("Неизвестная реакция");
      await db.transaction(async (t) => {
        const [r] = await t
          .select({ reactions: messages.reactions })
          .from(messages)
          .where(eq(messages.id, m.id))
          .for("update");
        if (!r) throw new ApiError("Сообщение удалено", 404);
        const ids = r.reactions[e] || [];
        const reactions = {
          ...r.reactions,
          [e]: ids.includes(uid) ? ids.filter((x) => x !== uid) : [...ids, uid],
        };
        await t
          .update(messages)
          .set({ reactions })
          .where(eq(messages.id, m.id));
      });
      return json({ ok: true });
    }
    if (action === "pin-message") {
      const { message: m, chat } = await getMessage();
      if (
        (chat.kind === "group" || chat.kind === "channel") &&
        chat.owner !== uid
      )
        fail("Только создатель чата может закреплять сообщения", 403);
      await db
        .update(chats)
        .set({
          pinId: m.id,
          pinText: m.encrypted
            ? "Секретное сообщение"
            : (
                (chat.kind === "channel" || chat.kind === "saved"
                  ? stripRichText(m.text)
                  : m.text) ||
                m.fileName ||
                "Вложение"
              ).slice(0, 180),
        })
        .where(eq(chats.id, chat.id));
      return json({ ok: true });
    }
    if (action === "forward-message") {
      await limit("forward:" + uid, 300);
      const { message: m, chat: source } = await getMessage();
      const { chat: dest } = await getChat();
      if (m.encrypted || dest.kind === "secret")
        fail("Секретные сообщения нельзя пересылать");
      const media =
        m.type === "sticker"
          ? stickerMedia(m.media)
          : copiedMedia(m.media, b.media);
      const [sender] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, m.senderId));
      const id = randomUUID();
      await db.transaction(async (t) => {
        await t.insert(messages).values({
          ...m,
          id,
          chatId: dest.id,
          senderId: uid,
          // Rich channel markup is flattened when the post leaves rich
          // contexts; forwards to channels/saved keep the formatting.
          text:
            source.kind === "channel" &&
            dest.kind !== "channel" &&
            dest.kind !== "saved"
              ? stripRichText(m.text)
              : m.text,
          // Block documents stay articles only inside channel contexts;
          // elsewhere the plain text above is the whole message.
          richJson: dest.kind === "channel" ? m.richJson : null,
          media,
          createdAt: new Date(),
          forwardedFrom: m.forwardedFrom || sender?.name || "Пользователь",
          authorSignature:
            dest.kind === "channel" ? channelSignature(signatureMode(b), me) : "",
          reactions: {},
          edited: false,
          replyTo: null,
          expiresAt: null,
        });
        if (media)
          await t
            .insert(mediaDeliveries)
            .values({ messageId: id, userId: uid })
            .onConflictDoNothing();
        if (dest.kind === "channel")
          await t
            .insert(messageViews)
            .values({ messageId: id, userId: uid })
            .onConflictDoNothing();
        await t
          .update(members)
          .set({ unread: sql`${members.unread}+1` })
          .where(and(eq(members.chatId, dest.id), ne(members.userId, uid)));
      });
      push(dest);
      return json({ id });
    }
    if (action === "save-message") {
      await limit("save:" + uid, 300);
      const { message: m } = await getMessage();
      if (m.encrypted) fail("Секретные сообщения нельзя пересылать");
      const [r] = await db
        .select({ id: chats.id })
        .from(chats)
        .innerJoin(members, eq(chats.id, members.chatId))
        .where(and(eq(members.userId, uid), eq(chats.kind, "saved")));
      if (!r) throw new ApiError("Избранное не найдено");
      await db.insert(messages).values({
        ...m,
        id: randomUUID(),
        chatId: r.id,
        senderId: uid,
        media:
          m.type === "sticker"
            ? stickerMedia(m.media)
            : copiedMedia(m.media, b.media),
        createdAt: new Date(),
        authorSignature: "",
        reactions: {},
        replyTo: null,
        expiresAt: null,
      });
      return json({ ok: true });
    }
    if (action === "call-delete") {
      await limit("call-delete:" + uid, 60);
      // Bulk-remove finished calls from my history (the «Изм.» mode on the
      // calls screen). Live signaling rows are never deletable, but a call
      // ringing longer than a minute is already shown as missed/cancelled
      // in the snapshot and must be removable too. `all: true` is the
      // «Очистить всё» button: the whole history, not just the snapshot's
      // window of visible rows.
      const clearAll = b.all === true;
      const ids = Array.isArray(b.ids)
        ? [
            ...new Set(
              b.ids.filter(
                (id): id is string =>
                  typeof id === "string" && id.length > 0 && id.length <= 160,
              ),
            ),
          ].slice(0, 200)
        : [];
      if (!clearAll && !ids.length) fail("Нечего удалять");
      const mine = or(eq(calls.caller, uid), eq(calls.callee, uid));
      const finished = or(
        notInArray(calls.status, ["ringing", "connected"]),
        and(
          eq(calls.status, "ringing"),
          lte(calls.createdAt, new Date(Date.now() - 60000)),
        ),
      );
      await db
        .delete(calls)
        .where(
          clearAll
            ? and(mine, finished)
            : and(inArray(calls.id, ids), mine, finished),
        );
      return json({ ok: true });
    }
    if (action === "story-create") {
      await limit("story-create:" + uid, 60);
      const kind = value(b.kind, 12);
      if (!["photo", "video", "text"].includes(kind)) fail("Неверный тип сторис");
      // Telegram publication terms: 6, 12 or 24 hours (24 by default).
      const periodHours = [6, 12, 24].includes(Number(b.periodHours))
        ? Number(b.periodHours)
        : 24;
      // Telegram's base caption limit is 200 characters.
      const text =
        typeof b.text === "string" ? b.text.trim().slice(0, 200) : "";
      let mime: string | null = null;
      let data: Buffer | null = null;
      const rawDuration = Number(b.duration);
      const durationSeconds =
        kind === "video" &&
        Number.isFinite(rawDuration) &&
        rawDuration > 0 &&
        rawDuration <= 60
          ? Math.round(rawDuration)
          : 0;
      if (kind === "photo") {
        const media = mediaData(b.media);
        const comma = media.indexOf(",");
        const mimeType = media.slice(5, comma).replace(/;base64$/i, "").toLowerCase();
        if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mimeType))
          fail("Формат файла не поддерживается");
        mime = mimeType;
        data = Buffer.from(media.slice(comma + 1), "base64");
        if (!data.length || data.length > 4500000)
          fail("Фото слишком большое");
      } else if (kind === "video") {
        // Up to 60 seconds of camera/library video (Telegram parity). The
        // generic mediaData() cap is sized for photos, so video parses its
        // own data URL with a larger ceiling (25 MB of bytes).
        const media = typeof b.media === "string" ? b.media : "";
        const match =
          /^data:(video\/(?:webm|mp4))(?:;codecs=[^;]+)?;base64,[A-Za-z0-9+/=]+$/i.exec(
            media,
          );
        const mimeType = match ? match[1].toLowerCase() : "";
        if (!mimeType || media.length > 36000000)
          fail("Формат видео не поддерживается");
        mime = mimeType;
        data = Buffer.from(media.slice(media.indexOf(",") + 1), "base64");
        if (!data.length || data.length > 25000000)
          fail("Видео слишком большое");
      } else if (!text) {
        fail("Введите текст сторис");
      }
      const id = randomUUID();
      // Opportunistic cleanup; the snapshot sweep does the same every minute.
      await db
        .delete(stories)
        .where(lt(stories.createdAt, new Date(Date.now() - 172800000)));
      await db
        .insert(stories)
        .values({
          id,
          userId: uid,
          kind,
          periodHours,
          text,
          durationSeconds,
          mime,
          data,
        });
      publish(me.workspace);
      return json({ id });
    }
    if (action === "story-delete") {
      await limit("story-delete:" + uid, 60);
      const id = value(b.id, 160);
      const [doomed] = await db
        .select({ filePath: stories.filePath, posterPath: stories.posterPath })
        .from(stories)
        .where(and(eq(stories.id, id), eq(stories.userId, uid)))
        .limit(1);
      await db
        .delete(stories)
        .where(and(eq(stories.id, id), eq(stories.userId, uid)));
      if (doomed) await removeStoryFiles([doomed.filePath, doomed.posterPath]);
      publish(me.workspace);
      return json({ ok: true });
    }
    if (action === "call-start") {
      const { chat } = await getChat(),
        callee = value(b.callee, 160);
      const [peer] = await db
        .select()
        .from(members)
        .where(and(eq(members.chatId, chat.id), eq(members.userId, callee)));
      if (!peer || callee === uid) fail("Выберите собеседника из чата");
      await limit("calls:" + uid, 40);
      const id = randomUUID();
      await db.insert(calls).values({
        id,
        caller: uid,
        callee,
        video: !!b.video,
        offer: { type: "offer", sdp: sessionDescription(b.sdp) },
      });
      after(() => notifyCall(callee, me.name, !!b.video, originUrl, id));
      return json({ id });
    }
    if (action === "ice-config") {
      const iceServers: RTCIceServer[] = [
        { urls: "stun:stun.l.google.com:19302" },
      ];
      const turnUrls = (process.env.TURN_URLS || "")
        .split(",")
        .map((url) => url.trim())
        .filter(Boolean);
      if (turnUrls.length) {
        const authSecret = process.env.TURN_AUTH_SECRET || "";
        let username = process.env.TURN_USERNAME || "";
        let credential = process.env.TURN_CREDENTIAL || "";
        if (authSecret) {
          // TURN REST API: the username embeds an expiry, and the password is
          // HMAC-SHA1(secret, username). A leaked client credential expires.
          username = `${Math.floor(Date.now() / 1000) + 3600}:${uid}`;
          credential = createHmac("sha1", authSecret)
            .update(username)
            .digest("base64");
        }
        if (credential)
          iceServers.push({ urls: turnUrls, username, credential });
      }
      return json({ iceServers });
    }
    if (
      ["call-status", "call-answer", "call-end", "call-ice"].includes(action)
    ) {
      const id = value(b.id, 160);
      const [c] = await db
        .select()
        .from(calls)
        .where(
          and(
            eq(calls.id, id),
            or(eq(calls.caller, uid), eq(calls.callee, uid)),
          ),
        );
      if (!c) throw new ApiError("Звонок не найден", 404);
      if (action === "call-status") return json(c);
      if (action === "call-answer") {
        if (
          c.callee !== uid ||
          c.status !== "ringing" ||
          Date.now() - c.createdAt.getTime() > 65000
        )
          fail("Звонок уже завершён", 409);
        await db
          .update(calls)
          .set({
            answer: { type: "answer", sdp: sessionDescription(b.sdp) },
            status: "connected",
          })
          .where(eq(calls.id, id));
      } else if (action === "call-end") {
        if (["ended", "declined", "missed", "cancelled"].includes(c.status))
          return json({ ok: true });
        await db
          .update(calls)
          .set({
            // "missed" means the person who was called never answered. When
            // the caller hangs up first, the call is cancelled, not missed.
            status:
              c.status === "connected"
                ? "ended"
                : uid === c.caller
                  ? "cancelled"
                  : b.decline
                    ? "declined"
                    : "missed",
            duration:
              c.status === "connected"
                ? Math.max(0, Math.min(86400, Number(b.duration) || 0))
                : 0,
            // Signaling is only needed while the call is alive. Keeping SDP
            // and ICE candidates after it ends would leave a detailed record
            // of the call path in the database for no reason.
            offer: null,
            answer: null,
            candidates: [],
          })
          .where(eq(calls.id, id));
      } else {
        if (c.status !== "ringing" && c.status !== "connected")
          fail("Звонок уже завершён", 409);
        if (
          !b.candidate ||
          JSON.stringify(b.candidate).length > 3000 ||
          c.candidates.length > 300
        )
          fail("Неверный ICE-кандидат");
        await db
          .update(calls)
          .set({
            candidates: sql`${calls.candidates} || ${JSON.stringify([{ from: uid, data: b.candidate }])}::jsonb`,
          })
          .where(eq(calls.id, id));
      }
      return json({ ok: true });
    }
    if (action === "admin-edit" || action === "admin-delete") {
      allowSuperuser();
      const id = value(b.id, 160);
      const [p] = await db
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.workspace, me.workspace)));
      if (!p || id === uid) fail("Свой профиль изменяйте в настройках", 403);
      if (action === "admin-delete") {
        if (p.handle === "611") fail("Этот аккаунт защищён", 403);
        void logSecurity("admin_delete", id, ip, p.handle || p.name);
        await db.transaction(async (t) => {
          await t
            .delete(chats)
            .where(and(eq(chats.owner, id), eq(chats.kind, "saved")));
          await t.update(chats).set({ owner: uid }).where(eq(chats.owner, id));
          await t.delete(users).where(eq(users.id, id));
        });
      } else {
        // Protect the reserved @611 admin identity from losing admin role.
        const targetHandle =
          typeof b.handle === "string"
            ? b.handle.trim().replace(/^@+/, "").toLowerCase()
            : p.handle;
        if (targetHandle === "611" && p.handle !== "611")
          fail("Этот ID зарезервирован", 403);
        const newRole =
          p.handle === "611" ? "admin" : b.role === "admin" ? "admin" : "user";
        await db
          .update(users)
          .set({
            name: value(b.name, 60, 2),
            role: newRole,
            ...(targetHandle && /^[a-z0-9_]{3,32}$/.test(targetHandle)
              ? { handle: targetHandle }
              : {}),
            ...(b.password
              ? { password: hashPassword(b.password), demo: false }
              : {}),
          })
          .where(eq(users.id, id));
        void logSecurity(
          "admin_edit",
          id,
          ip,
          `${p.handle || "-"}->${targetHandle || "-"}:${newRole}`,
        );
      }
      return json({ ok: true });
    }
    if (action === "security-overview") {
      // Security console for administrators: live counts, active calls and the
      // audit trail. Regular users never reach this data.
      allowAdmin();
      const now = Date.now(),
        since24 = new Date(now - 86400000),
        since7 = new Date(now - 7 * 86400000);
      const [
        wsUsers,
        activeCallsAll,
        calls24All,
        recentEvents,
        events7,
        chatRows,
        sessionRows,
        lockoutRows,
      ] = await Promise.all([
          db
            .select({
              id: users.id,
              name: users.name,
              handle: users.handle,
              role: users.role,
              lastSeen: users.lastSeen,
              preferences: users.preferences,
            })
            .from(users)
            .where(eq(users.workspace, me.workspace)),
          db
            .select()
            .from(calls)
            .where(
              or(eq(calls.status, "ringing"), eq(calls.status, "connected")),
            )
            .orderBy(desc(calls.createdAt))
            .limit(50),
          db.select().from(calls).where(gte(calls.createdAt, since24)),
          db
            .select()
            .from(securityEvents)
            .orderBy(desc(securityEvents.createdAt))
            .limit(50),
          db
            .select()
            .from(securityEvents)
            .where(gte(securityEvents.createdAt, since7)),
          db
            .select({ kind: chats.kind })
            .from(chats)
            .innerJoin(users, eq(users.id, chats.owner))
            .where(eq(users.workspace, me.workspace)),
          db
            .select({
              userId: sessions.userId,
              createdAt: sessions.createdAt,
              expires: sessions.expires,
              agent: sessions.agent,
            })
            .from(sessions),
          // Rate-limit counters that are still inside their window: these are
          // the addresses and accounts currently throttled.
          db
            .select({
              key: rateLimits.key,
              count: rateLimits.count,
              starts: rateLimits.starts,
            })
            .from(rateLimits)
            .where(gt(rateLimits.starts, new Date(now - 30 * 60000)))
            .orderBy(desc(rateLimits.count))
            .limit(20),
        ]);
      // Calls carry no workspace column; keep only this workspace's traffic
      // (the @611 console is per-workspace like everything else).
      const wsIds = new Set(wsUsers.map((u) => u.id));
      const inWorkspace = (c: typeof calls.$inferSelect) =>
        wsIds.has(c.caller) || wsIds.has(c.callee);
      const activeCalls = activeCallsAll.filter(inWorkspace);
      const calls24 = calls24All.filter(inWorkspace);
      const byId = new Map(wsUsers.map((u) => [u.id, u]));
      const personLabel = (id: string | null) => {
        if (!id) return null;
        const u = byId.get(id);
        return u ? (u.handle ? "@" + u.handle : u.name) : null;
      };
      const wsSessions = sessionRows.filter((s) => wsIds.has(s.userId));
      const liveSessions = wsSessions.filter((s) => s.expires.getTime() > now);
      const sessions24h = wsSessions.filter(
        (s) => s.createdAt.getTime() >= since24.getTime(),
      ).length;
      const lockouts = lockoutRows.filter(
        (row) => row.count >= 5 && row.starts.getTime() >= now - 15 * 60000,
      );
      // Who is attacked and from where: failed logins grouped by hashed
      // source and by the account the attacker tried.
      const failedLogins7 = events7.filter((e) => e.kind === "login_failed");
      const groupCount = (values: (string | null)[]) => {
        const map = new Map<string, number>();
        for (const item of values)
          if (item) map.set(item, (map.get(item) || 0) + 1);
        return [...map.entries()]
          .map(([label, count]) => ({ label, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8);
      };
      const failureByIp = groupCount(failedLogins7.map((e) => e.ipHash));
      const failureByTarget = groupCount(
        failedLogins7.map((e) => personLabel(e.userId) || e.detail || null),
      );
      const recentSessions = [...liveSessions]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 10)
        .map((s) => ({
          user: personLabel(s.userId),
          agent: s.agent,
          createdAt: s.createdAt.toISOString(),
          expires: s.expires.toISOString(),
        }));
      const countKind = (kind: string, rows = events7) =>
        rows.filter((e) => e.kind === kind).length;
      const countKind24 = (kind: string) =>
        events7.filter(
          (e) => e.kind === kind && e.createdAt.getTime() >= since24.getTime(),
        ).length;
      const distinctIps = (kind: string) =>
        new Set(
          events7
            .filter(
              (e) =>
                e.kind === kind &&
                e.createdAt.getTime() >= since24.getTime() &&
                e.ipHash,
            )
            .map((e) => e.ipHash),
        ).size;
      // Envelope-format census over stored (non-secret) messages: 611.2 is
      // the current forward-secret format, 611.1 only remains decryptable
      // for legacy rows. Secret-chat bodies never reach this table.
      const [[env2], [env1]] = await Promise.all([
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(messages)
          .innerJoin(chats, eq(chats.id, messages.chatId))
          .innerJoin(users, eq(users.id, chats.owner))
          .where(
            and(
              sql`${messages.text} like '611.2.%'`,
              eq(users.workspace, me.workspace),
            ),
          ),
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(messages)
          .innerJoin(chats, eq(chats.id, messages.chatId))
          .innerJoin(users, eq(users.id, chats.owner))
          .where(
            and(
              sql`${messages.text} like '611.1.%'`,
              eq(users.workspace, me.workspace),
            ),
          ),
      ]);
      const failedCalls24 = calls24.filter((c) =>
        ["missed", "cancelled", "declined"].includes(c.status),
      ).length;
      const anomalies: { level: string; title: string; detail: string }[] =
        [];
      const pushAnomaly = (
        level: "warn" | "alert",
        title: string,
        detail: string,
      ) => anomalies.push({ level, title, detail });
      const failedLogins = countKind24("login_failed");
      if (failedLogins >= 20)
        pushAnomaly(
          "alert",
          "Перебор паролей",
          `${failedLogins} неудачных входов за 24 часа`,
        );
      else if (failedLogins >= 5)
        pushAnomaly(
          "warn",
          "Много неудачных входов",
          `${failedLogins} неудачных входов за 24 часа`,
        );
      const loginIps = distinctIps("login_failed");
      if (loginIps >= 3)
        pushAnomaly(
          "warn",
          "Входы с нескольких адресов",
          `${loginIps} разных источника неудачных входов за 24 часа`,
        );
      const recoveryFailed = countKind24("recovery_failed");
      if (recoveryFailed >= 3)
        pushAnomaly(
          "alert",
          "Атака на восстановление доступа",
          `${recoveryFailed} неудачных попыток по кодам восстановления за 24 часа`,
        );
      else if (recoveryFailed > 0)
        pushAnomaly(
          "warn",
          "Неудачное восстановление доступа",
          `${recoveryFailed} неудачных попыток по кодам восстановления за 24 часа`,
        );
      const rateLimited = countKind24("rate_limited");
      if (rateLimited >= 5)
        pushAnomaly(
          "warn",
          "Частые срабатывания лимитов",
          `${rateLimited} блокировок по лимиту попыток за 24 часа`,
        );
      const forbidden = countKind24("admin_forbidden");
      if (forbidden > 0)
        pushAnomaly(
          "warn",
          "Запрещённые действия",
          `${forbidden} попыток действий вне прав за 24 часа`,
        );
      const badInvites = countKind24("invite_failed");
      if (badInvites >= 3)
        pushAnomaly(
          "warn",
          "Перебор ссылок-приглашений",
          `${badInvites} неудачных попыток регистрации по приглашению за 24 часа`,
        );
      const badEnvelopes = countKind24("secret_bad_envelope");
      if (badEnvelopes > 0)
        pushAnomaly(
          "warn",
          "Битые конверты секретных чатов",
          `${badEnvelopes} пакетов с неверным форматом за 24 часа — возможна подмена на канале`,
        );
      if (
        calls24.length >= 5 &&
        failedCalls24 / Math.max(1, calls24.length) > 0.5
      )
        pushAnomaly(
          "warn",
          "Сбои соединений звонков",
          `${failedCalls24} из ${calls24.length} звонков за 24 часа не дошли до разговора. Сервер видит только косвенный признак: провайдеру доступен лишь зашифрованный трафик, прямой «прослушки» он не даёт, а вмешательство ломает соединение`,
        );
      return json({
        stats: {
          totalUsers: wsUsers.length,
          onlineNow: wsUsers.filter(
            (u) =>
              (u.preferences?.onlineStatus !== false &&
                u.lastSeen.getTime() > now - 180000),
          ).length,
          admins: wsUsers.filter((u) => u.role === "admin").length,
          activeCalls: activeCalls.length,
          ringingCalls: activeCalls.filter((c) => c.status === "ringing")
            .length,
          connectedCalls: activeCalls.filter((c) => c.status === "connected")
            .length,
          calls24h: calls24.length,
          failedCalls24h: failedCalls24,
          secretChats: chatRows.filter((c) => c.kind === "secret").length,
          channels: chatRows.filter((c) => c.kind === "channel").length,
          groups: chatRows.filter((c) => c.kind === "group").length,
          envelopes611_2: Number(env2?.n || 0),
          envelopes611_1legacy: Number(env1?.n || 0),
          sessionsLive: liveSessions.length,
          sessions24h,
          lockouts: lockouts.length,
          failedLogins24h: failedLogins,
          failedLogins7d: failedLogins7.length,
          logins24h: countKind24("login_ok"),
          events24h: events7.filter(
            (e) => e.createdAt.getTime() >= since24.getTime(),
          ).length,
          events7d: events7.length,
          inviteFailures24h: badInvites,
          badEnvelopes24h: badEnvelopes,
        },
        activeCalls: activeCalls.map((c) => ({
          id: c.id,
          caller: personLabel(c.caller),
          callee: personLabel(c.callee),
          video: c.video,
          status: c.status,
          duration: c.duration,
          createdAt: c.createdAt.toISOString(),
        })),
        eventsByKind24h: [...new Set(events7.map((e) => e.kind))]
          .map((kind) => ({ kind, count: countKind24(kind) }))
          .filter((x) => x.count > 0)
          .sort((a, b) => b.count - a.count),
        eventsByKind7d: [...new Set(events7.map((e) => e.kind))]
          .map((kind) => ({ kind, count: countKind(kind) }))
          .filter((x) => x.count > 0)
          .sort((a, b) => b.count - a.count),
        failureByIp,
        failureByTarget,
        recentSessions,
        lockoutKeys: lockouts.map((row) => ({
          scope: row.key.split(":")[0],
          count: row.count,
          since: row.starts.toISOString(),
        })),
        events7dTotal: events7.length,
        recentEvents: recentEvents.map((e) => ({
          kind: e.kind,
          user: personLabel(e.userId),
          ipHash: e.ipHash,
          detail: e.detail,
          createdAt: e.createdAt.toISOString(),
        })),
        anomalies,
        generatedAt: new Date(now).toISOString(),
      });
    }
    throw new ApiError("Действие не найдено", 404);
  } catch (e) {
    return error(e);
  }
}
