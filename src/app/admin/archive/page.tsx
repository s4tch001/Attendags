import Link from "next/link";
import { notFound } from "next/navigation";
import { isWorkDate } from "../../../lib/attendance-time";
import { paymentLabel } from "../../../lib/payment";
import { bindings } from "../../../server/cloudflare";
import { requireSession } from "../../../server/session";
import { WorkspaceShell } from "../../workspace-shell";
import { DualTimestamp } from "../../workspace/dual-timestamp";

type ArchivedEmployee = { id: string; name: string; username: string };
type ArchivedRecord = {
  work_date: string;
  submitted_status: "present" | "absent";
  reviewed_status: "present" | "absent" | "half_day" | null;
  reason: string | null;
  note: string | null;
  payment_paid: number;
  payment_note: string | null;
  submitted_at: number;
  scheduler_name: string | null;
  marker_name: string | null;
  version: number;
  employee_edited_at: number | null;
  reviewed_at: number | null;
};

const pageSize = 30;
const statuses = { present: "Present", absent: "Absent", half_day: "Half day" };

export default async function ArchivePage({ searchParams }: {
  searchParams: Promise<{ employee?: string | string[]; before?: string | string[]; date?: string | string[] }>;
}) {
  const { account, canRenew } = await requireSession();
  if (account.role !== "master") notFound();

  const query = await searchParams;
  const db = bindings().DB;
  const { results: employees } = await db.prepare(`
    SELECT id, name, username FROM accounts
    WHERE role = 'employee' AND archived_at IS NOT NULL ORDER BY archived_at DESC, id
  `).all<ArchivedEmployee>();
  const employee = query.employee === undefined ? employees[0] : employees.find(({ id }) => id === query.employee);
  if (query.employee !== undefined && !employee) notFound();

  const before = isWorkDate(query.before) ? query.before : "9999-99-99";
  const date = isWorkDate(query.date) ? query.date : null;
  const workDateCondition = date ? "work_date = ?" : "work_date < ?";
  const records = employee ? (await db.prepare(`
    SELECT work_date, submitted_status, reviewed_status,
      CASE WHEN scheduled_by IS NULL AND marked_by IS NULL THEN reason END AS reason,
      note, payment_paid, payment_note, submitted_at, employee_edited_at, reviewed_at, version,
      (SELECT name FROM accounts WHERE id = scheduled_by) AS scheduler_name,
      (SELECT name FROM accounts WHERE id = marked_by) AS marker_name
    FROM attendance
    WHERE employee_id = ? AND ${workDateCondition} ORDER BY work_date DESC LIMIT ?
  `).bind(employee.id, date ?? before, date ? 1 : pageSize + 1).all<ArchivedRecord>()).results : [];
  const next = records.length > pageSize ? records[pageSize - 1].work_date : null;

  return (
    <WorkspaceShell account={account} canRenew={canRenew}>
      <main id="main-content" tabIndex={-1} className="workspace-main">
        <Link href="/admin" className="text-sm font-medium text-(--accent)" prefetch={false}>Back to accounts</Link>
        <h1 className="workspace-title">Attendance archive</h1>
        {employee ? (
          <div className="grid gap-5 md:grid-cols-[16rem_minmax(0,1fr)]">
            <nav aria-label="Archived employees" className="account-card self-start">
              <h2 className="mb-3 font-semibold">Archived employees</h2>
              <ul className="grid gap-3">
                {employees.map((entry) => (
                  <li key={entry.id} className="wrap-anywhere">
                    <Link href={{ pathname: "/admin/archive", query: { employee: entry.id } }} prefetch={false}
                      aria-current={entry.id === employee.id ? "page" : undefined} className="text-(--accent) underline">
                      {entry.name}
                    </Link>
                    <p className="text-sm text-(--ink-muted)">@{entry.username}</p>
                  </li>
                ))}
              </ul>
            </nav>
            <section className="account-card" aria-labelledby="archive-employee">
              <h2 id="archive-employee" className="text-xl font-semibold wrap-anywhere">{employee.name}</h2>
              {date && <Link href={`/admin/archive?employee=${employee.id}`} prefetch={false} className="mt-2 inline-block text-sm text-(--accent) underline">View all archived dates</Link>}
              {records.length ? (
                <ul className="mt-3 divide-y divide-(--line)">
                  {records.slice(0, pageSize).map((record) => (
                    <li key={record.work_date} className="grid gap-1.5 py-3 wrap-anywhere">
                      <time dateTime={record.work_date} className="font-medium">{record.work_date}</time>
                      <p>{record.reviewed_status ? statuses[record.reviewed_status]
                        : record.submitted_status === "absent" ? "Absent · Confirmed automatically" : "For approval"}</p>
                      {record.reason && <p className="text-sm whitespace-pre-wrap text-(--ink-muted)">Reason: {record.reason}</p>}
                      {record.note && <p className="text-sm whitespace-pre-wrap text-(--ink-muted)">Note: {record.note}</p>}
                      {(record.reviewed_status === "present" || record.reviewed_status === "half_day") && (
                        <>
                          <p className="text-sm font-semibold">Payment · {paymentLabel(record.payment_paid === 1)}</p>
                          {record.payment_note && <p className="text-sm whitespace-pre-wrap text-(--ink-muted)">Payment note · {record.payment_note}</p>}
                        </>
                      )}
                      <DualTimestamp label={record.marker_name ? `Marked by ${record.marker_name}`
                        : record.scheduler_name ? `Scheduled by ${record.scheduler_name}` : "Submitted"} instant={record.submitted_at} />
                      {record.employee_edited_at !== null && <DualTimestamp label="Last edited by employee" instant={record.employee_edited_at} />}
                      {record.reviewed_at !== null && (!(record.marker_name || record.scheduler_name) || record.version > 1) && (
                        <DualTimestamp label="Approved" instant={record.reviewed_at} />
                      )}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-sm text-(--ink-muted)">No archived attendance records.</p>}
              {next && (
                <Link href={{ pathname: "/admin/archive", query: { employee: employee.id, before: next } }}
                  prefetch={false} className="mt-3 inline-block text-(--accent) underline">Older records</Link>
              )}
            </section>
          </div>
        ) : <p className="account-card text-(--ink-muted)">No archived employees yet.</p>}
      </main>
    </WorkspaceShell>
  );
}
