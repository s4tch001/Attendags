import type { NextRequest } from "next/server";
import { isSameOrigin, privateJson, readJson } from "../../../server/http";
import { publishInboxRead } from "../../../server/notification-delivery";
import { markNotificationSeen, markNotificationsSeen, notificationCheckpoint, readNotifications } from "../../../server/notifications";
import { readSession } from "../../../server/session";

export async function GET(request: NextRequest) {
  const session = await readSession();
  if (!session || session.account.role === "master") return privateJson({ error: "Sign in required." }, 401);

  const after = request.nextUrl.searchParams.get("after");
  const before = request.nextUrl.searchParams.get("before");
  const value = after ?? before;
  const cursor = value === null ? Number.MAX_SAFE_INTEGER : Number(value);
  if ((after !== null && before !== null) || (value !== null && !/^\d+$/.test(value)) || !Number.isSafeInteger(cursor)) {
    return privateJson({ error: "Invalid notification cursor." }, 400);
  }

  const page = await readNotifications(session.account, cursor, after === null ? "before" : "after");
  const { seenThrough, hasUnread } = await notificationCheckpoint(session.account);
  return privateJson({ ...page, seenThrough, hasUnread });
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session || session.account.role === "master") return privateJson({ error: "Sign in required." }, 401);

  const body = await readJson(request);
  const id = body && typeof body === "object" && "id" in body ? body.id : null;
  if (id !== null) {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      return privateJson({ error: "Invalid notification." }, 400);
    }
    const marked = await markNotificationSeen(session.account, session.digest, id);
    if (!marked) return privateJson({ error: "Notification not found." }, 404);
    const checkpoint = await notificationCheckpoint(session.account);
    publishInboxRead(session.account.id, session.account.role, { ...checkpoint, id: marked.id });
    return privateJson({ id: marked.id, hasUnread: checkpoint.hasUnread });
  }
  const through = body && typeof body === "object" && "through" in body ? body.through : null;
  if (typeof through !== "number" || !Number.isSafeInteger(through) || through <= 0) {
    return privateJson({ error: "Invalid notification cursor." }, 400);
  }
  const state = await markNotificationsSeen(session.account, session.digest, through);
  const checkpoint = await notificationCheckpoint(session.account);
  if (!state && through > checkpoint.seenThrough) return privateJson({ error: "Notifications changed. Try again." }, 409);
  if (state) publishInboxRead(session.account.id, session.account.role, checkpoint);
  return privateJson({ seenThrough: checkpoint.seenThrough, hasUnread: checkpoint.hasUnread });
}
