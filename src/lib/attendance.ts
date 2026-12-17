export type SubmissionStatus = "present" | "absent";
export type ReviewStatus = SubmissionStatus | "half_day";
export type DisplayStatus = ReviewStatus | "pending";

export type AttendanceRecord = {
  employeeId: string;
  employeeName: string | null;
  approverName: string | null;
  schedulerName: string | null;
  markerName: string | null;
  workDate: string;
  submittedStatus: SubmissionStatus;
  reason: string | null;
  submittedAt: number;
  employeeEditedAt: number | null;
  reviewedStatus: ReviewStatus | null;
  reviewedAt: number | null;
  note: string | null;
  paymentPaid: number;
  paymentAt: number | null;
  paymentNote: string | null;
  version: number;
};

export type AttendanceResponse = { record?: AttendanceRecord | null; observedAt?: number; error?: string };
export type RecordChange = (workDate: string, record: AttendanceRecord | null, observedAt: number) => void;

export const statusLabels: Record<DisplayStatus, string> = {
  pending: "For approval",
  present: "Present",
  absent: "Absent",
  half_day: "Half day",
};

export const maxAttendanceText = 1000;
export const absenceNotice = "Absence confirmed. Only your boss can change this status.";

export function displayStatus(record: Pick<AttendanceRecord, "submittedStatus" | "reviewedStatus">): DisplayStatus {
  return record.reviewedStatus ?? (record.submittedStatus === "absent" ? "absent" : "pending");
}

export function isSubmissionStatus(value: unknown): value is SubmissionStatus {
  return value === "present" || value === "absent";
}

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return isSubmissionStatus(value) || value === "half_day";
}

export function isAttendanceVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function normalizeAttendanceText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.includes("\0")) return undefined;
  const text = value.trim();
  if (Array.from(text).length > maxAttendanceText) return undefined;
  return text || null;
}
