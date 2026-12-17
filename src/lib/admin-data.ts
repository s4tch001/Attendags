import type { DisplayStatus } from "./attendance";

export const dataPageSize = 20;
export const deleteAllConfirmation = "DELETE ALL";

export type AdminDataKind = "attendance" | "notifications" | "activity";
export type AdminDataRow = {
  key: string;
  workDate: string;
  person: string;
  detail: string;
  status?: DisplayStatus;
};
export type AdminDataPage = { rows: AdminDataRow[]; next: string | null };
