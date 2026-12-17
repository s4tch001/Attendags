import { displayStatus, statusLabels, type AttendanceRecord } from "../../lib/attendance";
import { isPayable } from "../../lib/payment";
import { DualTimestamp } from "./dual-timestamp";
import { PaymentBadge } from "./payments-dialog";

export function AttendanceDetails({ record }: { record: AttendanceRecord }) {
  const status = displayStatus(record);
  const creationLabel = record.markerName ? `Marked by ${record.markerName}` : record.schedulerName
    ? `Scheduled by ${record.schedulerName}` : record.employeeName ? `Submitted by ${record.employeeName}` : "Submitted";
  const createdByBoss = record.markerName || record.schedulerName;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="attendance-dot" data-status={status} />
          {statusLabels[status]}
        </span>
        {record.submittedStatus === "absent" && record.reviewedStatus === null && (
          <span className="text-sm text-(--ink-muted)">Confirmed automatically</span>
        )}
      </div>
      {record.reason && (
        <div className="grid gap-0.5 text-sm">
          <p className="font-semibold">Reason</p>
          <p className="whitespace-pre-wrap wrap-anywhere text-(--ink-muted)">{record.reason}</p>
        </div>
      )}
      {record.note && (
        <div className="grid gap-0.5 text-sm">
          <p className="font-semibold">Note</p>
          <p className="whitespace-pre-wrap wrap-anywhere text-(--ink-muted)">{record.note}</p>
        </div>
      )}
      {isPayable(status) && (
        <div className="grid gap-1 text-sm">
          <p className="flex items-center gap-2 font-semibold">Payment <PaymentBadge paid={record.paymentPaid === 1} /></p>
          {record.paymentNote && <p className="whitespace-pre-wrap wrap-anywhere text-(--ink-muted)">Payment note · {record.paymentNote}</p>}
        </div>
      )}
      <DualTimestamp label={creationLabel} instant={record.submittedAt} />
      {record.employeeEditedAt !== null && <DualTimestamp label="Last edited by employee" instant={record.employeeEditedAt} />}
      {record.reviewedAt !== null && (!createdByBoss || record.version > 1) && (
        <DualTimestamp label={record.approverName ? `Approved by ${record.approverName}` : "Approved"} instant={record.reviewedAt} />
      )}
    </div>
  );
}
