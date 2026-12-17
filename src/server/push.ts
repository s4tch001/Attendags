import { bindings } from "./cloudflare";
import { buildPushPayload } from "@block65/webcrypto-web-push";
import type { AttendanceRole } from "../lib/attendance-time";

export function validSubscription(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const s = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof s.endpoint !== "string" || s.endpoint.length > 2048 ||
    typeof s.keys?.p256dh !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(s.keys.p256dh) ||
    typeof s.keys.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(s.keys.auth)) return null;
  try {
    const url = new URL(s.endpoint);
    const hosts = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "notify.windows.com"];
    if (url.protocol !== "https:" || url.port || url.username || url.password || !hosts.some(h => url.hostname === h || url.hostname.endsWith("." + h))) return null;
    return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
  } catch { return null; }
}

export async function sendPush(role: AttendanceRole) {
  const env = bindings();
  const rows = await env.DB.prepare(`
    SELECT p.endpoint, p.p256dh, p.auth FROM push_subscriptions p
    JOIN accounts a ON a.id = p.account_id WHERE a.role = ? AND a.archived_at IS NULL
    UNION ALL
    SELECT p.endpoint, p.p256dh, p.auth FROM push_subscriptions p
    JOIN supervisors s ON s.id = p.supervisor_id WHERE s.archived_at IS NULL
  `).bind(role).all<{ endpoint: string; p256dh: string; auth: string }>();
  await Promise.all(rows.results.map(async row => {
    const sub = validSubscription({ endpoint: row.endpoint, keys: row });
    if (!sub) return;
    try {
      const payload = await buildPushPayload({
        data: JSON.stringify({ title: "Attendags", body: "Your attendance notifications have been updated." }),
        options: { ttl: 60 }
      }, { ...sub, expirationTime: null }, { subject: "mailto:notifications@example.com", publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY });
      const response = await fetch(sub.endpoint, { ...payload, redirect: "error" });
      if (response.status === 404 || response.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND p256dh = ? AND auth = ?")
          .bind(row.endpoint, row.p256dh, row.auth).run();
      }
    } catch { console.error("Push delivery failed."); }
  }));
}

