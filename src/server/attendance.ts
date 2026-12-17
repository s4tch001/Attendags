import { displayStatus, type AttendanceRecord, type ReviewStatus, type SubmissionStatus } from "../lib/attendance";
import { calendarMonth, type MonthStatuses } from "../lib/attendance-calendar";
import { dateInZone, MANILA, type AttendanceViewer } from "../lib/attendance-time";
import type { MonthPayments } from "../lib/payment";
import { bindings } from "./cloudflare";

const recordFields = `
  employee_id AS employeeId, work_date AS workDate, submitted_status AS submittedStatus,
  CASE WHEN scheduled_by IS NULL AND marked_by IS NULL THEN reason END AS reason,
  submitted_at AS submittedAt, employee_edited_at AS employeeEditedAt,
  reviewed_status AS reviewedStatus, reviewed_at AS reviewedAt, note, version,
  payment_paid AS paymentPaid, payment_at AS paymentAt, payment_note AS paymentNote,
  (SELECT name FROM accounts WHERE id = attendance.employee_id) AS employeeName,
  (SELECT name FROM accounts WHERE id = attendance.reviewer_id) AS approverName,
  (SELECT name FROM accounts WHERE id = attendance.scheduled_by) AS schedulerName,
  (SELECT name FROM accounts WHERE id = attendance.marked_by) AS markerName
`;

// Archiving or changing credentials revokes the session in the same D1 database.
const activeSession = `EXISTS (
  SELECT 1 FROM sessions WHERE token_digest = ? AND account_id = ? AND expires_at > ?
)`;
const activeEmployeeId = `(SELECT id FROM accounts WHERE role = 'employee' AND archived_at IS NULL)`;

export function readEmployeeAttendance(employeeId: string, workDate: string) {
  return bindings().DB.prepare(`
    SELECT ${recordFields} FROM attendance WHERE employee_id = ? AND work_date = ?
  `).bind(employeeId, workDate).first<AttendanceRecord>();
}

export function readBossAttendance(workDate: string, employeeId: string | null = null) {
  return bindings().DB.prepare(`
    SELECT ${recordFields} FROM attendance WHERE employee_id = ${activeEmployeeId} AND work_date = ?
      AND (? IS NULL OR employee_id = ?)
  `).bind(workDate, employeeId, employeeId).first<AttendanceRecord>();
}

export async function readAttendanceMonth(role: AttendanceViewer, accountId: string, month: string) {
  const { firstDate, lastDate } = calendarMonth(month);
  const db = bindings().DB;
  const readStartedAt = Date.now();
  type MonthRow = Pick<AttendanceRecord, "employeeId" | "submittedStatus" | "reviewedStatus" | "paymentPaid" | "paymentAt"> & { workDate: string | null; employeeName?: string };
  const { results } = await (role !== "employee" ? db.prepare(`
    SELECT a.id AS employeeId, a.name AS employeeName, w.work_date AS workDate, w.submitted_status AS submittedStatus,
      w.reviewed_status AS reviewedStatus, w.payment_paid AS paymentPaid, w.payment_at AS paymentAt
    FROM accounts a LEFT JOIN attendance w ON w.employee_id = a.id AND w.work_date BETWEEN ? AND ?
    WHERE a.role = 'employee' AND a.archived_at IS NULL
  `).bind(firstDate, lastDate) : db.prepare(`
    SELECT employee_id AS employeeId, work_date AS workDate, submitted_status AS submittedStatus,
      reviewed_status AS reviewedStatus, payment_paid AS paymentPaid, payment_at AS paymentAt
    FROM attendance WHERE employee_id = ? AND work_date BETWEEN ? AND ?
  `).bind(accountId, firstDate, lastDate)).all<MonthRow>();

  const statuses: MonthStatuses = {};
  const payments: MonthPayments = {};
  for (const row of results) {
    if (row.workDate) {
      statuses[row.workDate] = displayStatus(row);
      payments[row.workDate] = { paid: row.paymentPaid === 1, updatedAt: row.paymentAt ?? 0 };
    }
  }
  const employeeId = role === "employee" ? accountId : (results[0]?.employeeId ?? null);
  const employeeName = role !== "employee" ? (results[0]?.employeeName ?? null) : null;
  return { statuses, payments, readStartedAt, employeeId, employeeName };
}

type EmployeeSubmission = {
  employeeId: string;
  sessionDigest: string;
  workDate: string;
  status: SubmissionStatus;
  reason: string | null;
  expectedVersion: number | null;
};

export async function submitEmployeeAttendance(submission: EmployeeSubmission) {
  const { employeeId, sessionDigest, workDate, status, reason, expectedVersion } = submission;
  const now = Date.now();
  const manilaToday = dateInZone(now, MANILA);
  if (workDate > manilaToday) {
    return { outcome: "date" } as const;
  }

  const db = bindings().DB;
  const session = [sessionDigest, employeeId, Math.floor(now / 1000)] as const;
  const changed = expectedVersion === null
    ? await db.prepare(`
        INSERT INTO attendance (employee_id, work_date, submitted_status, reason, submitted_at)
        SELECT ?, ?, ?, ?, ? WHERE ${activeSession}
        ON CONFLICT (employee_id, work_date) DO NOTHING RETURNING ${recordFields}
      `).bind(employeeId, workDate, status, reason, now, ...session).first<AttendanceRecord>()
    : await db.prepare(`
        UPDATE attendance SET submitted_status = ?, reason = ?, employee_edited_at = ?, version = version + 1
        WHERE employee_id = ? AND work_date = ? AND version = ? AND submitted_status = 'present'
          AND reviewed_status IS NULL AND submitted_status <> ? AND ${activeSession}
        RETURNING ${recordFields}
      `).bind(status, reason, now, employeeId, workDate, expectedVersion, status, ...session).first<AttendanceRecord>();

  if (changed) return { outcome: "saved", record: changed, changed: true } as const;

  // Read the current record only for a rejected write, and only if the session is still valid.
  const record = await db.prepare(`
    SELECT ${recordFields} FROM attendance WHERE employee_id = ? AND work_date = ? AND ${activeSession}
  `).bind(employeeId, workDate, ...session).first<AttendanceRecord>();

  if (record && record.reviewedStatus === null && record.submittedStatus === status && record.reason === reason) {
    const previousVersion = expectedVersion ?? 0;
    if (record.version === previousVersion + 1 || (status === "present" && record.version === previousVersion)) {
      return { outcome: "saved", record, changed: false } as const;
    }
  }

  return { outcome: "conflict", record } as const;
}

type BossAttendanceChange = {
  bossId: string;
  sessionDigest: string;
  employeeId: string;
  workDate: string;
  status: ReviewStatus;
  note: string | null;
};

export async function markAttendance({ bossId, sessionDigest, employeeId, workDate, status, note }: BossAttendanceChange) {
  const now = Date.now();
  // These legacy submission columns provide the baseline status and creation time for boss-created rows.
  const initialStatus = status === "absent" ? "absent" : "present";
  const reason = status === "absent" ? "Marked absent by boss" : null;
  const db = bindings().DB;
  const session = [sessionDigest, bossId, Math.floor(now / 1000)] as const;
  const record = await db.prepare(`
    INSERT INTO attendance (
      employee_id, work_date, submitted_status, reason, submitted_at, reviewed_status,
      reviewed_at, reviewer_id, note, marked_by
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? = ${activeEmployeeId} AND ${activeSession}
    ON CONFLICT (employee_id, work_date) DO NOTHING
    RETURNING ${recordFields}
  `).bind(employeeId, workDate, initialStatus, reason, now, status, now, bossId, note, bossId, employeeId, ...session).first<AttendanceRecord>();

  if (record) return { outcome: "saved", record, changed: true } as const;
  const current = await db.prepare(`
    SELECT ${recordFields} FROM attendance
    WHERE employee_id = ? AND employee_id = ${activeEmployeeId} AND work_date = ? AND ${activeSession}
  `).bind(employeeId, workDate, ...session).first<AttendanceRecord>();
  return { outcome: "conflict", record: current } as const;
}

type BossReview = BossAttendanceChange & {
  expectedVersion: number;
};

export async function reviewAttendance(review: BossReview) {
  const { bossId, sessionDigest, employeeId, workDate, status, note, expectedVersion } = review;
  const now = Date.now();
  const db = bindings().DB;
  const session = [sessionDigest, bossId, Math.floor(now / 1000)] as const;
  const currentRecord = `employee_id = ? AND employee_id = ${activeEmployeeId} AND work_date = ? AND ${activeSession}`;

  const changed = await db.prepare(`
    UPDATE attendance SET reviewed_status = ?, reviewed_at = ?, reviewer_id = ?, note = ?, version = version + 1
    WHERE ${currentRecord} AND version = ?
      AND (reviewed_status IS NOT ? OR note IS NOT ? OR reviewer_id IS NOT ?)
    RETURNING ${recordFields}
  `).bind(status, now, bossId, note, employeeId, workDate, ...session, expectedVersion, status, note, bossId).first<AttendanceRecord>();

  if (changed) return { outcome: "saved", record: changed, changed: true } as const;

  const record = await db.prepare(`
    SELECT ${recordFields} FROM attendance WHERE ${currentRecord}
  `).bind(employeeId, workDate, ...session).first<AttendanceRecord>();

  if (record && record.reviewedStatus === status && record.note === note
    && (record.version === expectedVersion || record.version === expectedVersion + 1)) {
    return { outcome: "saved", record, changed: false } as const;
  }

  return { outcome: "conflict", record } as const;
}
