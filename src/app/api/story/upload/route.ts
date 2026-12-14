import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { after } from "next/server";
import { db } from "@/db";
import { stories } from "@/db/schema";
import { publish } from "@/lib/events";
import { ApiError, currentUser, limit } from "@/lib/server";
import {
  ensureStoryDirs,
  extractPoster,
  probeMedia,
  removeStoryFiles,
  storyFileName,
  storyFilePath,
  storyPosterName,
  storySrcPath,
  transcodePhoto,
  transcodeVideo,
  withEncodeSlot,
} from "@/lib/story-media";

export const dynamic = "force-dynamic";

// Upload endpoint for camera/gallery stories: the client sends the raw
// media binary (no base64), we probe it, store a processing row, and let
// ffmpeg normalise it in the background (after()). The story appears for
// viewers as soon as its poster exists; the video flips to ready when the
// encode finishes and clients are notified through the usual publish().
const MAX_VIDEO_BYTES = 30000000;
const MAX_PHOTO_BYTES = 10000000;

async function processStory(
  id: string,
  workspace: string,
  kind: "photo" | "video",
): Promise<void> {
  const src = storySrcPath(id);
  const posterName = storyPosterName(id);
  const fileName = storyFileName(id, kind);
  try {
    await withEncodeSlot(async () => {
      const probe = await probeMedia(src);
      // Poster first: viewers get a frame within a second instead of a
      // spinner for the whole encode.
      await extractPoster(src, storyFilePath(posterName), probe);
      await db
        .update(stories)
        .set({ posterPath: posterName })
        .where(eq(stories.id, id));
      publish(workspace);
      if (kind === "video") {
        await transcodeVideo(src, storyFilePath(fileName), probe);
      } else {
        await transcodePhoto(src, storyFilePath(fileName), probe);
      }
    });
    await db
      .update(stories)
      .set({
        filePath: fileName,
        posterPath: posterName,
        mime: kind === "video" ? "video/mp4" : "image/jpeg",
        status: "ready",
      })
      .where(eq(stories.id, id));
  } catch (error) {
    console.error(`story ${id} processing failed:`, error);
    await db
      .update(stories)
      .set({ status: "failed" })
      .where(eq(stories.id, id))
      .catch(() => {});
    await removeStoryFiles([posterName, fileName]).catch(() => {});
  } finally {
    await rm(src, { force: true }).catch(() => {});
    publish(workspace);
  }
}

export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return new Response("Требуется вход", { status: 401 });
    await limit("story-create:" + user.id, 60);
    const form = await req.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") || "");
    if (!(file instanceof File) || !file.size)
      throw new ApiError("Файл не прикреплён");
    if (kind !== "photo" && kind !== "video")
      throw new ApiError("Неверный тип сторис");
    const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES;
    if (file.size > maxBytes)
      throw new ApiError(
        kind === "video" ? "Видео слишком большое" : "Фото слишком большое",
      );
    const text =
      typeof form.get("text") === "string"
        ? String(form.get("text")).trim().slice(0, 200)
        : "";
    const periodHours = [6, 12, 24].includes(Number(form.get("periodHours")))
      ? Number(form.get("periodHours"))
      : 24;
    await ensureStoryDirs();
    const id = randomUUID();
    const src = storySrcPath(id);
    await writeFile(src, Buffer.from(await file.arrayBuffer()));
    let probe;
    try {
      probe = await probeMedia(src);
    } catch {
      await rm(src, { force: true }).catch(() => {});
      throw new ApiError("Не удалось прочитать медиафайл");
    }
    if (!probe.hasVideo) {
      await rm(src, { force: true }).catch(() => {});
      throw new ApiError("Не удалось прочитать медиафайл");
    }
    if (kind === "video" && probe.duration > 62) {
      await rm(src, { force: true }).catch(() => {});
      throw new ApiError("Видео длиннее 60 секунд");
    }
    const durationSeconds =
      kind === "video"
        ? Math.min(60, Math.max(0, Math.round(probe.duration)))
        : 0;
    await db.insert(stories).values({
      id,
      userId: user.id,
      kind,
      periodHours,
      text,
      durationSeconds,
      status: "processing",
    });
    publish(user.workspace);
    after(() => processStory(id, user.workspace, kind));
    return Response.json({ id, status: "processing" }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiError)
      return Response.json({ error: error.message }, { status: error.status });
    console.error("story upload failed:", error);
    return Response.json(
      { error: "Не удалось загрузить сторис" },
      { status: 500 },
    );
  }
}
