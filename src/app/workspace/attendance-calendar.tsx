"use client";

import { ChevronRight, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { displayStatus, statusLabels, type RecordChange } from "../../lib/attendance";
import { calendarMonth, calendarStatuses, countAttendanceStatuses, formatCalendarDate, weekdays,
  type MonthStatuses } from "../../lib/attendance-calendar";
import { dateInZone, MANILA, viewerTimeZone, type AttendanceViewer } from "../../lib/attendance-time";
import { isPayable, mergePaymentStates, type MonthPayments, type PaymentChange } from "../../lib/payment";
import { calendarChanged, realtimeClientId, realtimeReconnected, type CalendarMessage } from "../../lib/realtime";
import { useLiveNotifications } from "../live-notifications";
import { AttendanceDayDetails } from "./attendance-day-details";
import { applyMonthChanges, useCalendarChanges } from "./calendar-changes";
import { CalendarMonthNav } from "./calendar-month-nav";
import { useWorkspaceTime } from "./use-workspace-time";
import { PaymentBadge, PaymentsDialog } from "./payments-dialog";
import { WorkspaceClock } from "./workspace-clock";

const dateCardsMedia = "(width < 1024px), (pointer: coarse) and (width < 1408px)";

export function AttendanceCalendar({ role, accountId, employeeId, employeeName, month, initialDate, initialStatuses, initialPayments, initialTime, followsToday, readStartedAt }: {
  role: AttendanceViewer;
  accountId: string;
  employeeId: string | null;
  employeeName: string | null;
  month: string;
  initialDate: string | null;
  initialStatuses: MonthStatuses;
  initialPayments: MonthPayments;
  initialTime: number;
  followsToday: boolean;
  readStartedAt: number;
}) {
  const router = useRouter();
  const now = useWorkspaceTime(initialTime);
  const today = dateInZone(now, viewerTimeZone(role));
  const manilaToday = dateInZone(now, MANILA);
  const todayMonth = today.slice(0, 7);
  const inCurrentMonth = month === todayMonth;
  const { changes, remember } = useCalendarChanges();
  const liveEvent = useLiveNotifications()?.liveEvent;
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const [paymentUpdates, setPaymentUpdates] = useState<MonthPayments>({});
  const list = useRef<HTMLOListElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const { label, dayCount, firstWeekday } = calendarMonth(month);
  const calendar = `${accountId}:${employeeId}:${month}`;
  const statuses = applyMonthChanges(initialStatuses, changes[calendar], readStartedAt);
  const counters = countAttendanceStatuses(statuses);
  const payments = { ...initialPayments };
  for (const [date, update] of Object.entries(paymentUpdates)) {
    if (update && date.startsWith(`${month}-`) && update.updatedAt >= (payments[date]?.updatedAt ?? 0)) payments[date] = update;
  }
  const payableDates = Object.keys(statuses).filter(date => isPayable(statuses[date]));
  const paidCount = payableDates.filter(date => payments[date]?.paid).length;

  const applyPayments = useCallback((updates?: PaymentChange[]) => {
    if (updates) setPaymentUpdates(current => mergePaymentStates(current, updates));
    else router.refresh();
  }, [router]);

  useEffect(() => {
    function handleChange(event: Event) {
      const change = (event as CustomEvent<CalendarMessage>).detail;
      if (change.employeeId !== employeeId) return;
      if (change.type === "payment") {
        applyPayments(change.changes);
        if (change.month === month && change.changes.some(entry => entry.workDate === selectedDate)) setDetailRevision(revision => revision + 1);
        return;
      }
      if (change.source === realtimeClientId()) return;
      remember(`${accountId}:${employeeId}:${change.workDate.slice(0, 7)}`, change.workDate,
        { status: change.status, observedAt: change.observedAt });
      applyPayments([change.payment]);
      if (change.workDate === selectedDate) setDetailRevision(revision => revision + 1);
    }
    function recover() {
      router.refresh();
      setDetailRevision(revision => revision + 1);
    }
    window.addEventListener(calendarChanged, handleChange);
    window.addEventListener(realtimeReconnected, recover);
    return () => {
      window.removeEventListener(calendarChanged, handleChange);
      window.removeEventListener(realtimeReconnected, recover);
    };
  }, [accountId, employeeId, month, applyPayments, remember, router, selectedDate]);

  const onRecordChange = useCallback<RecordChange>((workDate, record, observedAt) => {
    remember(calendar, workDate, { status: record ? displayStatus(record) : null, observedAt });
    if (record) applyPayments([{ workDate, paid: record.paymentPaid === 1, updatedAt: record.paymentAt ?? 0 }]);
  }, [applyPayments, calendar, remember]);

  const scrollToToday = useCallback((focus = false) => {
    const days = list.current;
    const target = days?.querySelector<HTMLButtonElement>('[aria-current="date"]');
    if (!days || !target) return;
    if (matchMedia(dateCardsMedia).matches) {
      if (focus) target.focus({ preventScroll: true });
      const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
      // On shallow screens both the panel and the date list can scroll.
      const panel = days.closest(".month-calendar");
      if (panel && panel.scrollHeight > panel.clientHeight) {
        target.scrollIntoView({ block: "center", behavior });
        return;
      }
      const listBounds = days.getBoundingClientRect();
      const targetBounds = target.getBoundingClientRect();
      const visibleTop = Math.max(0, listBounds.top);
      const visibleBottom = Math.min(innerHeight, listBounds.bottom);
      const targetTop = visibleTop + Math.max(0, (visibleBottom - visibleTop - targetBounds.height) / 2);
      const startScroll = days.scrollTop;
      const top = Math.max(0, Math.min(days.scrollHeight - days.clientHeight, startScroll + targetBounds.top - targetTop));
      days.scrollTo({ top, behavior });

      // At the end of a month the list can run out of scroll room before the card clears the viewport edge.
      const finalTop = targetBounds.top + startScroll - top;
      const overflow = finalTop + targetBounds.height - innerHeight;
      if (overflow > 0) window.scrollBy({ top: overflow + 8, behavior });
      else if (finalTop < 0) window.scrollBy({ top: finalTop - 8, behavior });
    } else if (focus) target.focus();
  }, []);

  useEffect(() => {
    if (!inCurrentMonth || initialDate) return;
    const layout = matchMedia(dateCardsMedia);
    let frame = requestAnimationFrame(() => scrollToToday());
    function onLayoutChange() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => scrollToToday());
    }
    layout.addEventListener("change", onLayoutChange);
    return () => {
      cancelAnimationFrame(frame);
      layout.removeEventListener("change", onLayoutChange);
    };
  }, [inCurrentMonth, initialDate, today, scrollToToday]);

  useEffect(() => {
    if (selectedDate && !dialog.current?.open) dialog.current?.showModal();
  }, [selectedDate]);

  useEffect(() => {
    if (followsToday && !inCurrentMonth && !selectedDate && !paymentOpen) router.replace(`/workspace?month=${todayMonth}`);
  }, [followsToday, inCurrentMonth, router, selectedDate, paymentOpen, todayMonth]);

  useEffect(() => {
    if (role !== "employee" && liveEvent && liveEvent.employeeId !== employeeId && liveEvent.createdAt > readStartedAt) router.refresh();
  }, [role, liveEvent, employeeId, readStartedAt, router]);

  return (
    <>
      <div className="calendar-intro">
        <WorkspaceClock instant={now} role={role} />
      </div>

      <section className="month-calendar" aria-label="Attendance calendar">
        <div className="calendar-toolbar" data-payments={role === "boss" || undefined}>
          <CalendarMonthNav month={month} />
          <div className="calendar-toolbar-actions">
            {role === "boss" && (
              <button type="button" className="outline-button calendar-payment-action" aria-haspopup="dialog" aria-controls="payments-dialog"
                disabled={!employeeId} onClick={() => setPaymentOpen(true)}>Payments</button>
            )}
            <div className="calendar-date-actions">
              {inCurrentMonth
                ? <button type="button" className="outline-button" onClick={() => scrollToToday(true)}>Today</button>
                : <Link className="outline-button" href={`/workspace?month=${todayMonth}`} prefetch={false}>Today</Link>}
              {today !== manilaToday && (manilaToday.startsWith(`${month}-`)
                ? <button type="button" className="calendar-manila-link" aria-haspopup="dialog" onClick={() => setSelectedDate(manilaToday)}>Philippines today</button>
                : <Link href={`/workspace?date=${manilaToday}`} prefetch={false} className="calendar-manila-link">Philippines today</Link>)}
            </div>
          </div>
        </div>

        <h2 id="month-totals-title" className="calendar-totals-title">Monthly totals</h2>
        <dl className="calendar-counters" aria-labelledby="month-totals-title">
          {calendarStatuses.map((status) => (
            <div className="calendar-counter" key={status} data-status={status}>
              <dt><span aria-hidden="true" className="attendance-dot" />{statusLabels[status]}</dt>
              <dd>{counters[status]}</dd>
            </div>
          ))}
        </dl>
        <h2 className="calendar-totals-title" id="payment-totals-title">Monthly payments</h2>
        <dl className="calendar-payment-totals" aria-labelledby="payment-totals-title">
          <div><dt><PaymentBadge paid /></dt><dd>{paidCount}</dd></div>
          <div><dt><PaymentBadge paid={false} /></dt><dd>{payableDates.length - paidCount}</dd></div>
        </dl>

        <div className="calendar-weekdays" aria-hidden="true">
          {weekdays.map((day) => <span key={day}>{day}</span>)}
        </div>
        <ol className="calendar-days" aria-label={`Dates in ${label}`} ref={list}>
          {Array.from({ length: firstWeekday }, (_, index) => <li className="calendar-spacer" key={`spacer-${index}`} aria-hidden="true" />)}
          {Array.from({ length: dayCount }, (_, index) => {
            const number = index + 1;
            const workDate = `${month}-${String(number).padStart(2, "0")}`;
            const weekday = weekdays[(firstWeekday + index) % weekdays.length];
            const status = statuses[workDate];
            const isToday = workDate === today;
            const statusLabel = status ? statusLabels[status] : "No record";
            const payable = isPayable(status);
            const paid = payments[workDate]?.paid === true;

            return (
              <li key={workDate}>
                <button type="button" className="calendar-day" data-date={workDate} data-status={status}
                  aria-label={`${formatCalendarDate(workDate)}, ${statusLabel}${payable ? (paid ? ", Paid" : ", Unpaid") : ""}`} aria-current={isToday ? "date" : undefined}
                  aria-haspopup="dialog" onClick={() => setSelectedDate(workDate)}>
                  <time className="calendar-day-date" dateTime={workDate}>
                    <span className="calendar-card-weekday">{weekday}</span><span>{number}</span>
                  </time>
                  <span className="calendar-day-status-group">
                    <span className={status ? "calendar-day-status" : "calendar-day-empty"}>
                      {status && <span aria-hidden="true" className="attendance-dot" />}{statusLabel}
                    </span>
                    {payable && <PaymentBadge paid={paid} />}
                  </span>
                  {isToday && <span className="calendar-today-label" aria-hidden="true">Today</span>}
                  <ChevronRight className="calendar-card-chevron" aria-hidden="true" size={17} />
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      {role === "boss" && employeeId && paymentOpen && (
        <PaymentsDialog initialMonth={month} employeeId={employeeId} employeeName={employeeName} accountId={accountId}
          initialStatuses={statuses} initialPayments={payments} paymentUpdates={paymentUpdates}
          onClose={() => setPaymentOpen(false)} onSaved={applyPayments} />
      )}

      <dialog className="attendance-dialog" ref={dialog} aria-labelledby="attendance-dialog-title" onClose={() => setSelectedDate(null)}>
        {selectedDate && (
          <>
            <div className="attendance-dialog-header">
              <div>
                <p>Attendance date · Philippines</p>
                <h2 id="attendance-dialog-title"><time dateTime={selectedDate}>{formatCalendarDate(selectedDate)}</time></h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close attendance details" onClick={() => dialog.current?.close()}>
                <X aria-hidden="true" size={20} />
              </button>
            </div>
            <div className="attendance-dialog-body">
              {role !== "employee" && employeeName && (
                <p className="mb-4 text-sm text-(--ink-muted)">Employee <span className="font-semibold text-(--ink) wrap-anywhere">{employeeName}</span></p>
              )}
              <AttendanceDayDetails key={`${selectedDate}:${detailRevision}`} role={role} workDate={selectedDate}
                employeeId={employeeId} manilaToday={manilaToday} onRecordChange={onRecordChange} />
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
