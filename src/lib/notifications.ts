import type { DisplayStatus, ReviewStatus } from "./attendance";

export type NotificationEvent = {
  id: number;
  employeeId: string;
  actorName: string | null;
  isRead: number;
  workDate: string;
  kind: "submitted" | "edited" | "reviewed";
  status: ReviewStatus;
  createdAt: number;
};

export type NotificationPage = { items: NotificationEvent[]; hasMore: boolean; seenThrough: number; hasUnread: boolean };

export function notificationStatus(event: NotificationEvent): DisplayStatus {
  return event.kind === "reviewed" || event.status === "absent" ? event.status : "pending";
}
