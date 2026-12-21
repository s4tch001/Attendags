import type { AccountRole } from "./account";

export const CHAT_MAX_TEXT_LENGTH = 4000;
export const CHAT_MAX_SEARCH_LENGTH = 200;

export function isChatRole(role: AccountRole) {
  return role === "boss" || role === "employee";
}

export type ChatAttachment = {
  id: string;
  kind: "image";
  name: "Photo";
  contentType: "image/webp";
  size: number;
};

export type ChatMessage = {
  id: number;
  clientMessageId: string | null;
  senderId: string;
  senderName: string;
  recipientId: string;
  text: string | null;
  attachment: ChatAttachment | null;
  createdAt: number;
  expiresAt: number;
};

export type ChatPeer = { id: string; name: string; online: boolean; lastOnlineAt: number | null };

export type ChatSummary = {
  peer: ChatPeer | null;
  chatGeneration: number;
  mediaGeneration: number;
  seenThrough: number;
  peerSeenThrough: number;
  latestId: number;
  unreadCount: number;
};

export type ChatPage = ChatSummary & { items: ChatMessage[]; hasMore: boolean };
