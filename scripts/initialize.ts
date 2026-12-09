import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "../src/db";
import { users, avatars, chats, members } from "../src/db/schema";
import { hashPassword } from "../src/lib/password";

function normalizePhone(value: string) {
  const phone = value
    .trim()
    .replace(/[\s()\-]/g, "")
    .replace(/^8(?=\d{10}$)/, "+7");
  if (!/^\+?\d{8,15}$/.test(phone))
    throw new Error(
      "BOOTSTRAP_ADMIN_PHONE must be a full international phone number.",
    );
  return phone.startsWith("+") ? phone : `+${phone}`;
}

async function main() {
  const rawPhone = process.env.BOOTSTRAP_ADMIN_PHONE?.trim();
  const rawPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (Boolean(rawPhone) !== Boolean(rawPassword))
    throw new Error(
      "Set both BOOTSTRAP_ADMIN_PHONE and BOOTSTRAP_ADMIN_PASSWORD, or neither.",
    );
  if (rawPassword && rawPassword.length < 12)
    throw new Error(
      "BOOTSTRAP_ADMIN_PASSWORD must have at least 12 characters.",
    );
  if (rawPassword) hashPassword(rawPassword); // Validate before touching existing data.

  const result = await db.transaction(async (tx) => {
    // First-account signup and container bootstrap share the same lock.
    await tx.execute(sql`select pg_advisory_xact_lock(611611001)`);

    const oldDemoUsers = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.demo, true));
    if (oldDemoUsers.length) {
      const ids = oldDemoUsers.map((user) => user.id);
      await tx
        .delete(chats)
        .where(
          or(
            inArray(chats.owner, ids),
            inArray(
              chats.id,
              tx
                .select({ chatId: members.chatId })
                .from(members)
                .where(inArray(members.userId, ids)),
            ),
          ),
        );
      await tx.delete(users).where(inArray(users.id, ids));
    }

    // Fold accounts created by older per-demo workspaces into the real
    // installation workspace, and discard their bundled sample avatars.
    // Secret chats must never live on the server. Remove any legacy rows left
    // by the old implementation; 611/1 envelopes are RAM-only.
    await tx.delete(chats).where(eq(chats.kind, "secret"));
    await tx.execute(sql`drop table if exists tract_secret_relay`);

    const workspace = process.env.TRACT_WORKSPACE_ID?.trim() || "tract-main";
    await tx.update(users).set({
      workspace,
      avatar: sql`case when ${users.avatar} in ('/media/max.jpg','/media/sofia.jpg','/media/artem.jpg','/media/anna.jpg','/media/denis.jpg','/media/lena.jpg','/media/ivan.jpg','/media/masha.jpg') then '' else ${users.avatar} end`,
    });

    // Older builds kept base64 profile photos inline in users.avatar. Move
    // them out of line once, so snapshots stop carrying the picture bytes.
    const legacyAvatars = await tx
      .select({ id: users.id, avatar: users.avatar })
      .from(users)
      .where(sql`${users.avatar} like 'data:image/%'`);
    for (const row of legacyAvatars) {
      const match =
        /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(
          row.avatar,
        );
      const data = match ? Buffer.from(match[2], "base64") : null;
      if (!match || !data?.byteLength) {
        await tx.update(users).set({ avatar: "" }).where(eq(users.id, row.id));
        continue;
      }
      const mime = "image/" + match[1].toLowerCase();
      const etag = createHash("sha256")
        .update(data)
        .digest("hex")
        .slice(0, 12);
      await tx
        .insert(avatars)
        .values({ userId: row.id, mime, data, etag })
        .onConflictDoUpdate({
          target: avatars.userId,
          set: { mime, data, etag, updatedAt: new Date() },
        });
      await tx
        .update(users)
        .set({ avatar: `/api/avatar/${row.id}?v=${etag}` })
        .where(eq(users.id, row.id));
    }

    const saved = await tx
      .select({ userId: members.userId })
      .from(members)
      .innerJoin(chats, eq(chats.id, members.chatId))
      .where(eq(chats.kind, "saved"));
    const savedIds = new Set(saved.map((row) => row.userId));
    const remainingUsers = await tx.select({ id: users.id }).from(users);
    for (const user of remainingUsers) {
      if (savedIds.has(user.id)) continue;
      const id = randomUUID();
      await tx.insert(chats).values({
        id,
        name: "Избранное",
        kind: "saved",
        avatar: "group:saved",
        owner: user.id,
      });
      await tx.insert(members).values({ chatId: id, userId: user.id });
    }

    if (!rawPhone || !rawPassword)
      return {
        removed: oldDemoUsers.length,
        admin: false,
        preserved: remainingUsers.length,
      };
    const number = normalizePhone(rawPhone);
    const [existing] = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.phone, number))
      .limit(1);
    if (existing) {
      if (existing.role !== "admin")
        throw new Error(
          "The configured bootstrap phone belongs to a non-admin account. Refusing to change its role.",
        );
      return {
        removed: oldDemoUsers.length,
        admin: false,
        preserved: remainingUsers.length,
      };
    }
    const [count] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(users);
    if (count.count !== 0)
      return {
        removed: oldDemoUsers.length,
        admin: false,
        preserved: remainingUsers.length,
      };

    const adminHandle =
      (process.env.BOOTSTRAP_ADMIN_LOGIN?.trim() || "admin")
        .replace(/^@+/, "")
        .toLowerCase();
    const id = randomUUID();
    await tx.insert(users).values({
      id,
      workspace,
      name: process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "Tract Administrator",
      handle: adminHandle,
      phone: number,
      password: hashPassword(rawPassword),
      avatar: "",
      bio: "",
      role: "admin",
      demo: false,
      preferences: {
        notifications: false,
        sounds: false,
        compact: false,
        enterSend: true,
        wallpaper: true,
      },
    });
    const savedId = randomUUID();
    await tx.insert(chats).values({
      id: savedId,
      name: "Избранное",
      kind: "saved",
      avatar: "group:saved",
      owner: id,
    });
    await tx.insert(members).values({ chatId: savedId, userId: id });
    return {
      removed: oldDemoUsers.length,
      admin: true,
      preserved: remainingUsers.length + 1,
    };
  });
  if (result.removed)
    console.log(
      `Removed ${result.removed} legacy demo profile(s) and their demo chats.`,
    );
  if (result.admin)
    console.log("Created the configured first administrator account.");
  else
    console.log(
      `Database cleanup complete; preserved ${result.preserved} existing account(s).`,
    );
}

main()
  .catch((error) => {
    console.error(
      "Database initialization failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(() => db.$client.end());
