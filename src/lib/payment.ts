import type { DisplayStatus } from "./attendance";

export type PaymentState = { paid: boolean; updatedAt: number };
export type PaymentChange = PaymentState & { workDate: string };
export type MonthPayments = Partial<Record<string, PaymentState>>;

export function mergePaymentStates(previous: MonthPayments, changes: PaymentChange[]): MonthPayments {
  const next = { ...previous };
  for (const { workDate, paid, updatedAt } of changes) {
    if ((next[workDate]?.updatedAt ?? -1) <= updatedAt) next[workDate] = { paid, updatedAt };
  }
  return next;
}

export function isPayable(status: DisplayStatus | undefined) {
  return status === "present" || status === "half_day";
}

export function paymentLabel(paid: boolean) {
  return paid ? "Paid" : "Unpaid";
}
