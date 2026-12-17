import { useEffect, useState } from "react";
import type { AttendanceResponse, RecordChange } from "../../lib/attendance";
import type { AttendanceViewer } from "../../lib/attendance-time";
import { AttendanceDetails } from "./attendance-details";
import { BossAttendance } from "./boss-attendance";
import { EmployeeAttendance } from "./employee-attendance";

const loadError = "Unable to load attendance for this date.";

export function AttendanceDayDetails({ role, workDate, employeeId, manilaToday, onRecordChange }: {
  role: AttendanceViewer;
  workDate: string;
  employeeId: string | null;
  manilaToday: string;
  onRecordChange: RecordChange;
}) {
  const [result, setResult] = useState<AttendanceResponse | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();

    async function loadDetails() {
      try {
        const query = new URLSearchParams({ date: workDate });
        if (role !== "employee" && employeeId) query.set("employee", employeeId);
        const response = await fetch(`/api/attendance?${query}`, { signal: request.signal });
        const data = await response.json() as AttendanceResponse;
        if (request.signal.aborted) return;
        if (!response.ok || data.record === undefined) {
          setResult({ error: data.error ?? loadError });
          return;
        }
        if (data.observedAt !== undefined) onRecordChange(workDate, data.record, data.observedAt);
        setResult(data);
      } catch {
        if (!request.signal.aborted) setResult({ error: loadError });
      }
    }

    void loadDetails();
    return () => request.abort();
  }, [workDate, employeeId, role, attempt, onRecordChange]);

  if (!result) return <p role="status" className="text-sm text-(--ink-muted)">Loading attendance…</p>;
  if (result.error) {
    return (
      <div className="grid justify-items-start gap-3">
        <p role="alert" className="text-sm text-(--error)">{result.error}</p>
        <button type="button" className="outline-button" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>Try again</button>
      </div>
    );
  }

  if (role === "supervisor") return result.record ? <AttendanceDetails record={result.record} />
    : <p className="text-sm text-(--ink-muted)">No attendance recorded for this date.</p>;
  return role === "employee"
    ? <EmployeeAttendance workDate={workDate} initialRecord={result.record ?? null} manilaToday={manilaToday} onRecordChange={onRecordChange} />
    : <BossAttendance workDate={workDate} employeeId={employeeId}
        initialRecord={result.record ?? null} onRecordChange={onRecordChange} />;
}
