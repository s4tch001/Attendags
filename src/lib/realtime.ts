import type { DisplayStatus } from "./attendance";
import type { PaymentChange } from "./payment";

export const calendarChanged = "attendags:calendar-changed";
export const activityChanged = "attendags:activity-changed";
export const realtimeReconnected = "attendags:reconnected";
export const inboxRead = "attendags:inbox-read";
export const chatUpdated = "chat:updated";
export const chatReset = "chat:reset";
export type ChatResetKind = "all" | "media";

export type InboxReadMessage = { type: "inbox-read"; latestId: number; hasUnread: boolean; id?: number; seenThrough?: number };

export type CalendarMessage =
  | { type: "payment"; employeeId: string; month: string; changes: PaymentChange[] }
  | { type: "attendance"; employeeId: string; workDate: string; status: DisplayStatus; observedAt: number;
      payment: PaymentChange; source: string | null };

let client: string | undefined;

export function realtimeClientId() {
  return client ??= crypto.randomUUID();
}
