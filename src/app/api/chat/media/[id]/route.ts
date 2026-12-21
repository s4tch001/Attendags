import { isAccountId } from "../../../../../lib/account";
import { isChatRole } from "../../../../../lib/chat";
import { getChatPeer } from "../../../../../server/chat";
import { cancelChatUpload, readChatImageObject } from "../../../../../server/chat-storage";
import { bindings } from "../../../../../server/cloudflare";
import { isSameOrigin, privateJson } from "../../../../../server/http";
import { readSession } from "../../../../../server/session";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (!isChatRole(session.account.role)) return privateJson({ error: "Access denied." }, 403);
  const { id: uploadKey } = await params;
  if (!isAccountId(uploadKey)) return privateJson({ error: "Invalid upload identifier." }, 400);
  try {
    const { DB, CHAT_MEDIA } = bindings();
    await cancelChatUpload(DB, CHAT_MEDIA, { uploadKey, senderId: session.account.id, sessionDigest: session.digest });
    return privateJson({ success: true });
  } catch {
    return privateJson({ error: "Unable to cancel upload. Try again later." }, 503);
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (!isChatRole(session.account.role)) return privateJson({ error: "Access denied." }, 403);

  const { id } = await params;
  if (!isAccountId(id)) return privateJson({ error: "Image unavailable." }, 404);
  const peer = await getChatPeer(session.account);
  if (!peer) return privateJson({ error: "Image unavailable." }, 404);

  const { DB, CHAT_MEDIA } = bindings();
  try {
    const result = await readChatImageObject(DB, CHAT_MEDIA, {
      id, accountId: session.account.id, peerId: peer.id, sessionDigest: session.digest,
    });
    if (result.outcome === "limit") return privateJson({ error: "Daily image download limit reached. Try again tomorrow." }, 429);
    if (result.outcome !== "ready") return privateJson({ error: "Image unavailable." }, 404);
    const image = result.object;
    return new Response(image.body, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "image/webp",
        "Content-Length": String(image.size),
        "Content-Disposition": "inline",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return privateJson({ error: "Image could not be loaded. Try again later." }, 503);
  }
}
import type { NextRequest } from "next/server";
