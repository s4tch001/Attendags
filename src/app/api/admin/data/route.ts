import type { NextRequest } from "next/server";
import { clearChatMediaConfirmation, clearChatsConfirmation, dataPageSize, deleteAllConfirmation } from "../../../../lib/admin-data";
import { clearAdminChats, deleteAdminRows, deleteAllAdminData, readAdminChatStatus, readAdminData } from "../../../../server/admin-data";
import { isSameOrigin, privateJson, readJson } from "../../../../server/http";
import { readSession } from "../../../../server/session";

export async function GET(request: NextRequest) {
  if ((await readSession())?.account.role !== "master") return privateJson({ error: "Access denied." }, 403);
  const kind = request.nextUrl.searchParams.get("kind");
  if (kind === "chat-status") return privateJson(await readAdminChatStatus());
  if (kind !== "attendance" && kind !== "notifications" && kind !== "activity") return privateJson({ error: "Invalid data type." }, 400);
  const page = await readAdminData(kind, request.nextUrl.searchParams.get("cursor"));
  return page ? privateJson(page) : privateJson({ error: "Invalid page cursor." }, 400);
}

export async function DELETE(request: NextRequest) {
  if (!isSameOrigin(request) || (await readSession())?.account.role !== "master") {
    return privateJson({ error: "Access denied." }, 403);
  }
  const body = await readJson(request);
  if (!body || typeof body !== "object") return privateJson({ error: "Invalid delete request." }, 400);
  const { kind, keys, confirmation } = body as Record<string, unknown>;
  try {
    if (kind === "all" && confirmation === deleteAllConfirmation) {
      await deleteAllAdminData();
      return privateJson({ ok: true });
    }
    if ((kind === "chats" && confirmation === clearChatsConfirmation) ||
      (kind === "chat-media" && confirmation === clearChatMediaConfirmation)) {
      const { pending } = await clearAdminChats(kind === "chats" ? "all" : "media");
      return privateJson({ ok: true, pending });
    }
    if ((kind === "attendance" || kind === "notifications" || kind === "activity") && Array.isArray(keys)
      && keys.length > 0 && keys.length <= dataPageSize
      && keys.every(key => typeof key === "string" && key.length <= 80)) {
      const deleted = await deleteAdminRows(kind, keys);
      if (deleted !== null) return privateJson({ ok: true, deleted });
    }
    return privateJson({ error: "Invalid delete request." }, 400);
  } catch {
    console.error("Master data deletion failed.");
    return privateJson({ error: "Unable to delete records. Try again." }, 500);
  }
}
