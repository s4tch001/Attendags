import { redirect } from "next/navigation";
import { cache } from "react";
import { notificationCheckpoint } from "./notifications";
import { requireSession } from "./session";

export const requireWorkspace = cache(async () => {
  const session = await requireSession();
  const { role } = session.account;
  if (role === "master") redirect("/admin");

  // Both the layout and calendar wait for this checkpoint before the month read.
  const checkpoint = await notificationCheckpoint(session.account);
  return { ...session, account: { ...session.account, role }, ...checkpoint };
});
