import { NextResponse } from "next/server";
import { listFolders } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const includeStatus = new URL(request.url).searchParams.get("status") !== "false";
  return NextResponse.json({ folders: await listFolders(session, includeStatus) });
}
