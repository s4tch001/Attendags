"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { maxAttendanceText, statusLabels } from "../../lib/attendance";
import { calendarMonth, type MonthStatuses } from "../../lib/attendance-calendar";
import { isPayable, paymentLabel, type MonthPayments, type PaymentChange } from "../../lib/payment";
import { realtimeReconnected } from "../../lib/realtime";
import { applyMonthChanges, useCalendarChanges } from "./calendar-changes";
import { CalendarMonthNav } from "./calendar-month-nav";

type PaymentMonth = { statuses: MonthStatuses; payments: MonthPayments; readStartedAt: number; employeeId: string | null };

export function PaymentBadge({ paid }: { paid: boolean }) {
  return <span className="payment-badge" data-paid={paid} aria-label={paid ? "Paid" : "Unpaid"}>{paymentLabel(paid)}</span>;
}

export function PaymentsDialog({ initialMonth, employeeId, employeeName, accountId, initialStatuses, initialPayments, paymentUpdates, onClose, onSaved }: {
  initialMonth: string;
  employeeId: string;
  employeeName: string | null;
  accountId: string;
  initialStatuses: MonthStatuses;
  initialPayments: MonthPayments;
  paymentUpdates: MonthPayments;
  onClose: () => void;
  onSaved: (changes?: PaymentChange[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { changes } = useCalendarChanges();
  const [month, setMonth] = useState(initialMonth);
  const [months, setMonths] = useState<Partial<Record<string, PaymentMonth>>>({});
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [clearNote, setClearNote] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const { label, dayCount } = calendarMonth(month);
  const usingCalendarMonth = month === initialMonth;
  const snapshot = months[month];
  const ready = usingCalendarMonth || Boolean(snapshot);
  const statuses = usingCalendarMonth ? initialStatuses
    : snapshot ? applyMonthChanges(snapshot.statuses, changes[`${accountId}:${employeeId}:${month}`], snapshot.readStartedAt) : {};
  const dates = Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  const eligible = dates.filter(date => isPayable(statuses[date]));
  const visibleDates = dates.filter(date => isPayable(statuses[date]) || statuses[date] === "pending");
  const checked = selected.filter(date => isPayable(statuses[date]));
  const checkedDates = new Set(checked);
  const paidDates = new Set(eligible.filter(alreadyPaid));
  const selectionGroups = [
    { label: "Select All", dates: eligible },
    { label: "Select all unpaid", dates: eligible.filter(date => !paidDates.has(date)) },
    { label: "Select all paid", dates: [...paidDates] },
  ];

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    if (usingCalendarMonth || snapshot) return;
    const controller = new AbortController();
    async function loadMonth() {
      try {
        const response = await fetch(`/api/payments?month=${month}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json() as PaymentMonth;
        if (controller.signal.aborted) return;
        if (data.employeeId !== employeeId) {
          setLoadError("The active employee changed. Reopen Payments to continue.");
          return;
        }
        setMonths(current => ({ ...current, [month]: data }));
      } catch {
        if (!controller.signal.aborted) setLoadError("Unable to load payments for this month.");
      }
    }
    void loadMonth();
    return () => controller.abort();
  }, [employeeId, loadAttempt, month, snapshot, usingCalendarMonth]);

  useEffect(() => {
    function refreshHistory() {
      setMonths({});
      setLoadError("");
      setLoadAttempt(value => value + 1);
    }
    window.addEventListener(realtimeReconnected, refreshHistory);
    return () => window.removeEventListener(realtimeReconnected, refreshHistory);
  }, []);

  function changeMonth(next: string) {
    setMonth(next);
    setSelected([]);
    setNote("");
    setClearNote(false);
    setFeedback(null);
    setLoadError("");
  }

  function alreadyPaid(date: string) {
    if (usingCalendarMonth) return initialPayments[date]?.paid === true;
    const saved = snapshot?.payments[date];
    const live = paymentUpdates[date];
    return (live && live.updatedAt >= (saved?.updatedAt ?? 0) ? live : saved)?.paid === true;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (pending || !checked.length || !(submitter instanceof HTMLButtonElement)) return;
    const paid = submitter.value === "paid";
    setPending(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/payments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, dates: checked, paid, note: clearNote ? null : note, clearNote }),
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        setFeedback({ text: result.error ?? "Unable to save payments.", error: true });
        if (response.status === 409) {
          if (usingCalendarMonth) onSaved();
          else setMonths(current => ({ ...current, [month]: undefined }));
        }
        return;
      }
      const result = await response.json() as { changes: PaymentChange[] };
      setFeedback({ text: `${checked.length} ${checked.length === 1 ? "date" : "dates"} marked ${paid ? "paid" : "unpaid"}.` });
      setSelected([]);
      setNote("");
      setClearNote(false);
      onSaved(result.changes);
    } catch {
      setFeedback({ text: "Unable to save payments. Try again.", error: true });
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog ref={dialog} className="attendance-dialog payments-dialog" id="payments-dialog" aria-labelledby="payments-title"
      onClose={onClose} onCancel={event => { if (pending) event.preventDefault(); }}>
      <div className="attendance-dialog-header">
        <div>
          <h2 id="payments-title">Payments</h2>
          {employeeName && <p>{employeeName}</p>}
        </div>
        <button type="button" className="icon-button" aria-label="Close payments" disabled={pending} onClick={() => dialog.current?.close()}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <form className="attendance-dialog-body grid gap-4" onSubmit={save}>
        <CalendarMonthNav month={month} onChange={changeMonth} disabled={pending} />
        {!ready && (loadError
          ? <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-(--error)" role="alert">{loadError}</p>
              <button className="outline-button" type="button" onClick={() => {
                setLoadError("");
                setLoadAttempt(value => value + 1);
              }}>Retry</button>
            </div>
          : <p className="text-sm text-(--ink-muted)" role="status">Loading payments…</p>)}
        {ready && <fieldset className="grid gap-2" disabled={pending}>
          <legend className="font-semibold">Select attendance dates</legend>
          <div className="flex flex-wrap items-center gap-x-5">
            {selectionGroups.map(({ label, dates: groupDates }) => {
              const count = groupDates.filter(date => checkedDates.has(date)).length;
              const allSelected = groupDates.length > 0 && count === groupDates.length;
              return (
                <label key={label} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={allSelected} disabled={!groupDates.length}
                    ref={input => { if (input) input.indeterminate = count > 0 && !allSelected; }}
                    onChange={event => {
                      const select = event.target.checked;
                      setSelected(current => select ? [...new Set([...current, ...groupDates])]
                        : current.filter(date => !groupDates.includes(date)));
                    }} />
                  {label}
                </label>
              );
            })}
          </div>
          <p className="text-sm text-(--ink-muted)" role="status">{checked.length} selected</p>
          <div className="payment-date-list" key={month}>
            {visibleDates.map(date => {
              const status = statuses[date];
              const selectable = isPayable(status);
              return (
                <label key={date} className="payment-date-option" data-disabled={!selectable || undefined}>
                  <input type="checkbox" disabled={!selectable} checked={checkedDates.has(date)}
                    onChange={event => setSelected(current => event.target.checked ? [...current, date] : current.filter(item => item !== date))} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{label.split(" ")[0]} {Number(date.slice(-2))}</span>
                    <span className="block text-xs text-(--ink-muted)">{status ? statusLabels[status] : "No attendance"}</span>
                  </span>
                  {selectable && <PaymentBadge paid={paidDates.has(date)} />}
                </label>
              );
            })}
          </div>
        </fieldset>}
        <label className="form-field">
          <span>Payment note (optional)</span>
          <textarea value={note} onChange={event => setNote(event.target.value)} rows={2} maxLength={maxAttendanceText}
            disabled={!ready || pending || clearNote} placeholder="Leave blank to keep existing notes" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={clearNote} disabled={!ready || pending} onChange={event => setClearNote(event.target.checked)} />
          Clear existing payment notes
        </label>
        {feedback && <p className={feedback.error ? "text-sm text-(--error)" : "text-sm text-(--accent)"}
          role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="submit" value="unpaid" className="outline-button" disabled={pending || !checked.length}>Mark unpaid</button>
          <button type="submit" value="paid" className="primary-button" disabled={pending || !checked.length}>Mark paid</button>
        </div>
      </form>
    </dialog>
  );
}
