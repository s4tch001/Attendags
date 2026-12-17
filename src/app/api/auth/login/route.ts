import type { NextRequest } from "next/server";
import { isLoginPassword, normalizeUsername } from "../../../../lib/account";
import { passwordServiceFor } from "../../../../server/cloudflare";
import { isSameOrigin, privateJson, readJson } from "../../../../server/http";
import { createSession } from "../../../../server/session";

const loginError = { error: "Unable to sign in. Check your details and try again." };

async function failedLogin(started: number) {
  const remaining = 240 - (performance.now() - started);
  if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining));
  return privateJson(loginError, 401);
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson(loginError, 401);
  const body = await readJson(request);
  if (!body || typeof body !== "object") return privateJson(loginError, 401);

  const values = body as Record<string, unknown>;
  const username = normalizeUsername(values.username);
  if (!username || !isLoginPassword(values.password) || typeof values.remembered !== "boolean") {
    return privateJson(loginError, 401);
  }

  const started = performance.now();
  try {
    const service = passwordServiceFor(username, request.headers);
    const account = await service.authenticate(username, values.password);
    if (!account) return failedLogin(started);

    const response = privateJson({ next: account.role === "master" ? "/admin" : "/workspace",
      accountId: account.id, push: account.role !== "master" });
    const created = await createSession(response, account.id, account.credentialVersion, values.remembered, account.role);
    return created ? response : failedLogin(started);
  } catch {
    console.error("Sign-in service unavailable.");
    return failedLogin(started);
  }
}
