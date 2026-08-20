import { z } from "zod";
import { getRichMessageHtml } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

const targetSchema = z.object({
  uid: z.coerce.number().int().positive(),
  folder: z.string().min(1).max(255),
});

const frameCsp = "default-src 'none'; img-src http: https: data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-popups allow-popups-to-escape-sandbox";
const frameHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Security-Policy": frameCsp,
  "Content-Type": "text/html; charset=utf-8",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
};

export async function GET(request: Request, context: { params: Promise<{ uid: string }> }) {
  const session = await getSession();
  if (!session) return new Response("로그인이 필요합니다.", { status: 401, headers: frameHeaders });
  const { uid } = await context.params;
  const target = targetSchema.safeParse({ uid, folder: new URL(request.url).searchParams.get("folder") ?? "INBOX" });
  if (!target.success) return new Response("잘못된 메일 요청입니다.", { status: 400, headers: frameHeaders });
  const html = await getRichMessageHtml(session, target.data.folder, target.data.uid);
  if (!html) return new Response("HTML 본문이 없습니다.", { status: 404, headers: frameHeaders });
  return new Response(html, { headers: frameHeaders });
}
