import Link from "next/link";
import { notFound } from "next/navigation";
import { listManagedAccounts, listSupervisors } from "../../server/accounts";
import { requireSession } from "../../server/session";
import { WorkspaceShell } from "../workspace-shell";
import { AccountsPanel } from "./accounts-panel";

export default async function AdminPage() {
  const { account, canRenew } = await requireSession();
  if (account.role !== "master") notFound();
  const [accounts, supervisors] = await Promise.all([listManagedAccounts(), listSupervisors(null)]);

  return (
    <WorkspaceShell account={account} canRenew={canRenew}>
      <main id="main-content" tabIndex={-1} className="workspace-main">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h1 className="workspace-title">Accounts</h1>
          <div className="flex flex-wrap gap-2">
          <Link className="outline-button mb-4" href="/admin/archive" prefetch={false}>Attendance archive</Link>
          <Link className="outline-button mb-4" href="/admin/data" prefetch={false}>Manage data</Link>
          </div>
        </div>
        <AccountsPanel initialAccounts={accounts} initialSupervisors={supervisors} />
      </main>
    </WorkspaceShell>
  );
}
