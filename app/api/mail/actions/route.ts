import { NextResponse } from "next/server";
import { z } from "zod";
import { updateMessages } from "@/lib/server/mail";
import { assertSameOrigin } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";

const actionSchema = z.object({
  folder: z.string().min(1).max(255),
  uids: z.array(z.number().int().positive()).min(1).max(100),
  action: z.enum(["read", "unread", "star", "unstar", "delete", "archive", "spam", "restore", "deletePermanent"]),
});

export async function POST(request: Request) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = actionSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid message action" }, { status: 400 });
  const result = await updateMessages(session, input.data.folder, input.data.uids, input.data.action);
  return NextResponse.json({ ok: true, ...result });
}
