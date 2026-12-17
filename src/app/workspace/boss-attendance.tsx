"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { isReviewStatus, maxAttendanceText, statusLabels, type AttendanceRecord, type AttendanceResponse, type RecordChange } from "../../lib/attendance";
import { AttendanceDetails } from "./attendance-details";
import { realtimeClientId } from "../../lib/realtime";

const saveError = "Unable to save attendance. Try again.";

export function BossAttendance({ workDate, employeeId, initialRecord, onRecordChange }: {
  workDate: string;
  employeeId: string | null;
  initialRecord: AttendanceRecord | null;
  onRecordChange: RecordChange;
}) {
  const [record, setRecord] = useState(initialRecord);
  const [note, setNote] = useState(initialRecord?.note ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const targetEmployee = record?.employeeId ?? employeeId;

  async function saveReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const status = submitter instanceof HTMLButtonElement ? submitter.value : undefined;
    if (!targetEmployee || pending || !isReviewStatus(status)) return;

    setPending(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/attendance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Attendags-Client": realtimeClientId() },
        body: JSON.stringify({ employeeId: targetEmployee, workDate, status, note, version: record?.version ?? null }),
      });
      const result = await response.json() as AttendanceResponse;
      if (result.record !== undefined) {
        const previousNote = record?.note ?? "";
        setRecord(result.record);
        if (result.observedAt !== undefined) onRecordChange(workDate, result.record, result.observedAt);
        if (response.ok || note.trim() === previousNote) setNote(result.record?.note ?? "");
      }
      if (!response.ok || !result.record) {
        setError(result.error ?? saveError);
        return;
      }

      setNotice(`Attendance marked as ${statusLabels[status].toLowerCase()}.`);
    } catch {
      setError(saveError);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {record ? <AttendanceDetails record={record} /> : (
        <p className="text-sm text-(--ink-muted)">No attendance recorded for this date.</p>
      )}
      {targetEmployee && (
        <form className="mt-5 grid gap-3" action="/api/attendance" method="post" onSubmit={saveReview}>
          <div className="form-field">
            <label htmlFor="boss-attendance-note">Note (optional)</label>
            <textarea id="boss-attendance-note" name="note" maxLength={maxAttendanceText} rows={3} disabled={pending}
              value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" value="absent" className="outline-button" disabled={pending}>{record ? "Absent" : "Mark as absent"}</button>
            <button type="submit" value="half_day" className="outline-button" disabled={pending}>{record ? "Half day" : "Mark as half day"}</button>
            <button type="submit" value="present" className="primary-button" disabled={pending}>Mark as present</button>
          </div>
        </form>
      )}
      {error && <p className="mt-4 text-sm text-(--error)" role="alert">{error}</p>}
      {notice && <p className="mt-4 text-sm font-medium text-(--accent)" role="status">{notice}</p>}
    </>
  );
}
