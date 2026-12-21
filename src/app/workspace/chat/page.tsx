import { notFound } from "next/navigation";
import { requireWorkspace } from "../../../server/workspace";
import { Chat } from "./chat";

export default async function ChatPage() {
  const { account } = await requireWorkspace();
  if (account.role !== "boss" && account.role !== "employee") notFound();
  return (
    <main id="main-content" tabIndex={-1}>
      <Chat accountId={account.id} role={account.role} />
    </main>
  );
}
