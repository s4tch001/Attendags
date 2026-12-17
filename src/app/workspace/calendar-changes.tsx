"use client";

import { createContext, useCallback, useContext, useState } from "react";
import type { ReactNode } from "react";
import type { DisplayStatus } from "../../lib/attendance";
import type { MonthStatuses } from "../../lib/attendance-calendar";

type DayChange = { status: DisplayStatus | null; observedAt: number };
type DateChanges = Partial<Record<string, DayChange>>;
type MonthChanges = Partial<Record<string, DateChanges>>;

export function applyMonthChanges(statuses: MonthStatuses, changes: DateChanges | undefined, readStartedAt: number) {
  const updated = { ...statuses };
  for (const [workDate, change] of Object.entries(changes ?? {})) {
    if (!change || change.observedAt < readStartedAt) continue;
    if (change.status) updated[workDate] = change.status;
    else delete updated[workDate];
  }
  return updated;
}

const CalendarChangesContext = createContext<{
  changes: MonthChanges;
  remember: (calendar: string, workDate: string, update: DayChange) => void;
} | null>(null);

export function CalendarChanges({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState<MonthChanges>({});
  const remember = useCallback((calendar: string, workDate: string, update: DayChange) => {
    setChanges((current) => {
      const before = current[calendar]?.[workDate];
      if (before && before.observedAt > update.observedAt) return current;
      if (before?.observedAt === update.observedAt && before.status === update.status) return current;
      return { ...current, [calendar]: { ...current[calendar], [workDate]: update } };
    });
  }, []);

  return <CalendarChangesContext.Provider value={{ changes, remember }}>{children}</CalendarChangesContext.Provider>;
}

export function useCalendarChanges() {
  const context = useContext(CalendarChangesContext);
  if (!context) throw new Error("Calendar state is unavailable.");
  return context;
}
