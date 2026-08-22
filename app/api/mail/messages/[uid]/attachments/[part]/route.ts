import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { openAttachmentStream } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

function attachmentDisposition(filename: string) {
  const safeAscii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "attachment";
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

function previewable(contentType: string) {
  return /^(?:image\/(?:avif|gif|jpeg|png|webp)|application\/pdf|text\/plain)(?:;|$)/i.test(contentType);
}

export async function GET(request: Request, context: { params: Promise<{ uid: string; part: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { uid: uidValue, part } = await context.params;
  const uid = Number(uidValue);
  const url = new URL(request.url);
  const folder = url.searchParams.get("folder");
  if (!folder || folder.length > 255 || !Number.isInteger(uid) || uid < 1 || !/^\d+(?:\.\d+)*$/.test(part)) return NextResponse.json({ error: "Invalid attachment" }, { status: 400 });
  const { content, meta } = await openAttachmentStream(session, folder, uid, part);
  const filename = meta.filename ?? "attachment";
  const inline = url.searchParams.get("preview") === "1" && previewable(meta.contentType);
  return new Response(Readable.toWeb(content) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": meta.contentType || "application/octet-stream",
      "Content-Disposition": inline ? "inline" : attachmentDisposition(filename),
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
