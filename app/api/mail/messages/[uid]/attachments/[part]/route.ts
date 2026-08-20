import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { openAttachmentStream } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

function attachmentDisposition(filename: string) {
  const safeAscii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "attachment";
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(request: Request, context: { params: Promise<{ uid: string; part: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { uid: uidValue, part } = await context.params;
  const uid = Number(uidValue);
  const folder = new URL(request.url).searchParams.get("folder");
  if (!folder || folder.length > 255 || !Number.isInteger(uid) || uid < 1 || !/^\d+(?:\.\d+)*$/.test(part)) return NextResponse.json({ error: "Invalid attachment" }, { status: 400 });
  const { content, meta } = await openAttachmentStream(session, folder, uid, part);
  const filename = meta.filename ?? "attachment";
  return new Response(Readable.toWeb(content) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": meta.contentType || "application/octet-stream",
      "Content-Disposition": attachmentDisposition(filename),
      "Cache-Control": "private, no-store",
    },
  });
}
