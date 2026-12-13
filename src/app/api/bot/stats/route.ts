import { NextRequest } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invites, users } from "@/db/schema";
import { BOT_CREATED_BY, botAllowed } from "@/lib/bot";

export const dynamic = "force-dynamic";

// Admin view of the Telegram bot: how many links were handed out, how many
// turned into accounts, and who asked for the latest ones. Only the bot can
// call this endpoint; it proves itself with the shared secret.
export async function POST(request: NextRequest) {
  if (!botAllowed(request))
    return Response.json({ error: "forbidden" }, { status: 403 });

  const [totals] = await db
    .select({
      issued: sql<number>`count(*)::int`,
      used: sql<number>`count(${invites.usedAt})::int`,
      active: sql<number>`count(*) filter (where ${invites.usedAt} is null and ${invites.expiresAt} > now())::int`,
      expired: sql<number>`count(*) filter (where ${invites.usedAt} is null and ${invites.expiresAt} <= now())::int`,
      uniquePeople: sql<number>`count(distinct ${invites.telegramId})::int`,
    })
    .from(invites)
    .where(eq(invites.createdBy, BOT_CREATED_BY));

  const recent = await db
    .select({
      telegramId: invites.telegramId,
      username: invites.telegramUsername,
      name: invites.telegramName,
      createdAt: invites.createdAt,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
      userHandle: users.handle,
      userName: users.name,
    })
    .from(invites)
    .leftJoin(users, eq(users.id, invites.usedBy))
    .where(eq(invites.createdBy, BOT_CREATED_BY))
    .orderBy(desc(invites.createdAt))
    .limit(15);

  return Response.json({ totals, recent });
}
