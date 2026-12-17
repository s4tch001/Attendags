import type { NextRequest } from "next/server";
import { isLoginPassword, isNewPassword, minNewPasswordLength } from "../../../../lib/account";
import { passwordServiceFor } from "../../../../server/cloudflare";
import { isSameOrigin, privateJson, readJson } from "../../../../server/http";
import { changePasswordAndRotateSession, readSession } from "../../../../server/session";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in again to change your password." }, 401);

  const body = await readJson(request, 8192);
  if (!body || typeof body !== "object") return privateJson({ error: "Enter all three password fields." }, 400);
  const { currentPassword, newPassword, confirmPassword } = body as Record<string, unknown>;
  if (!isLoginPassword(currentPassword) || !isLoginPassword(newPassword) || !isLoginPassword(confirmPassword)) {
    return privateJson({ error: "Enter all three password fields." }, 400);
  }
  if (!isNewPassword(newPassword)) {
    return privateJson({ error: `Enter a new password with at least ${minNewPasswordLength} characters.` }, 400);
  }
  if (newPassword !== confirmPassword) return privateJson({ error: "The new password and confirmation must match." }, 400);
  if (currentPassword === newPassword) return privateJson({ error: "Choose a different new password." }, 400);

  try {
    const { username, id } = session.account;
    const service = passwordServiceFor(username, request.headers);
    const verified = await service.authenticate(username, currentPassword);
    if (!verified || verified.id !== id) return privateJson({ error: "Unable to verify your current password." }, 403);

    const passwordHash = await service.hash(newPassword);
    const response = privateJson({ success: true });
    const changed = await changePasswordAndRotateSession(response, session, verified.credentialVersion, passwordHash);
    return changed ? response : privateJson({ error: "Your session changed. Refresh the page and try again." }, 409);
  } catch {
    console.error("Password change service unavailable.");
    return privateJson({ error: "Unable to save your password. Try again." }, 500);
  }
}
