import { notFound } from "next/navigation";
import { isAccountId } from "../../lib/account";
import { isCalendarMonth } from "../../lib/attendance-calendar";
import { dateInZone, isWorkDate, viewerTimeZone } from "../../lib/attendance-time";
import { readAttendanceMonth } from "../../server/attendance";
import { requireWorkspace } from "../../server/workspace";
import { AttendanceCalendar } from "./attendance-calendar";
import "./attendance-calendar.css";

export default async function WorkspacePage({ searchParams }: {
  searchParams: Promise<{ date?: string | string[]; month?: string | string[]; employee?: string | string[]; view?: string | string[] }>;
}) {
  const { account, checkedAt } = await requireWorkspace();

  const query = await searchParams;
  const initialDate = isWorkDate(query.date) ? query.date : null;
  const requestedMonth = isCalendarMonth(query.month) ? query.month : null;
  const today = dateInZone(checkedAt, viewerTimeZone(account.role));
  const month = initialDate?.slice(0, 7) ?? requestedMonth ?? today.slice(0, 7);
  const { statuses, payments, readStartedAt, employeeId, employeeName } = await readAttendanceMonth(account.role, account.id, month);
  if (account.role !== "employee" && initialDate && isAccountId(query.employee) && query.employee !== employeeId) {
    notFound();
  }

  return (
    <main id="main-content" tabIndex={-1} className="calendar-page workspace-main">
      <AttendanceCalendar key={`${initialDate ?? month}:${typeof query.view === "string" ? query.view : ""}`} role={account.role} accountId={account.id} employeeId={employeeId} employeeName={employeeName} month={month}
        initialDate={initialDate} initialStatuses={statuses} initialPayments={payments} initialTime={checkedAt} followsToday={!initialDate && !requestedMonth}
        readStartedAt={readStartedAt} />
    </main>
  );
}
