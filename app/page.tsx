import { redirect } from "next/navigation";
import { ImapMailWorkspace } from "@/components/imap-mail-workspace";
import { getSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await getSession();
  if (!session) redirect("/login");
  return <ImapMailWorkspace accountEmail={session.email} />;
}
