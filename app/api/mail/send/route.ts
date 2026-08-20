import { NextResponse } from "next/server";
import { sendMessage } from "@/lib/server/mail";
import { parseOutgoingRequest } from "@/lib/server/outgoing-request";
import { assertSameOrigin } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";

export async function POST(request: Request) {
  assertSameOrigin(request);
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = await parseOutgoingRequest(request);
  const result = await sendMessage(session, input);
  return NextResponse.json({ ok: true, messageId: result.messageId, sentSaved: result.sentSaved, sentFolder: result.sentFolder });
}
