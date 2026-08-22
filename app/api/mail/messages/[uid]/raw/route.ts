import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { z } from "zod";
import { openRawMessageStream } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

const targetSchema = z.object({ uid: z.coerce.number().int().positive(), folder: z.string().min(1).max(255) });

export async function GET(request: Request, context: { params: Promise<{ uid: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { uid } = await context.params;
  const input = targetSchema.safeParse({ uid, folder: new URL(request.url).searchParams.get("folder") ?? "INBOX" });
  if (!input.success) return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  const { content, meta } = await openRawMessageStream(session, input.data.folder, input.data.uid);
  return new Response(Readable.toWeb(content) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": "message/rfc822",
      "Content-Disposition": `attachment; filename="message-${input.data.uid}.eml"`,
      "Content-Length": String(meta.expectedSize),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
