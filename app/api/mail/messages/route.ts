import { NextResponse } from "next/server";
import { z } from "zod";
import { listMessages } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

const querySchema = z.object({
  folder: z.string().min(1).max(255),
  page: z.coerce.number().int().min(1),
  limit: z.coerce.number().int().min(10).max(100),
  search: z.string().trim().max(500).optional(),
});

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const input = querySchema.safeParse({
    folder: url.searchParams.get("folder") ?? "INBOX",
    page: url.searchParams.get("page") ?? "1",
    limit: url.searchParams.get("limit") ?? "50",
    search: url.searchParams.get("q") ?? undefined,
  });
  if (!input.success) return NextResponse.json({ error: "Invalid mailbox query" }, { status: 400 });
  const result = await listMessages(session, input.data.folder, input.data.page, input.data.limit, input.data.search || undefined);
  return NextResponse.json({ ...result, page: input.data.page, limit: input.data.limit });
}
