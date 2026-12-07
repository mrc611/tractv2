import { NextRequest } from "next/server";
import { currentUser } from "@/lib/server";
import { subscribe } from "@/lib/events";

export const dynamic = "force-dynamic";

// Server-sent events: the server pushes "sync" whenever anything changes in
// the user's workspace, so a second device updates without polling delay.
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user)
    return new Response("Требуется вход", {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let unsubscribe = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          return false;
        }
      };
      write("retry: 3000\n\n");
      unsubscribe = subscribe(user.workspace, () => {
        write("event: sync\ndata: 1\n\n");
      });
      heartbeat = setInterval(() => write(": keep-alive\n\n"), 25_000);
      // Let a stale browser stream be garbage collected.
      (heartbeat as { unref?: () => void }).unref?.();
      req.signal.addEventListener("abort", () => {
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* Already closed. */
        }
      });
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
