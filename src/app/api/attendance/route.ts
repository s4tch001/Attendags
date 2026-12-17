import type { NextRequest } from "next/server";
import { isAccountId } from "../../../lib/account";
import { displayStatus, isAttendanceVersion, isReviewStatus, isSubmissionStatus, normalizeAttendanceText, type AttendanceRecord } from "../../../lib/attendance";
import type { AttendanceRole } from "../../../lib/attendance-time";
import { isWorkDate } from "../../../lib/attendance-time";
import { markAttendance, readBossAttendance, readEmployeeAttendance, reviewAttendance, submitEmployeeAttendance } from "../../../server/attendance";
import { isSameOrigin, privateJson, readJson } from "../../../server/http";
import { publishNotification } from "../../../server/notification-delivery";
import { readSession } from "../../../server/session";

function savedAttendance(request: NextRequest, recipient: AttendanceRole, record: AttendanceRecord, changed: boolean) {
  const observedAt = Date.now();
  const source = request.headers.get("x-attendags-client");
  if (changed) publishNotification(recipient, {
    type: "attendance", employeeId: record.employeeId, workDate: record.workDate, status: displayStatus(record), observedAt,
    source: isAccountId(source) ? source : null,
    payment: { workDate: record.workDate, paid: record.paymentPaid === 1, updatedAt: record.paymentAt ?? 0 },
  });
  return privateJson({ record, observedAt });
}

export async function GET(request: NextRequest) {
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  const { id, role } = session.account;
  if (role === "master") return privateJson({ error: "Access denied." }, 403);

  const workDate = request.nextUrl.searchParams.get("date");
  if (!isWorkDate(workDate)) return privateJson({ error: "Invalid attendance date." }, 400);
  const employee = request.nextUrl.searchParams.get("employee");
  if (employee !== null && !isAccountId(employee)) return privateJson({ error: "Invalid employee." }, 400);

  const observedAt = Date.now();
  const record = await (role === "employee" ? readEmployeeAttendance(id, workDate) : readBossAttendance(workDate, employee));
  return privateJson({ record, observedAt });
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (session.account.role !== "employee") return privateJson({ error: "Access denied." }, 403);

  const body = await readJson(request, 8192);
  if (!body || typeof body !== "object") return privateJson({ error: "Invalid attendance details." }, 400);
  const values = body as Record<string, unknown>;
  const { workDate, status, version } = values;
  if (!isWorkDate(workDate) || !isSubmissionStatus(status) || (version !== null && !isAttendanceVersion(version))) {
    return privateJson({ error: "Invalid attendance details." }, 400);
  }

  const reason = status === "absent" ? normalizeAttendanceText(values.reason) : null;
  if (reason === undefined || (status === "absent" && reason === null)) {
    return privateJson({ error: "Enter an absence reason of up to 1,000 characters." }, 400);
  }

  const result = await submitEmployeeAttendance({
    employeeId: session.account.id, sessionDigest: session.digest, workDate, status, reason, expectedVersion: version,
  });
  if (result.outcome === "date") return privateJson({ error: "Attendance cannot be submitted for a future date in the Philippines." }, 422);
  if (result.outcome === "conflict") {
    const locked = result.record && (result.record.submittedStatus === "absent" || result.record.reviewedStatus !== null);
    return privateJson({
      error: locked ? "Only your boss can change this attendance record." : "Attendance changed. Check the current record and try again.",
      record: result.record,
      observedAt: Date.now(),
    }, 409);
  }
  return savedAttendance(request, "boss", result.record, result.changed);
}

export async function PATCH(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (session.account.role !== "boss") return privateJson({ error: "Access denied." }, 403);

  const body = await readJson(request, 8192);
  if (!body || typeof body !== "object") return privateJson({ error: "Invalid approval details." }, 400);
  const values = body as Record<string, unknown>;
  const { employeeId, workDate, status, version } = values;
  if (!isAccountId(employeeId) || !isWorkDate(workDate) || !isReviewStatus(status)
    || (version !== null && !isAttendanceVersion(version))) {
    return privateJson({ error: "Invalid approval details." }, 400);
  }

  const note = normalizeAttendanceText(values.note);
  if (note === undefined) return privateJson({ error: "Enter a note of up to 1,000 characters." }, 400);

  const change = { bossId: session.account.id, sessionDigest: session.digest, employeeId, workDate, status, note };
  const result = version === null
    ? await markAttendance(change)
    : await reviewAttendance({ ...change, expectedVersion: version });
  if (result.outcome === "conflict") {
    return privateJson({ error: "Attendance changed. Check the current record and try again.", record: result.record, observedAt: Date.now() }, 409);
  }
  return savedAttendance(request, "employee", result.record, result.changed);
}
