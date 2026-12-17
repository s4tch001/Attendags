import { randomUUID } from "node:crypto";
import type { ManagedAccount, ManagedRole } from "../lib/account";
import { bindings } from "./cloudflare";

type Profile = { name: string; username: string };

const managedFields = "id, name, username, role, revision";
const supervisorFields = "id, name, username, 'supervisor' AS role, revision";

export async function listManagedAccounts() {
  const { results } = await bindings().DB.prepare(`
    SELECT ${managedFields} FROM accounts
    WHERE role IN ('boss', 'employee') AND archived_at IS NULL
  `).all<ManagedAccount>();
  return results;
}

export async function createManagedAccount(profile: Profile, role: ManagedRole, password: string) {
  const env = bindings();
  const digest = await env.PASSWORD_SERVICE.getByName("account-management").hash(password);
  if (role === "supervisor") return env.DB.prepare(`
    INSERT INTO supervisors (id, name, username, password_hash, created_at) SELECT ?, ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE username = ? AND archived_at IS NULL)
    ON CONFLICT DO NOTHING RETURNING ${supervisorFields}
  `).bind(randomUUID(), profile.name, profile.username, digest, Date.now(), profile.username).first<ManagedAccount>();
  return env.DB.prepare(`
    INSERT INTO accounts (id, name, username, role, password_hash, created_at)
    SELECT ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM supervisors WHERE username = ? AND archived_at IS NULL)
    ON CONFLICT DO NOTHING RETURNING ${managedFields}
  `).bind(randomUUID(), profile.name, profile.username, role, digest, Date.now(), profile.username).first<ManagedAccount>();
}

export async function listSupervisors(after: string | null) {
  const [created, id] = after?.split(":") ?? [];
  const { results } = await bindings().DB.prepare(`
    SELECT ${supervisorFields}, created_at AS createdAt FROM supervisors WHERE archived_at IS NULL
    ${after ? "AND (created_at, id) < (?, ?)" : ""}
    ORDER BY created_at DESC, id DESC LIMIT 21
  `).bind(...(after ? [Number(created), id] : [])).all<ManagedAccount & { createdAt: number }>();
  return { accounts: results.slice(0, 20), next: results.length > 20 ? `${results[19].createdAt}:${results[19].id}` : null };
}

export async function editManagedAccount(id: string, revision: number, profile: Profile, password: string, supervisor = false) {
  const env = bindings();
  const digest = password ? await env.PASSWORD_SERVICE.getByName("account-management").hash(password) : null;
  const table = supervisor ? "supervisors" : "accounts";
  const otherTable = supervisor ? "accounts" : "supervisors";
  return env.DB.prepare(`
    UPDATE ${table} SET name = ?, username = ?, password_hash = coalesce(?, password_hash),
      credential_version = credential_version + CASE WHEN ? IS NOT NULL OR username <> ? THEN 1 ELSE 0 END,
      revision = revision + 1
    WHERE id = ? AND revision = ? AND archived_at IS NULL ${supervisor ? "" : "AND role IN ('boss', 'employee')"}
      AND NOT EXISTS (SELECT 1 FROM ${table} WHERE username = ? AND id <> ? AND archived_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM ${otherTable} WHERE username = ? AND archived_at IS NULL)
    RETURNING ${supervisor ? supervisorFields : managedFields}
  `).bind(profile.name, profile.username, digest, digest, profile.username, id, revision, profile.username, id,
    profile.username).first<ManagedAccount>();
}

export async function archiveManagedAccount(id: string, revision: number, supervisor = false) {
  const result = await bindings().DB.prepare(`
    UPDATE ${supervisor ? "supervisors" : "accounts"} SET archived_at = ?, password_hash = NULL, credential_version = credential_version + 1,
      revision = revision + 1
    WHERE id = ? AND revision = ? AND archived_at IS NULL ${supervisor ? "" : "AND role IN ('boss', 'employee')"}
    RETURNING id
  `).bind(Date.now(), id, revision).first<{ id: string }>();
  return result !== null;
}
