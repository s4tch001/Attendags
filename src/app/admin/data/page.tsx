import Link from "next/link";
import { notFound } from "next/navigation";
import { readAdminChatStatus, readAdminData } from "../../../server/admin-data";
import { requireSession } from "../../../server/session";
import { WorkspaceShell } from "../../workspace-shell";
import { DataPanel } from "./data-panel";

export default async function AdminDataPage() {
  const { account, canRenew } = await requireSession();
  if (account.role !== "master") notFound();
  const [initial, chatStatus] = await Promise.all([readAdminData("attendance", null), readAdminChatStatus()]);

  return (
    <WorkspaceShell account={account} canRenew={canRenew}>
      <main id="main-content" tabIndex={-1} className="workspace-main">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h1 className="workspace-title">Manage data</h1>
          <Link className="outline-button mb-4" href="/admin" prefetch={false}>Back to accounts</Link>
        </div>
        <DataPanel initial={initial ?? { rows: [], next: null }} initialChatStatus={chatStatus} />
      </main>
    </WorkspaceShell>
  );
}
