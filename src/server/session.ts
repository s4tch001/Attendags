import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import { cache } from "react";
import type { AccountRole } from "../lib/account";
import { accountActivity } from "./activity";
import { bindings } from "./cloudflare";
import { disconnectNotificationSockets, publishActivity } from "./notification-delivery";
import { digestToken, findSession, sessionCookieName, validSessionToken } from "./session-record";

const day = 24 * 60 * 60;
const rememberedSeconds = 365 * day;
const sessionSeconds = 12 * 60 * 60;
const renewWindowSeconds = 30 * day;
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

type ActiveSession = NonNullable<Awaited<ReturnType<typeof readSession>>>;

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function newSession(remembered: boolean) {
  const token = randomBytes(32).toString("base64url");
  const now = nowSeconds();
  return { token, tokenDigest: digestToken(token), now, expiresAt: now + (remembered ? rememberedSeconds : sessionSeconds) };
}

async function readCookie() {
  const token = (await cookies()).get(sessionCookieName)?.value;
  return validSessionToken(token) ? token : null;
}

function writeCookie(response: NextResponse, token: string, remembered: boolean) {
  response.cookies.set(sessionCookieName, token, {
    ...cookieOptions,
    ...(remembered ? { maxAge: rememberedSeconds } : {}),
  });
}

export async function createSession(
  response: NextResponse,
  accountId: string,
  credentialVersion: number,
  remembered: boolean,
  role: AccountRole,
) {
  const { token, tokenDigest, now, expiresAt } = newSession(remembered);
  const db = bindings().DB;
  const supervisor = role === "supervisor";
  const sessionTable = supervisor ? "supervisor_sessions" : "sessions";
  const accountTable = supervisor ? "supervisors" : "accounts";
  const [created] = await db.batch([
    db.prepare(`
      INSERT INTO ${sessionTable} (token_digest, account_id, remembered, expires_at)
      SELECT ?, id, ?, ? FROM ${accountTable}
      WHERE id = ? AND credential_version = ? AND archived_at IS NULL
    `).bind(tokenDigest, Number(remembered), expiresAt, accountId, credentialVersion),
    ...(role !== "master"
      ? [accountActivity(db, accountId, "Signed in", remembered ? "Remember me enabled" : "", tokenDigest, now * 1000, supervisor)] : []),
    db.prepare(`
      DELETE FROM ${sessionTable} WHERE token_digest IN (
        SELECT token_digest FROM ${sessionTable} WHERE expires_at <= ? ORDER BY expires_at LIMIT 20
      )
    `).bind(now),
  ]);

  if (created.meta.changes !== 1) return false;
  writeCookie(response, token, remembered);
  if (role !== "master") publishActivity();
  return true;
}

export const readSession = cache(async function readSession() {
  const token = await readCookie();
  if (!token) return null;

  const digest = digestToken(token);
  const now = nowSeconds();
  const session = await findSession(bindings().DB, digest, now);
  if (!session) return null;

  const { id, name, username, role, remembered, expires_at: expiresAt } = session;
  return { account: { id, name, username, role }, token, digest, expiresAt, remembered: remembered === 1, checkedAt: now * 1000,
    canRenew: remembered === 1 && expiresAt - now <= renewWindowSeconds, seenThrough: session.notifications_seen_through };
});

export const requireSession = cache(async () => {
  const session = await readSession();
  if (!session) redirect("/");
  return session;
});

export async function renewSession(response: NextResponse, session: ActiveSession) {
  if (!session.canRenew) return;

  const now = nowSeconds();
  const table = session.account.role === "supervisor" ? "supervisor_sessions" : "sessions";
  const renewed = await bindings().DB.prepare(`
    UPDATE ${table} SET expires_at = ?
    WHERE token_digest = ? AND expires_at = ? AND expires_at > ? AND remembered = 1
  `).bind(now + rememberedSeconds, session.digest, session.expiresAt, now).run();
  if (renewed.meta.changes === 1) writeCookie(response, session.token, true);
}

export async function changePasswordAndRotateSession(
  response: NextResponse,
  session: ActiveSession,
  credentialVersion: number,
  passwordHash: string,
) {
  const { token, tokenDigest, now, expiresAt } = newSession(session.remembered);
  const { id: accountId } = session.account;
  const db = bindings().DB;
  const supervisor = session.account.role === "supervisor";
  const accounts = supervisor ? "supervisors" : "accounts";
  const sessions = supervisor ? "supervisor_sessions" : "sessions";

  // The account trigger revokes old sessions. The fresh salt identifies the winning update within this batch.
  const [, replacement] = await db.batch([
    db.prepare(`
      UPDATE ${accounts} SET password_hash = ?, credential_version = credential_version + 1, revision = revision + 1
      WHERE id = ? AND credential_version = ? AND archived_at IS NULL
        AND EXISTS (SELECT 1 FROM ${sessions} WHERE token_digest = ? AND account_id = ? AND expires_at > ?)
    `).bind(passwordHash, accountId, credentialVersion, session.digest, accountId, now),
    db.prepare(`
      INSERT INTO ${sessions} (token_digest, account_id, remembered, expires_at)
      SELECT ?, id, ?, ? FROM ${accounts}
      WHERE id = ? AND credential_version = ? AND password_hash = ? AND archived_at IS NULL
    `).bind(tokenDigest, Number(session.remembered), expiresAt, accountId, credentialVersion + 1, passwordHash),
    accountActivity(db, accountId, "Changed password", "", tokenDigest, now * 1000, supervisor),
  ]);

  if (replacement.meta.changes !== 1) return false;
  writeCookie(response, token, session.remembered);
  if (session.account.role !== "master") {
    disconnectNotificationSockets(accountId);
    publishActivity();
  }
  return true;
}

export async function revokeSession(response: NextResponse) {
  const token = await readCookie();
  if (token) {
    const digest = digestToken(token);
    const db = bindings().DB;
    const now = Date.now();
    const [logged] = await db.batch([
      db.prepare(`
        INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
        SELECT a.name, a.username, a.role, 'Signed out', '', ? FROM sessions s
        JOIN accounts a ON a.id = s.account_id
        WHERE s.token_digest = ? AND s.expires_at > ? AND a.role IN ('boss', 'employee')
        UNION ALL
        SELECT a.name, a.username, 'supervisor', 'Signed out', '', ? FROM supervisor_sessions s
        JOIN supervisors a ON a.id = s.account_id
        WHERE s.token_digest = ? AND s.expires_at > ?
      `).bind(now, digest, Math.floor(now / 1000), now, digest, Math.floor(now / 1000)),
      db.prepare("DELETE FROM sessions WHERE token_digest = ?").bind(digest),
      db.prepare("DELETE FROM supervisor_sessions WHERE token_digest = ?").bind(digest),
    ]);
    disconnectNotificationSockets(digest);
    if (logged.meta.changes > 0) publishActivity();
  }
  response.cookies.set(sessionCookieName, "", { ...cookieOptions, maxAge: 0 });
}
