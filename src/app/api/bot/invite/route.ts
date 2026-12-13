import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { db } from "@/db";
import { invites } from "@/db/schema";
import { BOT_CREATED_BY, botAllowed } from "@/lib/bot";
import { digest, logSecurity } from "@/lib/server";

export const dynamic = "force-dynamic";

const DEFAULT_HOURS = 24;
const MAX_HOURS = 168;

export async function POST(request: NextRequest) {
  if (!botAllowed(request))
    return Response.json({ error: "forbidden" }, { status: 403 });

  const base = (process.env.TRACT_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (!base)
    return Response.json({ error: "TRACT_PUBLIC_URL is not set" }, { status: 500 });

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // An empty body is fine: use the default lifetime.
  }

  let hours = DEFAULT_HOURS;
  const asked = Number(body.hours);
  if (Number.isFinite(asked) && asked >= 1 && asked <= MAX_HOURS)
    hours = Math.round(asked);

  // The bot records who asked for the link, so the admin can see the
  // recipients later. Values are untrusted and only stored when they look
  // like real Telegram fields.
  const telegramId =
    typeof body.telegramId === "string" && /^\d{1,32}$/.test(body.telegramId)
      ? body.telegramId
      : null;
  const rawUsername =
    typeof body.username === "string"
      ? body.username.replace(/^@+/, "").trim()
      : "";
  const telegramUsername = /^[A-Za-z0-9_]{1,64}$/.test(rawUsername)
    ? rawUsername
    : null;
  const rawName =
    typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  const telegramName = rawName || null;

  const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + hours * 3600000);
  await db.insert(invites).values({
    token: digest(token),
    workspace: process.env.TRACT_WORKSPACE_ID || "tract-main",
    createdBy: BOT_CREATED_BY,
    role: "user",
    expiresAt,
    telegramId,
    telegramUsername,
    telegramName,
  });
  void logSecurity("invite_created", null, null, "telegram-bot");

  return Response.json({
    url: `${base}${basePath}/?invite=${encodeURIComponent(token)}`,
    expiresAt: expiresAt.toISOString(),
    hours,
  });
}
