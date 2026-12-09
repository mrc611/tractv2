import { spawn } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { mediaDeliveries, members, messages } from "@/db/schema";
import { currentUser, messageAccess, ApiError } from "@/lib/server";
export const dynamic = "force-dynamic";

// Server copies are temporary: once every chat member has fetched the file,
// only the devices keep it.
async function markDelivered(
  message: { id: string; chatId: string; type: string },
  userId: string,
) {
  await db
    .insert(mediaDeliveries)
    .values({ messageId: message.id, userId })
    .onConflictDoNothing();
  const [total] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(members)
    .where(eq(members.chatId, message.chatId));
  const [done] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(mediaDeliveries)
    .where(eq(mediaDeliveries.messageId, message.id));
  // Photos and files are a temporary relay. Voice messages are stored on the
  // server until the message is deleted, so they must not be replaced with a
  // pointer that would 404 on a device without a cached copy.
  if (message.type !== "voice" && done.value >= total.value)
    await db
      .update(messages)
      .set({ media: "/api/media/" + message.id })
      .where(eq(messages.id, message.id));
}

// Audio containers that Safari, Chrome and Android can play natively. Anything
// else (WebM/Opus from Chrome or Android, Ogg/Opus, …) is converted to MP3 so a
// voice message recorded on one device always plays on another.
const DIRECT_AUDIO =
  /^audio\/(mpeg|mp3|mp4|x-m4a|m4a|aac|wav|x-wav|wave)$/i;
const MAX_CONVERTED = 24 * 1024 * 1024;
const CACHE_LIMIT = 32 * 1024 * 1024;
const converted = new Map<string, Buffer>();
let convertedSize = 0;
// Each conversion spawns ffmpeg. A handful of concurrent voice fetches must
// not turn into an unbounded CPU/memory spike on a small CT.
const MAX_CONVERSIONS = 2;
let activeConversions = 0;

function remember(id: string, body: Buffer) {
  if (body.byteLength > CACHE_LIMIT / 2 || converted.has(id)) return;
  converted.set(id, body);
  convertedSize += body.byteLength;
  while (convertedSize > CACHE_LIMIT && converted.size > 1) {
    const oldest = converted.keys().next().value as string;
    const body = converted.get(oldest);
    converted.delete(oldest);
    if (body) convertedSize -= body.byteLength;
  }
}

let ffmpegReady: Promise<boolean> | undefined;
function hasFfmpeg() {
  if (!ffmpegReady)
    ffmpegReady = new Promise<boolean>((resolve) => {
      try {
        const probe = spawn("ffmpeg", ["-version"], { stdio: "ignore" });
        probe.once("error", () => resolve(false));
        probe.once("close", (code) => resolve(code === 0));
      } catch {
        resolve(false);
      }
    });
  return ffmpegReady;
}

function toMp3(input: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-map",
        "0:a:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        "22050",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "64k",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const chunks: Buffer[] = [];
    let size = 0,
      errors = "",
      settled = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (run: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      run();
    };
    timer = setTimeout(() => {
      ffmpeg.kill("SIGKILL");
      finish(() => reject(new Error("Преобразование аудио заняло слишком много времени")));
    }, 20000);
    ffmpeg.once("error", (e) => finish(() => reject(e)));
    ffmpeg.stderr.on("data", (chunk: Buffer) => {
      if (errors.length < 2000) errors += chunk.toString("utf8");
    });
    ffmpeg.stdout.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > MAX_CONVERTED) {
        ffmpeg.kill("SIGKILL");
        finish(() => reject(new Error("Аудиофайл слишком большой")));
        return;
      }
      chunks.push(chunk);
    });
    ffmpeg.once("close", (code) => {
      finish(() => {
        if (code === 0 && chunks.length) resolve(Buffer.concat(chunks));
        else reject(new Error(errors || `ffmpeg exited with code ${code}`));
      });
    });
    ffmpeg.stdin.on("error", () => {
      /* The process can be killed before the input is fully written. */
    });
    ffmpeg.stdin.end(input);
  });
}

function send(
  req: Request,
  body: Buffer,
  mime: string,
  filename: string,
  attachment = false,
) {
  const size = body.byteLength;
  const headers = new Headers({
    "Content-Type": mime,
    "Content-Length": String(size),
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  if (attachment)
    headers.set(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
  const range = req.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match && (match[1] || match[2])) {
      let start = match[1] ? Number(match[1]) : Number.NaN,
        end = match[2] ? Number(match[2]) : Number.NaN;
      if (Number.isNaN(start)) {
        const suffix = end;
        start = Math.max(0, size - suffix);
        end = size - 1;
      } else if (Number.isNaN(end) || end >= size) {
        end = size - 1;
      }
      if (start < 0 || start >= size || start > end)
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${size}` },
        });
      const part = body.subarray(start, end + 1);
      headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
      headers.set("Content-Length", String(part.byteLength));
      return new Response(new Uint8Array(part), { status: 206, headers });
    }
  }
  return new Response(new Uint8Array(body), { headers });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const u = await currentUser();
    if (!u) return new Response("Требуется вход", { status: 401 });
    const { message: m } = await messageAccess(u.id, (await params).id);
    if (!m.media?.startsWith("data:"))
      return new Response(null, { status: 404 });
    const split = m.media.indexOf(",");
    if (split < 0) return new Response(null, { status: 404 });
    const mime = m.media.slice(5, split).split(";")[0].trim().toLowerCase(),
      bytes = Buffer.from(m.media.slice(split + 1), "base64");
    await markDelivered(m, u.id).catch(() => {});
    if (m.type === "voice") {
      const direct = DIRECT_AUDIO.test(mime) || !(await hasFfmpeg());
      if (direct)
        return send(
          req,
          bytes,
          mime === "audio/x-m4a" ? "audio/mp4" : mime || "audio/mpeg",
          "voice",
        );
      const cached = converted.get(m.id);
      if (cached) return send(req, cached, "audio/mpeg", "voice.mp3");
      if (activeConversions >= MAX_CONVERSIONS)
        return send(req, bytes, mime, "voice");
      activeConversions += 1;
      try {
        const mp3 = await toMp3(bytes);
        remember(m.id, mp3);
        return send(req, mp3, "audio/mpeg", "voice.mp3");
      } catch {
        // Never lose the recording because conversion is unavailable.
        return send(req, bytes, mime, "voice");
      } finally {
        activeConversions -= 1;
      }
    }
    if (m.type === "photo") return send(req, bytes, mime, "photo");
    return send(
      req,
      bytes,
      "application/octet-stream",
      m.fileName || "attachment",
      true,
    );
  } catch (e) {
    return new Response("Вложение недоступно", {
      status: e instanceof ApiError ? e.status : 500,
    });
  }
}
