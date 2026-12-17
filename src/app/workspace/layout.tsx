import type { ReactNode } from "react";
import { requireWorkspace } from "../../server/workspace";
import { LiveNotifications } from "../live-notifications";
import { WorkspaceShell } from "../workspace-shell";
import { CalendarChanges } from "./calendar-changes";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { account, canRenew, latestId, seenThrough, hasUnread } = await requireWorkspace();
  return (
    <CalendarChanges key={account.id}>
      <LiveNotifications initialLatestId={latestId} initialSeenThrough={seenThrough} initialHasUnread={hasUnread}>
        <WorkspaceShell account={account} canRenew={canRenew}>{children}</WorkspaceShell>
      </LiveNotifications>
    </CalendarChanges>
  );
}
