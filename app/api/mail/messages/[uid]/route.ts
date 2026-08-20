import { NextResponse } from "next/server";
import { z } from "zod";
import { getMessage, updateMessage } from "@/lib/server/mail";
import { assertSameOrigin } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";

const actionSchema = z.object({
  action: z.enum(["read", "unread", "star", "unstar", "delete", "archive", "spam", "restore", "deletePermanent"]),
});
const targetSchema = z.object({ uid: z.coerce.number().int().positive(), folder: z.string().min(1).max(255) });

export async function GET(request: Request, context: { params: Promise<{ uid: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { uid } = await context.params;
  const target = targetSchema.safeParse({ uid, folder: new URL(request.url).searchParams.get("folder") ?? "INBOX" });
  if (!target.success) return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  const message = await getMessage(session, target.data.folder, target.data.uid);
  return message ? NextResponse.json({ message }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function PATCH(request: Request, context: { params: Promise<{ uid: string }> }) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { uid } = await context.params;
  const target = targetSchema.safeParse({ uid, folder: new URL(request.url).searchParams.get("folder") ?? "INBOX" });
  const input = actionSchema.safeParse(await request.json().catch(() => null));
  if (!target.success || !input.success) return NextResponse.json({ error: "Invalid message action" }, { status: 400 });
  await updateMessage(session, target.data.folder, target.data.uid, input.data.action);
  return NextResponse.json({ ok: true });
}
