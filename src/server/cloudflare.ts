import { createHash } from "node:crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { NotificationHub } from "./notification-hub";
import type { PasswordService } from "./password-service";

declare global {
  interface CloudflareEnv {
    DB: D1Database;
    CHAT_MEDIA: R2Bucket;
    VAPID_PUBLIC_KEY: string;
    VAPID_PRIVATE_KEY: string;
    PASSWORD_SERVICE: DurableObjectNamespace<PasswordService>;
    NOTIFICATION_HUB: DurableObjectNamespace<NotificationHub>;
  }
}

export function bindings() {
  return getCloudflareContext().env;
}

export function passwordServiceFor(username: string, headers: Headers) {
  const clientIp = headers.get("cf-connecting-ip") ?? "local";
  const attemptScope = createHash("sha256").update(JSON.stringify([username, clientIp])).digest("hex");
  return bindings().PASSWORD_SERVICE.getByName(attemptScope);
}
