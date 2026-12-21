import { sql } from "drizzle-orm";
import {
  customType,
  pgTable,
  text,
  boolean,
  integer,
  jsonb,
  timestamp,
  primaryKey,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable(
  "tract_users",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    handle: text("handle"),
    discoverable: boolean("discoverable").notNull().default(true),
    password: text("password"),
    // Код-пароль блокировки приложения — чисто локальный для устройства,
    // как локальный passcode в iOS: хеш живёт только на устройстве
    // (localStorage), сервер о нём не знает и не хранит. Колонку
    // passcode_hash здесь больше нет — при деплое её нужно дропнуть.
    avatar: text("avatar").notNull().default(""),
    bio: text("bio").notNull().default(""),
    role: text("role").notNull().default("user"),
    demo: boolean("demo").notNull().default(false),
    publicKey: text("public_key"),
    lastSeen: timestamp("last_seen", { withTimezone: true })
      .notNull()
      .defaultNow(),
    preferences: jsonb("preferences")
      .$type<Record<string, string | boolean>>()
      .notNull()
      .default({}),
  },
  (t) => [
    index("tract_users_workspace").on(t.workspace),
    uniqueIndex("tract_users_handle_unique")
      .on(t.handle)
      .where(sql`${t.handle} is not null`),
    uniqueIndex("tract_users_email_unique")
      .on(t.email)
      .where(sql`${t.email} is not null`),
  ],
);
// Profile photos live out of line: raw bytes in their own row, addressed by a
// versioned URL, so snapshots stay small and each photo is cached by the browser.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});
export const avatars = pgTable("tract_avatars", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  etag: text("etag").notNull(),
  data: bytea("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
// Registered secret-chat device identities. Each browser/device profile has
// its own X25519 keypair (private key never leaves that device); the server
// stores only the public keys so a sender can encrypt one envelope copy per
// recipient device. users.publicKey remains as the legacy primary key for
// older clients.
export const userDevices = pgTable(
  "tract_user_devices",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    publicKey: text("public_key").notNull(),
    name: text("name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.deviceId] }),
    index("tract_user_devices_user").on(t.userId),
  ],
);
// Blocks by account id, secret-chat device id or the short IP hash from the
// security log. Only the reserved @611 superuser may add or remove them.
export const bans = pgTable(
  "tract_bans",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    reason: text("reason").notNull().default(""),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("tract_bans_kind_value").on(t.kind, t.value)],
);

export const invites = pgTable(
  "tract_invites",
  {
    token: text("token").primaryKey(),
    workspace: text("workspace").notNull(),
    createdBy: text("created_by").notNull(),
    // Set when the External bot hands out the link: who asked for it.
    telegramId: text("telegram_id"),
    telegramUsername: text("telegram_username"),
    telegramName: text("telegram_name"),
    role: text("role").notNull().default("user"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: text("used_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("tract_invites_workspace").on(t.workspace),
    index("tract_invites_telegram").on(t.telegramId),
  ],
);
export const recoveryCodes = pgTable(
  "tract_recovery_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("tract_recovery_codes_user").on(t.userId)],
);

export const sessions = pgTable("tract_sessions", {
  token: text("token").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { withTimezone: true }).notNull(),
  agent: text("agent").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const chats = pgTable("tract_chats", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  avatar: text("avatar").notNull(),
  description: text("description").notNull().default(""),
  owner: text("owner").notNull(),
  timerSeconds: integer("timer_seconds").notNull().default(0),
  pinText: text("pin_text").notNull().default(""),
  pinId: text("pin_id"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const members = pgTable(
  "tract_members",
  {
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    pinned: boolean("pinned").notNull().default(false),
    muted: boolean("muted").notNull().default(false),
    unread: integer("unread").notNull().default(0),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
    typingAt: timestamp("typing_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.chatId, t.userId] }),
    index("tract_members_user").on(t.userId),
  ],
);
// An explicit, exclusive relationship that survives chat deletion. Created when
// a user starts a direct chat with someone (or adds them manually) so the
// directory stays stable until the owner removes the contact themselves.
export const contacts = pgTable(
  "tract_contacts",
  {
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.contactId] }),
    index("tract_contacts_contact").on(t.contactId),
  ],
);
// Contacts the user explicitly removed. The snapshot backfill re-adds any
// direct-chat peer into contacts on every sync, so a removal must be
// remembered here or "remove contact" would not survive one refresh.
export const contactRemovals = pgTable(
  "tract_contact_removals",
  {
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.contactId] }),
    index("tract_contact_removals_contact").on(t.contactId),
  ],
);
// Channels a user explicitly left, so the official Tract channel is not
// silently re-added on the next startup. Membership itself lives in members.
export const channelOptOuts = pgTable(
  "tract_channel_optouts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.chatId] }),
    index("tract_channel_optouts_chat").on(t.chatId),
  ],
);
export const messages = pgTable(
  "tract_messages",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    senderId: text("sender_id").notNull(),
    text: text("text").notNull().default(""),
    type: text("type").notNull().default("text"),
    media: text("media"),
    fileName: text("file_name"),
    duration: integer("duration").notNull().default(0),
    replyTo: text("reply_to"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    forwardedFrom: text("forwarded_from"),
    // Optional channel-post signature shown in the footer ("Имя" or "@id").
    // Stored as the label chosen at publish time so later profile edits do
    // not rewrite already-published posts.
    authorSignature: text("author_signature").notNull().default(""),
    // TipTap JSON document for channel «Статья» posts (block structure:
    // headings, tables, checklists, inline media). Null for ordinary
    // markup posts; `text` always holds the plain/strip version used by
    // chat list previews, search and forwards outside rich contexts.
    richJson: text("rich_json"),
    encrypted: boolean("encrypted").notNull().default(false),
    edited: boolean("edited").notNull().default(false),
    // Bumped whenever an edit replaces the attachment, so the snapshot can
    // hand out a fresh /api/media/<id>?v=N URL instead of a stale cached one.
    mediaVersion: integer("media_version").notNull().default(0),
    reactions: jsonb("reactions")
      .$type<Record<string, string[]>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("tract_messages_chat_date").on(t.chatId, t.createdAt)],
);
// Messages a member removed "only for me": the row stays for everyone else.
export const messageHidden = pgTable(
  "tract_message_hidden",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);
// One row per user per channel post they have actually seen. The snapshot
// exposes only the count; viewer identities never leave the server.
export const messageViews = pgTable(
  "tract_message_views",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId] }),
    index("tract_message_views_user").on(t.userId),
  ],
);
export const mediaDeliveries = pgTable(
  "tract_media_deliveries",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId] }),
    index("tract_media_deliveries_message").on(t.messageId),
  ],
);
export const calls = pgTable("tract_calls", {
  id: text("id").primaryKey(),
  caller: text("caller")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  callee: text("callee")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  video: boolean("video").notNull(),
  status: text("status").notNull().default("ringing"),
  offer: jsonb("offer").$type<{ type: string; sdp: string }>(),
  answer: jsonb("answer").$type<{ type: string; sdp: string }>(),
  candidates: jsonb("candidates")
    .$type<{ from: string; data: RTCIceCandidateInit }[]>()
    .notNull()
    .default([]),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  duration: integer("duration").notNull().default(0),
});
// One-time 6-character codes that move a browser session into the installed
// iOS home-screen app (Safari and the PWA have separate cookie jars).
export const loginHandoffs = pgTable("tract_login_handoffs", {
  code: text("code").primaryKey(), // sha256 of the code, never the code itself
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const rateLimits = pgTable("tract_rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(1),
  starts: timestamp("starts", { withTimezone: true }).notNull().defaultNow(),
});
// Audit trail for the superuser (@611) security overview: failed logins,
// recovery attempts, invite abuse, rate-limit hits and forbidden admin
// actions. IPs are stored only as a short hash (same posture as the digested
// rate-limit keys) so repeat offenders can be correlated without keeping raw
// addresses. user_id deliberately has no FK: the trail must survive account
// deletion. Rows older than 30 days are pruned during snapshot sweeps.
export const securityEvents = pgTable(
  "tract_security_events",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    userId: text("user_id"),
    ipHash: text("ip_hash"),
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("tract_security_events_created").on(t.createdAt),
    index("tract_security_events_kind").on(t.kind),
  ],
);

export const pushSubscriptions = pgTable("tract_push_subscriptions", {
  endpoint: text("endpoint").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  keys: jsonb("keys").$type<{ auth: string; p256dh: string }>().notNull(),
});
// Ledger of seed posts already published to the official Tract channel. The
// container start re-runs the seeding script on every deploy, and without this
// record every restart re-created posts the creator had deleted.
export const seedPosts = pgTable("tract_seed_posts", {
  seed: text("seed").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Stories: 24-hour photo/text posts shown as avatar rings on the chats tab.
// Photo bytes live out of line (like avatars) and are served from
// /api/story/[id]; the snapshot carries only metadata so polling stays cheap.
// Rows older than a day are pruned during snapshot sweeps.
export const stories = pgTable(
  "tract_stories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    // Publication lifetime in hours (Telegram: 6/12/24, 24 by default).
    periodHours: integer("period_hours").notNull().default(24),
    text: text("text").notNull().default(""),
    mime: text("mime"),
    data: bytea("data"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("tract_stories_user_created").on(t.userId, t.createdAt)],
);
export const appKeys = pgTable("tract_app_keys", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
});
