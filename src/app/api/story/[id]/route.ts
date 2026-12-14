import { and, eq, or } from "drizzle-orm";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { db } from "@/db";
import { contacts, stories, users } from "@/db/schema";
import { currentUser } from "@/lib/server";
import { storyFilePath } from "@/lib/story-media";

export const dynamic = "force-dynamic";

// Story media is served separately from the snapshot so polling stays
// cheap: transcoded files live on disk (served with Range support for
// instant playback), legacy rows still carry bytes in the database.
// Visibility mirrors the snapshot: your own stories, your contacts'
// stories, and — for workspace admins — everyone's in the workspace.
async function visibleStory(userId: string, storyUserId: string) {
  if (storyUserId === userId) return true;
  const [me] = await db
    .select({ workspace: users.workspace, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const [author] = await db
    .select({ workspace: users.workspace })
    .from(users)
    .where(eq(users.id, storyUserId))
    .limit(1);
  if (!me || !author || author.workspace !== me.workspace) return false;
  if (me.role === "admin") return true;
  const [link] = await db
    .select({ contactId: contacts.contactId })
    .from(contacts)
    .where(
      or(
        and(eq(contacts.ownerId, userId), eq(contacts.contactId, storyUserId)),
        and(eq(contacts.ownerId, storyUserId), eq(contacts.contactId, userId)),
      ),
    )
    .limit(1);
  return !!link;
}

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".webm": "video/webm",
};

function serveRange(
  req: Request,
  absPath: string,
  contentType: string,
  size: number,
  etag: string,
): Response {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (!range) {
    headers["Content-Length"] = String(size);
    return new Response(Readable.toWeb(createReadStream(absPath)) as BodyInit, {
      headers,
    });
  }
  let start: number;
  let end: number;
  if (range[1] === "") {
    const suffix = Number(range[2]);
    if (!suffix) return new Response(null, { status: 416, headers });
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(range[1]);
    end = range[2] === "" ? size - 1 : Number(range[2]);
  }
  if (start > end || start >= size)
    return new Response(null, { status: 416, headers });
  end = Math.min(end, size - 1);
  headers["Content-Length"] = String(end - start + 1);
  headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  return new Response(
    Readable.toWeb(createReadStream(absPath, { start, end })) as BodyInit,
    { status: 206, headers },
  );
}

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
  if (!story) return new Response(null, { status: 404 });
  if (!(await visibleStory(user.id, story.userId)))
    return new Response(null, { status: 404 });
  const poster = new URL(req.url).searchParams.get("poster") === "1";
  const fileName = poster ? story.posterPath : story.filePath;
  const etag = `"story-${story.id}${poster ? "-poster" : ""}"`;
  if (req.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers: { ETag: etag } });
  if (fileName) {
    const absPath = storyFilePath(fileName);
    const info = await stat(absPath).catch(() => null);
    if (!info || !info.isFile()) return new Response(null, { status: 404 });
    const ext = absPath.slice(absPath.lastIndexOf(".")).toLowerCase();
    return serveRange(
      req,
      absPath,
      MIME_BY_EXT[ext] || story.mime || "application/octet-stream",
      info.size,
      etag,
    );
  }
  if (poster || !story.data || !story.mime)
    return new Response(null, { status: 404 });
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
