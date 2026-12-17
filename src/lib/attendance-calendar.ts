import type { DisplayStatus } from "./attendance";

export type MonthStatuses = Partial<Record<string, DisplayStatus>>;

export const calendarStatuses = ["present", "half_day", "absent", "pending"] as const satisfies readonly DisplayStatus[];
export const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dateFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function isCalendarMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith("0000");
}

function utcDate(workDate: string) {
  return new Date(`${workDate}T00:00:00.000Z`);
}

export function shiftCalendarMonth(month: string, offset: -1 | 1) {
  const date = utcDate(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 7) : null;
}

export function calendarMonth(month: string) {
  const firstDate = `${month}-01`;
  const firstDay = utcDate(firstDate);
  const lastDay = utcDate(firstDate);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);

  return {
    label: monthFormat.format(firstDay),
    firstDate,
    lastDate: lastDay.toISOString().slice(0, 10),
    firstWeekday: firstDay.getUTCDay(),
    dayCount: lastDay.getUTCDate(),
  };
}

export function formatCalendarDate(workDate: string) {
  return dateFormat.format(utcDate(workDate));
}

export function countAttendanceStatuses(statuses: MonthStatuses) {
  const counts: Record<DisplayStatus, number> = { present: 0, half_day: 0, absent: 0, pending: 0 };
  for (const status of Object.values(statuses)) {
    if (status) counts[status]++;
  }
  return counts;
}
