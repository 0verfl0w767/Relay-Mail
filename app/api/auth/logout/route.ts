import { NextResponse } from "next/server";
import { closeImapConnection } from "@/lib/server/imap-pool";
import { assertSameOrigin } from "@/lib/server/security";
import { destroySession } from "@/lib/server/session";
import { closeSmtpConnection } from "@/lib/server/smtp-pool";

export async function POST(request: Request) {
  assertSameOrigin(request);
  const sessionId = await destroySession();
  if (sessionId) await Promise.all([closeImapConnection(sessionId), closeSmtpConnection(sessionId)]);
  return NextResponse.json({ ok: true });
}
