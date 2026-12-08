import { NextRequest } from "next/server";
import { currentUser } from "@/lib/server";
import { subscribe } from "@/lib/events";

export const dynamic = "force-dynamic";

// A single Node process fans out SSE. Without a cap, one authenticated client
// can open thousands of streams and exhaust memory; four tabs/devices per user
// and a global ceiling are enough for the UI.
const MAX_PER_USER = 4;
const MAX_TOTAL = 1000;
const store = globalThis as typeof globalThis & {
  __tractEventClients?: Map<string, number>;
  __tractEventTotal?: number;
};
const clients = (store.__tractEventClients ||= new Map());

// Server-sent events: the server pushes "sync" whenever anything changes in
// the user's workspace, so a second device updates without polling delay.
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user)
    return new Response("Требуется вход", {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });

  const current = clients.get(user.id) || 0;
  const total = store.__tractEventTotal || 0;
  if (current >= MAX_PER_USER || total >= MAX_TOTAL)
    return new Response("Слишком много подключений", {
      status: 429,
      headers: { "Cache-Control": "no-store", "Retry-After": "15" },
    });
  clients.set(user.id, current + 1);
  store.__tractEventTotal = total + 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (clients.get(user.id) || 1) - 1;
    if (left > 0) clients.set(user.id, left);
    else clients.delete(user.id);
    store.__tractEventTotal = Math.max(0, (store.__tractEventTotal || 1) - 1);
  };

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
        release();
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
      release();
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
