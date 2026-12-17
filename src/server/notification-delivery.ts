import { sendPush } from "./push";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { AttendanceRole, AttendanceViewer } from "../lib/attendance-time";
import type { CalendarMessage, InboxReadMessage } from "../lib/realtime";
import type { NotificationHub } from "./notification-hub";
import { notificationHubName } from "./notification-socket";

function deliver(task: (hub: DurableObjectStub<NotificationHub>) => Promise<void>) {
  const { env, ctx } = getCloudflareContext();
  const run = async () => task(env.NOTIFICATION_HUB.getByName(notificationHubName));
  ctx.waitUntil(run().catch(() => run()).catch(() => { console.error("Notification delivery unavailable."); }));
}

export function publishNotification(role: AttendanceRole, calendar: CalendarMessage) {
  deliver((hub) => hub.publish(role, calendar));
  getCloudflareContext().ctx.waitUntil(sendPush(role).catch(() => console.error("Push delivery unavailable.")));
}

export function disconnectNotificationSockets(tag: string) {
  deliver((hub) => hub.disconnect(tag));
}

export function publishCalendar(change: CalendarMessage) {
  deliver((hub) => hub.publishCalendar(change));
}

export function publishActivity() {
  deliver((hub) => hub.publishActivity());
}

export function publishInboxRead(accountId: string, role: AttendanceViewer, change: Omit<InboxReadMessage, "type">) {
  deliver((hub) => hub.publishInboxRead(accountId, role, { type: "inbox-read", ...change }));
}
