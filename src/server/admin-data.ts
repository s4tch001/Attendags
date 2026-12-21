import { isAccountId } from "../lib/account";
import { displayStatus, type AttendanceRecord } from "../lib/attendance";
import { isWorkDate } from "../lib/attendance-time";
import { dataPageSize, type AdminChatStatus, type AdminDataKind, type AdminDataPage, type AdminDataRow } from "../lib/admin-data";
import { notificationStatus, type NotificationEvent } from "../lib/notifications";
import { paymentLabel } from "../lib/payment";
import { clearChatStorage } from "./chat-storage";
import { bindings } from "./cloudflare";
import { getChatPresence, publishChatReset } from "./notification-delivery";

type AttendanceRow = Pick<AttendanceRecord, "workDate" | "employeeId" | "submittedStatus" | "reviewedStatus" | "submittedAt"> & {
  person: string;
  paymentPaid: number;
  paymentNote: string | null;
};
type NotificationRow = NotificationEvent & { recipient: string };

function positiveInteger(value: string) {
  const number = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(number) ? number : null;
}

function attendanceCursor(value: string) {
  const [date, employee, ...rest] = value.split("/");
  return rest.length === 0 && isWorkDate(date) && isAccountId(employee) ? { date, employee } : null;
}

function attendanceKey(value: string) {
  const pieces = value.split("/");
  const cursor = attendanceCursor(pieces.slice(0, 2).join("/"));
  const submitted = pieces.length === 3 ? positiveInteger(pieces[2]) : null;
  return cursor && submitted !== null ? { ...cursor, submitted } : null;
}

const eventLabels = { submitted: "Submitted", edited: "Edited", reviewed: "Approved" };

export async function readAdminChatStatus(): Promise<AdminChatStatus[]> {
  const { results } = await bindings().DB.prepare(`
    SELECT account.id, account.name AS person, account.role, presence.last_online_at AS lastOnlineAt,
      state.seen_at AS seenAt, coalesce(state.seen_through, 0) AS seenThrough,
      (SELECT count(*) FROM chat_messages message WHERE message.sender_id = peer.id
        AND message.recipient_id = account.id AND message.expires_at > ?
        AND message.id > coalesce(state.seen_through, 0)) AS unreadCount
    FROM accounts account
    LEFT JOIN accounts peer ON peer.archived_at IS NULL AND ((account.role = 'boss' AND peer.role = 'employee')
      OR (account.role = 'employee' AND peer.role = 'boss'))
    LEFT JOIN chat_presence presence ON presence.account_id = account.id
    LEFT JOIN chat_read_state state ON state.reader_id = account.id AND state.peer_id = peer.id
    WHERE account.archived_at IS NULL AND account.role IN ('boss', 'employee')
    ORDER BY account.role
  `).bind(Date.now()).all<Omit<AdminChatStatus, "online">>();
  const online = await getChatPresence(results.map(row => row.id)).catch((): string[] => []);
  return results.map(row => ({ ...row, online: online.includes(row.id) }));
}

export async function readAdminData(kind: AdminDataKind, cursor: string | null): Promise<AdminDataPage | null> {
  const db = bindings().DB;
  let rows: AdminDataRow[];
  if (kind === "attendance") {
    const after = cursor === null ? null : attendanceCursor(cursor);
    if (cursor !== null && !after) return null;
    const query = db.prepare(`
      SELECT a.work_date AS workDate, a.employee_id AS employeeId, a.submitted_status AS submittedStatus,
        a.reviewed_status AS reviewedStatus, a.submitted_at AS submittedAt, u.name AS person,
        a.payment_paid AS paymentPaid, a.payment_note AS paymentNote
      FROM attendance a JOIN accounts u ON u.id = a.employee_id
      ${after ? "WHERE (a.work_date, a.employee_id) < (?, ?)" : ""}
      ORDER BY a.work_date DESC, a.employee_id DESC LIMIT ?
    `);
    const { results } = await query.bind(...(after ? [after.date, after.employee] : []), dataPageSize + 1).all<AttendanceRow>();
    rows = results.map(row => ({
      key: `${row.workDate}/${row.employeeId}/${row.submittedAt}`,
      workDate: row.workDate,
      person: row.person,
      detail: displayStatus(row) === "absent" ? "Attendance"
        : `Attendance · ${paymentLabel(row.paymentPaid === 1)}${row.paymentNote ? ` · ${row.paymentNote}` : ""}`,
      status: displayStatus(row),
    }));
  } else if (kind === "activity") {
    const after = cursor === null ? null : positiveInteger(cursor);
    if (cursor !== null && after === null) return null;
    const { results } = await db.prepare(`
      SELECT id, actor_name AS person, action, details, created_at AS createdAt
      FROM activity_logs ${after === null ? "" : "WHERE id < ?"} ORDER BY id DESC LIMIT ?
    `).bind(...(after === null ? [] : [after]), dataPageSize + 1)
      .all<{ id: number; person: string; action: string; details: string; createdAt: number }>();
    rows = results.map(row => ({
      key: String(row.id), person: row.person, workDate: new Date(row.createdAt).toISOString().slice(0, 10),
      detail: [row.action, row.details].filter(Boolean).join(" · "),
    }));
  } else {
    const after = cursor === null ? null : positiveInteger(cursor);
    if (cursor !== null && after === null) return null;
    const query = db.prepare(`
      SELECT n.id, n.work_date AS workDate, n.kind, n.status, actor.name AS actorName,
        coalesce(recipient.name, supervisor.name, 'Unknown') AS recipient
      FROM notifications n
      JOIN accounts actor ON actor.id = n.actor_id
      LEFT JOIN accounts recipient ON recipient.id = n.recipient_id
      LEFT JOIN supervisors supervisor ON supervisor.id = n.supervisor_id
      ${after === null ? "" : "WHERE n.id < ?"}
      ORDER BY n.id DESC LIMIT ?
    `);
    const { results } = await query.bind(...(after === null ? [] : [after]), dataPageSize + 1).all<NotificationRow>();
    rows = results.map(row => ({
      key: String(row.id),
      workDate: row.workDate,
      person: row.actorName ?? "Unknown",
      detail: `${eventLabels[row.kind]} · To ${row.recipient}`,
      status: notificationStatus(row),
    }));
  }

  const page = rows.slice(0, dataPageSize);
  const lastKey = page.at(-1)?.key;
  return {
    rows: page,
    next: rows.length > dataPageSize && lastKey
      ? (kind === "attendance" ? lastKey.split("/").slice(0, 2).join("/") : lastKey)
      : null,
  };
}

export async function deleteAdminRows(kind: AdminDataKind, keys: string[]) {
  const db = bindings().DB;
  const statements: D1PreparedStatement[] = [];
  for (const key of new Set(keys)) {
    if (kind === "attendance") {
      const record = attendanceKey(key);
      if (!record) return null;
      statements.push(db.prepare("DELETE FROM attendance WHERE employee_id = ? AND work_date = ? AND submitted_at = ? RETURNING 1")
        .bind(record.employee, record.date, record.submitted));
    } else if (kind === "activity") {
      const id = positiveInteger(key);
      if (id === null) return null;
      statements.push(db.prepare("DELETE FROM activity_logs WHERE id = ? RETURNING 1").bind(id));
    } else {
      const id = positiveInteger(key);
      if (id === null) return null;
      statements.push(db.prepare("DELETE FROM notifications WHERE id = ? RETURNING 1").bind(id));
    }
  }
  const results = await db.batch(statements);
  return results.reduce((total, result) => total + result.results.length, 0);
}

export async function deleteAllAdminData() {
  const db = bindings().DB;
  await db.batch([db.prepare("DELETE FROM notifications"), db.prepare("DELETE FROM attendance"), db.prepare("DELETE FROM activity_logs")]);
}

export async function clearAdminChats(mode: "all" | "media") {
  const { DB, CHAT_MEDIA } = bindings();
  const result = await clearChatStorage(DB, CHAT_MEDIA, mode);
  publishChatReset(mode);
  return result;
}
