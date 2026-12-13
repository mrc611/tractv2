import { NextRequest } from "next/server";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/db";
import { invites } from "@/db/schema";
import { digest, logSecurity } from "@/lib/server";

export const dynamic = "force-dynamic";

// The Telegram bot is not a Tract session: it proves itself with a shared
// secret header instead. The secret never reaches the browser.
const MIN_SECRET = 24;
const CREATED_BY = "telegram-bot";
const DEFAULT_HOURS = 24;
const MAX_HOURS = 168;

function allowed(request: NextRequest) {
  const expected = (process.env.TELEGRAM_BOT_SECRET || "").trim();
  const given = (request.headers.get("x-bot-secret") || "").trim();
  if (expected.length < MIN_SECRET || !given) return false;
  // Compare fixed-length hashes so the check takes the same time either way.
  return timingSafeEqual(
    Buffer.from(digest(given), "hex"),
    Buffer.from(digest(expected), "hex"),
  );
}

export async function POST(request: NextRequest) {
  if (!allowed(request))
    return Response.json({ error: "forbidden" }, { status: 403 });

  const base = (process.env.TRACT_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (!base)
    return Response.json({ error: "TRACT_PUBLIC_URL is not set" }, { status: 500 });

  let hours = DEFAULT_HOURS;
  try {
    const body = (await request.json()) as { hours?: unknown };
    const asked = Number(body?.hours);
    if (Number.isFinite(asked) && asked >= 1 && asked <= MAX_HOURS)
      hours = Math.round(asked);
  } catch {
    // An empty body is fine: use the default lifetime.
  }

  const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + hours * 3600000);
  await db.insert(invites).values({
    token: digest(token),
    workspace: process.env.TRACT_WORKSPACE_ID || "tract-main",
    createdBy: CREATED_BY,
    role: "user",
    expiresAt,
  });
  void logSecurity("invite_created", null, null, "telegram-bot");

  return Response.json({
    url: `${base}${basePath}/?invite=${encodeURIComponent(token)}`,
    expiresAt: expiresAt.toISOString(),
    hours,
  });
}
