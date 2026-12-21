import { LOS_ANGELES, MANILA, viewerTimeZone, type AttendanceRole } from "./attendance-time";

export type ChatRole = AttendanceRole;
type ChatZone = typeof LOS_ANGELES | typeof MANILA;

function formatTime(stamp: number, zone: ChatZone, includeYear = false) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
    ...(zone === LOS_ANGELES ? { timeZoneName: "short" } : {}),
  });
  const formatted = formatter.format(stamp);
  return zone === MANILA ? `${formatted} PHT` : formatted;
}

export function formatChatTimestamp(stamp: number, role: ChatRole) {
  return formatTime(stamp, viewerTimeZone(role));
}

export function formatChatTooltip(stamp: number, role: ChatRole) {
  const la = `LA ${formatTime(stamp, LOS_ANGELES, true)}`;
  const ph = `PH ${formatTime(stamp, MANILA, true)}`;
  return role === "boss" ? `${la}\n${ph}` : `${ph}\n${la}`;
}

export function formatChatImageAttribution(name: string, stamp: number, role: ChatRole) {
  const la = `Los Angeles: ${formatTime(stamp, LOS_ANGELES, true)}`;
  const ph = `Philippines: ${formatTime(stamp, MANILA, true)}`;
  return role === "boss" ? `${name} · ${la} · ${ph}` : `${name} · ${ph} · ${la}`;
}
