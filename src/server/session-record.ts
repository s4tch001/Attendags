import { createHash } from "node:crypto";
import type { AccountSummary } from "../lib/account";

export const sessionCookieName = "__Host-attendags";

type SessionRow = AccountSummary & { remembered: number; expires_at: number; notifications_seen_through: number };

export function validSessionToken(token: string | undefined): token is string {
  return token !== undefined && /^[\w-]{43}$/.test(token);
}

export function digestToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function findSession(db: D1Database, digest: string, now: number) {
  return db.prepare(`
    SELECT a.id, a.name, a.username, a.role, s.remembered, s.expires_at, a.notifications_seen_through
    FROM sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_digest = ? AND s.expires_at > ? AND a.archived_at IS NULL
    UNION ALL
    SELECT a.id, a.name, a.username, 'supervisor', s.remembered, s.expires_at, a.notifications_seen_through
    FROM supervisor_sessions s JOIN supervisors a ON a.id = s.account_id
    WHERE s.token_digest = ? AND s.expires_at > ? AND a.archived_at IS NULL
    LIMIT 1
  `).bind(digest, now, digest, now).first<SessionRow>();
}
