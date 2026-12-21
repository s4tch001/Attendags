import handler from "../.open-next/worker.js";
import { connectNotifications, notificationHubName } from "./server/notification-socket";
import { nextChatDeletionAt } from "./lib/chat-storage";
import { maintainChatStorage } from "./server/chat-storage";

export { PasswordService } from "./server/password-service";
export { NotificationHub } from "./server/notification-hub";

function securityPolicy(nonce: string, url: URL) {
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'`,
    "script-src-attr 'none'",
    "worker-src 'self'",
    "manifest-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    "font-src 'self'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${url.protocol === "https:" ? "wss" : "ws"}://${url.host}`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export default {
  async scheduled(controller, env) {
    const scheduledAt = controller.scheduledTime;
    const dailyCleanup = nextChatDeletionAt(scheduledAt - 1) === scheduledAt;
    try {
      await maintainChatStorage(env.DB, env.CHAT_MEDIA, scheduledAt, dailyCleanup);
    } finally {
      // Refresh open conversations and unread counts at Manila midnight
      // without discarding unrelated unsent drafts.
      if (dailyCleanup) {
        await env.NOTIFICATION_HUB.getByName(notificationHubName).publishChatRetention();
      }
    }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/notifications/socket") return connectNotifications(request, url, env);
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const policy = securityPolicy(nonce, url);
    const headers = new Headers(request.headers);
    headers.set("x-attendags-origin", url.origin);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", policy);

    const response = await handler.fetch(new Request(request, { headers }), env, ctx);
    const secured = new Response(response.body, response);
    secured.headers.set("Content-Security-Policy", policy);
    secured.headers.set("X-Robots-Tag", "noindex, nofollow");
    secured.headers.set("X-Content-Type-Options", "nosniff");
    secured.headers.set("X-Frame-Options", "DENY");
    secured.headers.set("Referrer-Policy", "same-origin");
    secured.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (url.protocol === "https:") secured.headers.set("Strict-Transport-Security", "max-age=31536000");
    return secured;
  },
} satisfies ExportedHandler<CloudflareEnv>;
