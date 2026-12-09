import "dotenv/config";
import { db } from "../src/db";
import { users, chats, members, messages } from "../src/db/schema";
import { eq, and, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh",
  з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts",
  ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu",
  я: "ya",
};

function slugify(name: string): string {
  const lower = name.trim().toLowerCase();
  let out = "";
  for (const ch of lower) {
    if (TRANSLIT[ch] !== undefined) out += TRANSLIT[ch];
    else if (/[a-z0-9]/.test(ch)) out += ch;
    else out += "_";
  }
  out = out.replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (out.length < 3) out = "user_" + out;
  return out.slice(0, 32);
}

async function main() {
  const allUsers = await db.select().from(users);
  const used = new Set(allUsers.map((u) => u.handle).filter(Boolean) as string[]);

  for (const user of allUsers) {
    if (user.handle) {
      // Ensure @611 stays admin.
      if (user.handle === "611" && user.role !== "admin") {
        await db.update(users).set({ role: "admin" }).where(eq(users.id, user.id));
        console.log(`Restored admin role for @611 (${user.id})`);
      }
      continue;
    }

    let base = slugify(user.name);
    if (!base || base === user.id) base = "user";
    let candidate = base;
    let n = 2;
    while (used.has(candidate) || candidate === user.id) {
      candidate = `${base}_${n}`.slice(0, 32);
      n++;
    }
    used.add(candidate);

    await db.update(users).set({ handle: candidate }).where(eq(users.id, user.id));
    console.log(`User ${user.id} (${user.name}) -> @${candidate}`);

    // Notify the user in their Saved chat.
    const [saved] = await db
      .select({ id: chats.id })
      .from(members)
      .innerJoin(chats, eq(chats.id, members.chatId))
      .where(and(eq(members.userId, user.id), eq(chats.kind, "saved")))
      .limit(1);
    if (saved) {
      await db.insert(messages).values({
        id: randomUUID(),
        chatId: saved.id,
        senderId: user.id,
        text:
          `Вход теперь по ID (логину): @${candidate}. ` +
          `Пароль не изменился. Рекомендуем сменить ID в настройках, ` +
          `чтобы он не совпадал с вашим внутренним идентификатором.`,
        type: "text",
        media: null,
        fileName: null,
        duration: 0,
        replyTo: null,
        expiresAt: null,
        encrypted: false,
        edited: false,
        reactions: {},
        createdAt: new Date(),
      });
    }
  }

  // Ensure @611 admin preserved even if handle missing.
  const [u611] = await db.select().from(users).where(eq(users.handle, "611")).limit(1);
  if (u611 && u611.role !== "admin") {
    await db.update(users).set({ role: "admin" }).where(eq(users.id, u611.id));
    console.log("Restored admin role for @611");
  }

  console.log("Migration complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$client.end());
