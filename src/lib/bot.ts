import { timingSafeEqual } from "node:crypto";
import { digest } from "@/lib/server";

// The External bot is not a Tract session: it proves itself with a shared
// secret header instead. The secret never reaches the browser.
const MIN_SECRET = 24;
export const BOT_CREATED_BY = "telegram-bot";

export function botAllowed(request: Request) {
  const expected = (process.env.TELEGRAM_BOT_SECRET || "").trim();
  const given = (request.headers.get("x-bot-secret") || "").trim();
  if (expected.length < MIN_SECRET || !given) return false;
  // Compare fixed-length hashes so the check takes the same time either way.
  return timingSafeEqual(
    Buffer.from(digest(given), "hex"),
    Buffer.from(digest(expected), "hex"),
  );
}
