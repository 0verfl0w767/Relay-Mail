import { NextResponse } from "next/server";
import { z } from "zod";
import { listThreadMessages } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

const querySchema = z.object({ folder: z.string().min(1).max(255), uid: z.coerce.number().int().positive() });

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const input = querySchema.safeParse({ folder: url.searchParams.get("folder") ?? "INBOX", uid: url.searchParams.get("uid") });
  if (!input.success) return NextResponse.json({ error: "Invalid thread" }, { status: 400 });
  return NextResponse.json({ messages: await listThreadMessages(session, input.data.folder, input.data.uid) });
}
