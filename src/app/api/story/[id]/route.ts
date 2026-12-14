import { and, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { contacts, stories, users } from "@/db/schema";
import { currentUser } from "@/lib/server";

export const dynamic = "force-dynamic";

// Story photos are served separately from the snapshot (like avatars) so a
// sweep of story metadata never drags megabytes of bytes along. Visibility
// mirrors the snapshot: your own stories, your contacts' stories, and — for
// workspace admins — everyone's in the workspace. Anything else is a 404.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await currentUser();
  if (!user) return new Response("Требуется вход", { status: 401 });
  const { id } = await params;
  const [story] = await db
    .select()
    .from(stories)
    .where(eq(stories.id, id))
    .limit(1);
  if (!story || !story.data || !story.mime)
    return new Response(null, { status: 404 });
  if (story.userId !== user.id) {
    const [author] = await db
      .select({ workspace: users.workspace })
      .from(users)
      .where(eq(users.id, story.userId))
      .limit(1);
    if (!author || author.workspace !== user.workspace)
      return new Response(null, { status: 404 });
    if (user.role !== "admin") {
      const [link] = await db
        .select({ contactId: contacts.contactId })
        .from(contacts)
        .where(
          or(
            and(eq(contacts.ownerId, user.id), eq(contacts.contactId, story.userId)),
            and(eq(contacts.ownerId, story.userId), eq(contacts.contactId, user.id)),
          ),
        )
        .limit(1);
      if (!link) return new Response(null, { status: 404 });
    }
  }
  const etag = `"story-${story.id}"`;
  if (req.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers: { ETag: etag } });
  return new Response(new Uint8Array(story.data), {
    headers: {
      "Content-Type": story.mime,
      "Content-Length": String(story.data.byteLength),
      // Stories expire and can be deleted by the author, so no immutable
      // caching: a short private cache only.
      "Cache-Control": "private, max-age=300",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
