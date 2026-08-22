import { NextResponse } from "next/server";
import { listRecentContacts } from "@/lib/server/mail";
import { getSession } from "@/lib/server/session";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ contacts: await listRecentContacts(session) });
}
