import type { DisplayStatus } from "./attendance";

export const dataPageSize = 20;
export const deleteAllConfirmation = "DELETE ALL";
export const clearChatsConfirmation = "CLEAR CHATS";
export const clearChatMediaConfirmation = "CLEAR IMAGES";

export type AdminDataKind = "attendance" | "notifications" | "activity";
export type AdminDataRow = {
  key: string;
  workDate: string;
  person: string;
  detail: string;
  status?: DisplayStatus;
};
export type AdminDataPage = { rows: AdminDataRow[]; next: string | null };
export type AdminChatStatus = {
  id: string;
  person: string;
  role: "boss" | "employee";
  online: boolean;
  lastOnlineAt: number | null;
  seenAt: number | null;
  seenThrough: number;
  unreadCount: number;
};
