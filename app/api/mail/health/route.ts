import { NextResponse } from "next/server";
import { withImap } from "@/lib/server/imap-pool";
import { logger } from "@/lib/server/logger";
import { getSession } from "@/lib/server/session";
import { verifySmtp } from "@/lib/server/smtp-pool";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const imapStartedAt = Date.now();
    await withImap(session, (client) => client.noop(), "health_check");
    const imapMs = Date.now() - imapStartedAt;
    const smtpMs = await verifySmtp(session);
    return NextResponse.json({ status: "ok", imapMs, smtpMs }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.warn({ error, event: "mail_health_check_failed", account: session.email }, "Mail service health check failed");
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
