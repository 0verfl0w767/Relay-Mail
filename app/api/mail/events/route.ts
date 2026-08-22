import { subscribeImapEvents, withImap } from "@/lib/server/imap-pool";
import { logger } from "@/lib/server/logger";
import { getSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";

const encoder = new TextEncoder();

function eventChunk(event: string, value: unknown) {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
}

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const folder = new URL(request.url).searchParams.get("folder") ?? "INBOX";
  if (!folder || folder.length > 255 || /[\u0000-\u001f\u007f]/.test(folder)) return new Response("Invalid folder", { status: 400 });

  let stop: (() => void) | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let heartbeatCount = 0;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const close = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        stop?.();
        try {
          controller.close();
        } catch {
          // The browser may already have closed the stream.
        }
      };
      request.signal.addEventListener("abort", close, { once: true });
      try {
        stop = await subscribeImapEvents(session, folder, (event) => {
          if (!closed && event.folder === folder) controller.enqueue(eventChunk("mailbox", event));
        });
        if (closed) {
          stop();
          return;
        }
        controller.enqueue(eventChunk("ready", { folder }));
        heartbeat = setInterval(() => {
          if (closed) return;
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
          heartbeatCount += 1;
          if (heartbeatCount % 2 === 0) {
            void withImap(session, async (client) => client.noop(), "event_keepalive").catch((error) => {
              logger.warn({ error, event: "mail_event_keepalive_failed", account: session.email }, "Mail event keepalive failed");
            });
          }
        }, 25_000);
      } catch (error) {
        logger.warn({ error, event: "mail_event_subscription_failed", account: session.email }, "Mail event subscription failed");
        close();
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      stop?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    },
  });
}
