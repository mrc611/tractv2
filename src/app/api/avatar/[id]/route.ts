import { and, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { avatars, contacts, members, users } from "@/db/schema";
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
  // Same relationship rules as the snapshot directory: workspace admins see
  // everyone in their workspace; anyone else needs a contact either way or
  // a shared chat. Everything else is a 404, so the endpoint cannot be used
  // to probe arbitrary user ids across workspaces.
  if (id !== user.id) {
    const [target] = await db
      .select({ workspace: users.workspace })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    if (!target || target.workspace !== user.workspace)
      return new Response(null, { status: 404 });
    if (user.role !== "admin") {
      const [link] = await db
        .select({ contactId: contacts.contactId })
        .from(contacts)
        .where(
          or(
            and(eq(contacts.ownerId, user.id), eq(contacts.contactId, id)),
            and(eq(contacts.ownerId, id), eq(contacts.contactId, user.id)),
          ),
        )
        .limit(1);
      if (!link) {
        const mine = await db
          .select({ chatId: members.chatId })
          .from(members)
          .where(eq(members.userId, user.id));
        const theirs = new Set(
          (
            await db
              .select({ chatId: members.chatId })
              .from(members)
              .where(eq(members.userId, id))
          ).map((r) => r.chatId),
        );
        if (!mine.some((r) => theirs.has(r.chatId)))
          return new Response(null, { status: 404 });
      }
    }
  }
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
