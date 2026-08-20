import { NextResponse } from "next/server";
import { removeDraft, saveDraft } from "@/lib/server/mail";
import { parseOutgoingRequest } from "@/lib/server/outgoing-request";
import { assertSameOrigin } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";

export async function POST(request: Request) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = await parseOutgoingRequest(request, { draft: true });
  return NextResponse.json({ ok: true, draft: await saveDraft(session, input) });
}

export async function DELETE(request: Request) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const folder = url.searchParams.get("folder");
  const uid = Number(url.searchParams.get("uid"));
  if (!folder || folder.length > 255 || !Number.isInteger(uid) || uid < 1) return NextResponse.json({ error: "Invalid draft" }, { status: 400 });
  await removeDraft(session, folder, uid);
  return NextResponse.json({ ok: true });
}
