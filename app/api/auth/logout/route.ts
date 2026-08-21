import { NextResponse } from "next/server";
import { closeImapConnection } from "@/lib/server/imap-pool";
import { assertSameOrigin } from "@/lib/server/security";
import { destroySession } from "@/lib/server/session";

export async function POST(request: Request) {
  assertSameOrigin(request);
  const sessionId = await destroySession();
  if (sessionId) await closeImapConnection(sessionId);
  return NextResponse.json({ ok: true });
}
