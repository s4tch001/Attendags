import type { NextRequest } from "next/server";
import { isAccountId } from "../../../../lib/account";
import { isChatRole } from "../../../../lib/chat";
import { getChatPeer } from "../../../../server/chat";
import { readChatImage, storeChatImage } from "../../../../server/chat-storage";
import { bindings } from "../../../../server/cloudflare";
import { isSameOrigin, privateJson } from "../../../../server/http";
import { readSession } from "../../../../server/session";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (!isChatRole(session.account.role)) return privateJson({ error: "Access denied." }, 403);

  const recipientId = request.nextUrl.searchParams.get("recipientId");
  if (!isAccountId(recipientId)) return privateJson({ error: "Invalid recipient." }, 400);
  const uploadKey = request.nextUrl.searchParams.get("uploadId");
  if (uploadKey !== null && !isAccountId(uploadKey)) return privateJson({ error: "Invalid upload identifier." }, 400);
  if (!await getChatPeer(session.account, recipientId)) return privateJson({ error: "Chat recipient unavailable." }, 403);

  const image = await readChatImage(request);
  if (image.outcome === "size") return privateJson({ error: "Images must be at most 2 MB." }, 413);
  if (image.outcome === "type") return privateJson({ error: "Upload a lossless WebP image." }, 415);
  if (image.outcome !== "valid") return privateJson({ error: "Invalid lossless WebP image." }, 422);

  const { DB, CHAT_MEDIA } = bindings();
  try {
    const result = await storeChatImage(DB, CHAT_MEDIA, {
      senderId: session.account.id, recipientId, sessionDigest: session.digest, bytes: image.bytes, uploadKey,
    });
    if (result.outcome === "stored") return privateJson({ attachmentId: result.attachmentId }, 201);
    if (result.outcome === "limit") return privateJson({ error: "Daily image upload limit reached. Try again tomorrow." }, 429);
    if (result.outcome === "pending") return privateJson({ error: "This upload did not finish.", code: "UPLOAD_PENDING" }, 409);
    if (result.outcome === "unavailable") {
      return privateJson({ error: "Image storage is unavailable or full. Try again later." }, 409);
    }
  } catch {
    // Storage and database failures must never bypass the quota reservation.
  }
  return privateJson({ error: "Image could not be uploaded. Try again later." }, 503);
}
