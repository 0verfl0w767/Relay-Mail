import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/lib/server/security";
import { destroySession } from "@/lib/server/session";

export async function POST(request: Request) {
  assertSameOrigin(request);
  await destroySession();
  return NextResponse.json({ ok: true });
}
