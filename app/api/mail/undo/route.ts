import { NextResponse } from "next/server";
import { z } from "zod";
import { undoMessageMove } from "@/lib/server/mail";
import { assertSameOrigin } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";

const undoSchema = z.object({ token: z.string().min(1).max(8192) });

export async function POST(request: Request) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = undoSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid undo request" }, { status: 400 });
  const result = await undoMessageMove(session, input.data.token);
  return NextResponse.json({ ok: true, ...result });
}
