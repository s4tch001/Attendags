import type { NotificationEvent } from "../lib/notifications";
import type { AccountSummary } from "../lib/account";
import { bindings } from "./cloudflare";

const fields = `id, employee_id AS employeeId, work_date AS workDate, kind, status, created_at AS createdAt, is_read AS isRead,
  (SELECT name FROM accounts WHERE id = notifications.actor_id) AS actorName`;
const limit = 20;

function inboxFields(account: AccountSummary) {
  return account.role === "supervisor"
    ? { ownerColumn: "supervisor_id", owners: "supervisors", sessions: "supervisor_sessions" }
    : { ownerColumn: "recipient_id", owners: "accounts", sessions: "sessions" };
}

export async function notificationCheckpoint(account: AccountSummary) {
  const { ownerColumn, owners } = inboxFields(account);
  const latest = await bindings().DB.prepare(`
    SELECT owner.notifications_seen_through AS seenThrough,
      (SELECT max(id) FROM notifications WHERE ${ownerColumn} = owner.id) AS latestId,
      EXISTS (SELECT 1 FROM notifications WHERE ${ownerColumn} = owner.id
        AND id > owner.notifications_seen_through AND is_read = 0) AS hasUnread
    FROM ${owners} owner WHERE owner.id = ?
  `).bind(account.id).first<{ seenThrough: number; latestId: number | null; hasUnread: number }>();
  return { seenThrough: latest?.seenThrough ?? 0, latestId: latest?.latestId ?? 0, hasUnread: latest?.hasUnread === 1 };
}

export async function readNotifications(account: AccountSummary, cursor: number, direction: "after" | "before") {
  const { ownerColumn } = inboxFields(account);
  const db = bindings().DB;
  const { results } = await (direction === "after"
    ? db.prepare(`SELECT ${fields} FROM notifications WHERE ${ownerColumn} = ? AND id > ? ORDER BY id LIMIT ?`)
    : db.prepare(`SELECT ${fields} FROM notifications WHERE ${ownerColumn} = ? AND id < ? ORDER BY id DESC LIMIT ?`)
  ).bind(account.id, cursor, limit + 1).all<NotificationEvent>();

  return { items: results.slice(0, limit), hasMore: results.length > limit };
}

export function markNotificationsSeen(account: AccountSummary, sessionDigest: string, through: number) {
  const { ownerColumn, owners, sessions } = inboxFields(account);
  return bindings().DB.prepare(`
    UPDATE ${owners} SET notifications_seen_through = ?
    WHERE id = ? AND archived_at IS NULL AND notifications_seen_through < ?
      AND EXISTS (SELECT 1 FROM notifications WHERE ${ownerColumn} = ? AND id = ?)
      AND EXISTS (SELECT 1 FROM ${sessions} WHERE token_digest = ? AND account_id = ${owners}.id AND expires_at > unixepoch())
    RETURNING notifications_seen_through AS seenThrough
  `).bind(through, account.id, through, account.id, through, sessionDigest).first<{ seenThrough: number }>();
}

export function markNotificationSeen(account: AccountSummary, sessionDigest: string, id: number) {
  const { ownerColumn, sessions } = inboxFields(account);
  return bindings().DB.prepare(`
    UPDATE notifications SET is_read = 1
    WHERE id = ? AND ${ownerColumn} = ?
      AND EXISTS (SELECT 1 FROM ${sessions} WHERE token_digest = ? AND account_id = ? AND expires_at > unixepoch())
    RETURNING id
  `).bind(id, account.id, sessionDigest, account.id).first<{ id: number }>();
}
