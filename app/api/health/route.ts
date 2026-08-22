import { NextResponse } from "next/server";
import { logger } from "@/lib/server/logger";
import { checkSessionStore } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await checkSessionStore();
    return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.error({ error, event: "health_check_failed" }, "Application health check failed");
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
