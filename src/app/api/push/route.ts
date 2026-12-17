import type { NextRequest } from "next/server";
import { bindings } from "../../../server/cloudflare";
import { isSameOrigin, privateJson, readJson } from "../../../server/http";
import { publishActivity } from "../../../server/notification-delivery";
import { readSession } from "../../../server/session";
import { validSubscription } from "../../../server/push";

export async function GET() {
  const session = await readSession();
  if (!session || session.account.role === "master") return privateJson({}, 403);
  return privateJson({ publicKey: bindings().VAPID_PUBLIC_KEY });
}

async function update(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({}, 403);
  const session = await readSession();
  if (!session || session.account.role === "master") return privateJson({}, 403);
  const body = await readJson(request, 8192);
  const sub = validSubscription(body);
  if (!sub) return privateJson({ error: "Invalid subscription." }, 400);
  const db = bindings().DB;
  const { id, role } = session.account;
  const supervisor = role === "supervisor";
  if (request.method === "DELETE") {
    const ownerColumn = supervisor ? "supervisor_id" : "account_id";
    const deleted = await db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ? AND ${ownerColumn} = ?`).bind(sub.endpoint, id).run();
    if (deleted.meta.changes > 0) publishActivity();
  } else {
    await db.prepare(`
      INSERT INTO push_subscriptions (endpoint, account_id, supervisor_id, p256dh, auth, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET account_id = excluded.account_id, supervisor_id = excluded.supervisor_id,
        p256dh = excluded.p256dh, auth = excluded.auth, updated_at = excluded.updated_at
      WHERE account_id IS NOT excluded.account_id OR supervisor_id IS NOT excluded.supervisor_id
        OR p256dh IS NOT excluded.p256dh OR auth IS NOT excluded.auth
    `).bind(sub.endpoint, supervisor ? null : id, supervisor ? id : null, sub.keys.p256dh, sub.keys.auth, Date.now()).run();
  }
  return privateJson({ ok: true });
}
export const POST = update;
export const DELETE = update;
