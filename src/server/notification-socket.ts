import { digestToken, findSession, sessionCookieName, validSessionToken } from "./session-record";

export const notificationHubName = "attendags";

export async function connectNotifications(request: Request, url: URL, env: CloudflareEnv) {
  if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response(null, { status: 426 });
  }
  if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403 });

  const prefix = `${sessionCookieName}=`;
  const values = request.headers.get("Cookie")?.split(/;\s*/).filter((entry) => entry.startsWith(prefix));
  const token = values?.length === 1 ? values[0].slice(prefix.length) : undefined;
  if (!validSessionToken(token)) return new Response(null, { status: 401 });

  const digest = digestToken(token);
  const session = await findSession(env.DB, digest, Math.floor(Date.now() / 1000));
  if (!session || session.role === "master") return new Response(null, { status: 401 });

  return env.NOTIFICATION_HUB.getByName(notificationHubName).fetch("https://notification-hub/connect", {
    headers: {
      Upgrade: "websocket",
      "x-role": session.role,
      "x-account": session.id,
      "x-session": digest,
      "x-expiry": String(session.expires_at),
    },
  });
}
