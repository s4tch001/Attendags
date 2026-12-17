export const MANILA = "Asia/Manila";
export const LOS_ANGELES = "America/Los_Angeles";

export type AttendanceTimeZone = typeof MANILA | typeof LOS_ANGELES;
export type AttendanceRole = "boss" | "employee";
export type AttendanceViewer = AttendanceRole | "supervisor";

export const timeZoneLabels: Record<AttendanceTimeZone, string> = {
  [MANILA]: "Philippines",
  [LOS_ANGELES]: "Los Angeles",
};

function dateFormatter(timeZone: AttendanceTimeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, calendar: "iso8601", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit",
  });
}

function timeFormatter(timeZone: AttendanceTimeZone, showSeconds: boolean) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    ...(showSeconds ? { second: "2-digit" } : {}), timeZoneName: "short",
  });
}

const dateFormatters = { [MANILA]: dateFormatter(MANILA), [LOS_ANGELES]: dateFormatter(LOS_ANGELES) };
const clockFormatters = { [MANILA]: timeFormatter(MANILA, false), [LOS_ANGELES]: timeFormatter(LOS_ANGELES, false) };
const timestampFormatters = { [MANILA]: timeFormatter(MANILA, true), [LOS_ANGELES]: timeFormatter(LOS_ANGELES, true) };

export function viewerTimeZone(role: AttendanceViewer): AttendanceTimeZone {
  return role === "boss" ? LOS_ANGELES : MANILA;
}

export function dateInZone(instant: number, timeZone: AttendanceTimeZone): string {
  const parts = dateFormatters[timeZone].formatToParts(instant);
  const part = (type: "year" | "month" | "day") => parts.find((entry) => entry.type === type)?.value;
  return `${part("year")?.padStart(4, "0")}-${part("month")}-${part("day")}`;
}

export function formatAttendanceTime(instant: number, timeZone: AttendanceTimeZone, showSeconds = true): string {
  return (showSeconds ? timestampFormatters : clockFormatters)[timeZone].format(instant);
}

export function isWorkDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
