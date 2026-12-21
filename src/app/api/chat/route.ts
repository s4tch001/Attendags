import type { NextRequest } from "next/server";
import { isAccountId } from "../../../lib/account";
import { CHAT_MAX_SEARCH_LENGTH, CHAT_MAX_TEXT_LENGTH, isChatRole } from "../../../lib/chat";
import { chatCheckpoint, chatSendRateLimited, getChatPeer, markChatRead, readChat, readChatSummary, sendChatMessage } from "../../../server/chat";
import { isSameOrigin, privateJson, readJson } from "../../../server/http";
import { publishChatChange } from "../../../server/notification-delivery";
import { readSession } from "../../../server/session";

export async function GET(request: NextRequest) {
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (!isChatRole(session.account.role)) return privateJson({ error: "Chat is unavailable for this account." }, 403);

  const params = request.nextUrl.searchParams;
  if (params.get("summary") === "1") return privateJson(await readChatSummary(session.account));
  const value = params.get("before");
  const before = value === null ? Number.MAX_SAFE_INTEGER : Number(value);
  if (value !== null && (!/^\d+$/.test(value) || !Number.isSafeInteger(before) || before <= 0)) {
    return privateJson({ error: "Invalid message cursor." }, 400);
  }
  const searchValue = params.get("search");
  const search = searchValue?.trim();
  if (searchValue !== null && (!search || searchValue.includes("\0") || search.length > CHAT_MAX_SEARCH_LENGTH)) {
    return privateJson({ error: "Invalid search term." }, 400);
  }
  const mediaOnly = params.get("media") === "1";
  const afterValue = params.get("after");
  const after = afterValue === null ? undefined : Number(afterValue);
  if (afterValue !== null && (!mediaOnly || searchValue !== null || value !== null || !/^\d+$/.test(afterValue) ||
    !Number.isSafeInteger(after) || after! <= 0)) {
    return privateJson({ error: "Invalid message cursor." }, 400);
  }
  return privateJson(await readChat(session.account, before, mediaOnly, search, after));
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (!isChatRole(session.account.role)) return privateJson({ error: "Chat is unavailable for this account." }, 403);

  const body = await readJson(request, CHAT_MAX_TEXT_LENGTH * 6 + 1024);
  if (!body || typeof body !== "object" || !("action" in body)) return privateJson({ error: "Invalid chat request." }, 400);

  if (body.action === "send") {
    const recipientId = "recipientId" in body ? body.recipientId : null;
    const rawText = "text" in body ? body.text : "";
    const attachmentId = "attachmentId" in body ? body.attachmentId : null;
    const clientMessageId = "clientMessageId" in body ? body.clientMessageId : null;
    if (!isAccountId(recipientId) || typeof rawText !== "string" || rawText.length > CHAT_MAX_TEXT_LENGTH ||
      rawText.includes("\0") || (attachmentId !== null && !isAccountId(attachmentId)) ||
      (clientMessageId !== null && !isAccountId(clientMessageId))) {
      return privateJson({ error: "Invalid message." }, 400);
    }
    const text = rawText.trimEnd() || null;
    if (!text && !attachmentId) return privateJson({ error: "Enter a message or attach an image." }, 400);
    const message = await sendChatMessage(session.account, session.digest, recipientId, text, attachmentId, clientMessageId);
    if (!message) {
      if (await chatSendRateLimited(session.account.id)) return privateJson({ error: "Message sending limit reached. Try again later." }, 429);
      return privateJson({ error: "The recipient or attachment is unavailable. Refresh and try again." }, 409);
    }
    publishChatChange([session.account.id, recipientId]);
    return privateJson({ message }, 201);
  }

  if (body.action === "read") {
    const through = "through" in body ? body.through : null;
    if (typeof through !== "number" || !Number.isSafeInteger(through) || through <= 0) {
      return privateJson({ error: "Invalid message cursor." }, 400);
    }
    const peer = await getChatPeer(session.account);
    if (!peer) return privateJson({ error: "The recipient is unavailable." }, 409);
    const state = await markChatRead(session.account, session.digest, peer.id, through);
    const { seenThrough, unreadCount } = await chatCheckpoint(session.account.id, peer.id);
    if (!state && through > seenThrough) return privateJson({ error: "The message is unavailable. Refresh and try again." }, 409);
    if (state) publishChatChange([session.account.id, peer.id]);
    return privateJson({ seenThrough, unreadCount });
  }

  return privateJson({ error: "Invalid chat request." }, 400);
}
