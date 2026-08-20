import { NextResponse } from "next/server";
import { z } from "zod";
import { emptyTrash } from "@/lib/server/mail";
import { assertSameOrigin } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";

const requestSchema = z.object({ folder: z.string().min(1).max(255) });

export async function DELETE(request: Request) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid trash request" }, { status: 400 });
  const result = await emptyTrash(session, input.data.folder);
  return NextResponse.json({ ok: true, ...result });
}
