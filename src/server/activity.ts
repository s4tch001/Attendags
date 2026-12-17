import type { ActivityDelta, ActivityEntry, ActivityPage } from "../lib/activity";
import { bindings } from "./cloudflare";

const pageSize = 20;
const fields = `l.id, l.actor_name AS actorName, l.actor_username AS actorUsername,
  l.actor_role AS actorRole, l.action, l.details, l.created_at AS createdAt`;

function activityFilter(search: string) {
  if (!search) return { join: "", condition: "", args: [] };
  if (Array.from(search).length < 3) {
    return { join: "", condition: "instr(lower(l.search_text), lower(?)) > 0", args: [search] };
  }
  return {
    join: "JOIN activity_search ON activity_search.rowid = l.id",
    condition: "activity_search MATCH ?",
    args: [`"${search.replaceAll('"', '""')}"`],
  };
}

export async function latestActivityId() {
  return await bindings().DB.prepare("SELECT max(id) AS id FROM activity_logs").first<number>("id") ?? 0;
}

export function accountActivity(db: D1Database, accountId: string, action: string, details: string, tokenDigest: string, now: number, supervisor = false) {
  return db.prepare(`
    INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
    SELECT a.name, a.username, ${supervisor ? "'supervisor'" : "a.role"}, ?, ?, ?
    FROM ${supervisor ? "supervisors" : "accounts"} a
    WHERE a.id = ? ${supervisor ? "" : "AND a.role IN ('boss', 'employee')"} AND EXISTS (
      SELECT 1 FROM ${supervisor ? "supervisor_sessions" : "sessions"} WHERE token_digest = ? AND account_id = a.id AND expires_at > ?
    )
  `).bind(action, details, now, accountId, tokenDigest, Math.floor(now / 1000));
}

export async function readActivity(search: string, before: string | null): Promise<ActivityPage | null> {
  const cursor = before === null ? null : /^(\d{1,16})\.(\d{1,16})$/.exec(before);
  const parts = cursor?.slice(1).map(Number) ?? [];
  if (before !== null && (!cursor || !parts.every(Number.isSafeInteger) || parts[1] < 1)) return null;

  const filter = activityFilter(search);
  const conditions = filter.condition ? [filter.condition] : [];
  const args: (string | number)[] = [...filter.args];
  if (cursor) {
    conditions.push("(l.created_at, l.id) < (?, ?)");
    args.push(...parts);
  }
  const { results } = await bindings().DB.prepare(`
    SELECT ${fields}
    FROM activity_logs l
    ${filter.join}
    ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
    ORDER BY l.created_at DESC, l.id DESC LIMIT ?
  `).bind(...args, pageSize + 1).all<ActivityEntry>();
  const entries = results.slice(0, pageSize);
  const last = entries.at(-1);
  return { entries, next: results.length > pageSize && last ? `${last.createdAt}.${last.id}` : null };
}

export async function readActivityChanges(search: string, after: number): Promise<ActivityDelta> {
  // Scan only the new ID range. An active search never revisits its historical matches on each event.
  const { results } = await bindings().DB.prepare(`
    SELECT ${fields}, ${search ? "l.search_text" : "NULL"} AS searchText
    FROM activity_logs l WHERE l.id > ? ORDER BY l.id LIMIT ?
  `).bind(after, pageSize + 1).all<ActivityEntry & { searchText: string | null }>();
  const scanned = results.slice(0, pageSize);
  const term = search.toLowerCase();
  const entries = scanned.flatMap(({ searchText, ...entry }) =>
    !term || searchText?.toLowerCase().includes(term) ? [entry] : []);
  return { entries, after: scanned.at(-1)?.id ?? after, hasMore: results.length > pageSize };
}
