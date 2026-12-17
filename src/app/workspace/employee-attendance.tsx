"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { absenceNotice, maxAttendanceText, type AttendanceRecord, type AttendanceResponse, type RecordChange, type SubmissionStatus } from "../../lib/attendance";
import { AttendanceDetails } from "./attendance-details";
import { realtimeClientId } from "../../lib/realtime";

const saveError = "Unable to save attendance. Try again.";

export function EmployeeAttendance({ workDate, initialRecord, manilaToday, onRecordChange }: {
  workDate: string;
  initialRecord: AttendanceRecord | null;
  manilaToday: string;
  onRecordChange: RecordChange;
}) {
  const [record, setRecord] = useState(initialRecord);
  const [enteringReason, setEnteringReason] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const canEdit = record?.submittedStatus === "present" && record.reviewedStatus === null && workDate <= manilaToday;
  const canSubmit = !record && workDate <= manilaToday;

  useEffect(() => {
    if (enteringReason) reasonField.current?.focus();
  }, [enteringReason]);

  async function submit(status: SubmissionStatus, reason: string | null) {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Attendags-Client": realtimeClientId() },
        body: JSON.stringify({ workDate, status, reason, version: record?.version ?? null }),
      });
      const result = await response.json() as AttendanceResponse;
      if (result.record !== undefined) {
        setRecord(result.record);
        if (result.observedAt !== undefined) onRecordChange(workDate, result.record, result.observedAt);
      }
      if (!response.ok || !result.record) {
        setError(result.error ?? saveError);
        return;
      }

      setEnteringReason(false);
      setNotice(status === "absent" ? absenceNotice : "Attendance submitted for approval.");
    } catch {
      setError(saveError);
    } finally {
      setPending(false);
    }
  }

  function submitAbsence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) {
      setError("Enter a reason for your absence.");
      return;
    }
    void submit("absent", reason);
  }

  return (
    <>
      {record ? <AttendanceDetails record={record} /> : <p className="text-sm text-(--ink-muted)">No attendance recorded.</p>}
      {(record?.markerName || record?.schedulerName) && (
        <p className="mt-4 text-sm text-(--ink-muted)">Only your boss can change this attendance record.</p>
      )}
      {(canEdit || canSubmit) && (
        <div className="mt-5">
          {enteringReason ? (
            <form className="grid gap-3" action="/api/attendance" method="post" onSubmit={submitAbsence}>
              <label className="form-field">
                <span>Reason</span>
                <textarea ref={reasonField} name="reason" required maxLength={maxAttendanceText} rows={3} disabled={pending} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : "Submit absence"}</button>
                <button type="button" className="outline-button" disabled={pending} onClick={() => { setEnteringReason(false); setError(""); }}>Cancel</button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canSubmit && <button type="button" className="primary-button" disabled={pending}
                onClick={() => void submit("present", null)}>{pending ? "Saving…" : "Present"}</button>}
              <button type="button" className="outline-button" disabled={pending}
                onClick={() => { setEnteringReason(true); setError(""); setNotice(""); }}>{canEdit ? "Change to absent" : "Absent"}</button>
            </div>
          )}
        </div>
      )}
      {error && <p className="mt-4 text-sm text-(--error)" role="alert">{error}</p>}
      {notice && <p className="mt-4 text-sm font-medium text-(--accent)" role="status">{notice}</p>}
    </>
  );
}
