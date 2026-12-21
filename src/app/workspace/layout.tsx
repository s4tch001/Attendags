import type { ReactNode } from "react";
import { requireWorkspace } from "../../server/workspace";
import { LiveNotifications } from "../live-notifications";
import { WorkspaceShell } from "../workspace-shell";
import { ChatQueryProvider } from "../chat-query-provider";
import { CalendarChanges } from "./calendar-changes";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { account, canRenew, latestId, seenThrough, hasUnread } = await requireWorkspace();
  const workspace = (
    <CalendarChanges key={account.id}>
      <LiveNotifications initialLatestId={latestId} initialSeenThrough={seenThrough} initialHasUnread={hasUnread}>
        <WorkspaceShell account={account} canRenew={canRenew}>{children}</WorkspaceShell>
      </LiveNotifications>
    </CalendarChanges>
  );
  return account.role === "boss" || account.role === "employee"
    ? <ChatQueryProvider key={account.id} accountId={account.id}>{workspace}</ChatQueryProvider>
    : workspace;
}
