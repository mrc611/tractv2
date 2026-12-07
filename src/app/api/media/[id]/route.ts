import { currentUser, messageAccess, ApiError } from "@/lib/server";
export const dynamic = "force-dynamic";
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const u = await currentUser();
    if (!u) return new Response("Требуется вход", { status: 401 });
    const { message: m } = await messageAccess(u.id, (await params).id);
    if (!m.media?.startsWith("data:"))
      return new Response(null, { status: 404 });
    const split = m.media.indexOf(","),
      mime = m.media.slice(5, split).split(";")[0];
    const inline = m.type === "photo" || m.type === "voice";
    const bytes = Buffer.from(m.media.slice(split + 1), "base64");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": inline ? mime : "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(m.fileName || "attachment")}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'",
      },
    });
  } catch (e) {
    return new Response("Вложение недоступно", {
      status: e instanceof ApiError ? e.status : 500,
    });
  }
}
