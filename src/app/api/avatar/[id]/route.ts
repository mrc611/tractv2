import { eq } from "drizzle-orm";
import { db } from "@/db";
import { avatars } from "@/db/schema";
import { currentUser } from "@/lib/server";

export const dynamic = "force-dynamic";

// Profile photos are served separately from the snapshot and cached by the
// browser for a year: the URL carries the photo's hash, so a new upload is a
// new URL and the old cache entry can never be shown by mistake.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await currentUser();
  if (!user) return new Response("Требуется вход", { status: 401 });
  const { id } = await params;
  const [row] = await db
    .select()
    .from(avatars)
    .where(eq(avatars.userId, id))
    .limit(1);
  if (!row)
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "private, max-age=60" },
    });
  const etag = `"${row.etag}"`;
  if (req.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers: { ETag: etag } });
  return new Response(new Uint8Array(row.data), {
    headers: {
      "Content-Type": row.mime,
      "Content-Length": String(row.data.byteLength),
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
