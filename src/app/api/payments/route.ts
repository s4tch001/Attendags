import type { NextRequest } from "next/server";
import { isAccountId } from "../../../lib/account";
import { normalizeAttendanceText } from "../../../lib/attendance";
import { isCalendarMonth } from "../../../lib/attendance-calendar";
import { isWorkDate } from "../../../lib/attendance-time";
import { readAttendanceMonth } from "../../../server/attendance";
import { isSameOrigin, privateJson, readJson } from "../../../server/http";
import { publishCalendar } from "../../../server/notification-delivery";
import { updatePayments } from "../../../server/payments";
import { readSession } from "../../../server/session";

export async function GET(request: NextRequest) {
  const session = await readSession();
  if (!session || session.account.role !== "boss") return privateJson({ error: "Only the boss can open the payment editor." }, 403);
  const month = request.nextUrl.searchParams.get("month");
  if (!isCalendarMonth(month)) return privateJson({ error: "Invalid payment month." }, 400);
  const { statuses, payments, readStartedAt, employeeId } = await readAttendanceMonth("boss", session.account.id, month);
  return privateJson({ statuses, payments, readStartedAt, employeeId });
}

export async function PATCH(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session || session.account.role !== "boss") return privateJson({ error: "Only the boss can update payments." }, 403);
  const body = await readJson(request, 8192);
  if (!body || typeof body !== "object") return privateJson({ error: "Invalid payment details." }, 400);
  const { employeeId, dates, paid, note: rawNote, clearNote } = body as Record<string, unknown>;
  const note = normalizeAttendanceText(rawNote);
  if (!isAccountId(employeeId) || !Array.isArray(dates) || !dates.length || dates.length > 31
    || !dates.every(isWorkDate) || new Set(dates).size !== dates.length
    || typeof paid !== "boolean" || typeof clearNote !== "boolean" || note === undefined || (clearNote && note !== null)) {
    return privateJson({ error: "Select up to 31 attendance dates and enter a valid payment note." }, 400);
  }
  const month = dates[0].slice(0, 7);
  if (!dates.every(date => date.startsWith(`${month}-`))) return privateJson({ error: "Select dates from one month." }, 400);
  const saved = await updatePayments({
    employeeId, bossId: session.account.id, sessionDigest: session.digest, dates, paid, note, updateNote: clearNote || note !== null,
  });
  if (!saved) return privateJson({ error: "Attendance changed. Only existing, non-absent records can be marked." }, 409);
  publishCalendar({ type: "payment", employeeId, month, changes: saved });
  return privateJson({ changes: saved });
}
