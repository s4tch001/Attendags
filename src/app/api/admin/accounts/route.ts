import type { NextRequest } from "next/server";
import { isAccountId, isManagedRole, isNewPassword, normalizeUsername } from "../../../../lib/account";
import { archiveManagedAccount, createManagedAccount, editManagedAccount, listSupervisors } from "../../../../server/accounts";
import { isSameOrigin, privateJson, readJson } from "../../../../server/http";
import { disconnectNotificationSockets, publishChatReset } from "../../../../server/notification-delivery";
import { readSession } from "../../../../server/session";

export async function GET(request: NextRequest) {
  if ((await readSession())?.account.role !== "master") return privateJson({ error: "Access denied." }, 403);
  const after = request.nextUrl.searchParams.get("after");
  if (after !== null) {
    const [created, id, ...rest] = after.split(":");
    if (rest.length || !/^\d{1,16}$/.test(created) || !Number.isSafeInteger(Number(created)) || !isAccountId(id)) {
      return privateJson({ error: "Invalid account cursor." }, 400);
    }
  }
  return privateJson(await listSupervisors(after));
}

function validProfile(values: Record<string, unknown>) {
  const name = typeof values.name === "string" ? values.name.trim() : "";
  const username = normalizeUsername(values.username);
  if (!name || name.length > 80 || /[\p{Cc}\p{Cs}]/u.test(name) || !username) return null;
  return { name, username };
}

async function mutateAccount(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);
  if (session.account.role !== "master") return privateJson({ error: "Access denied." }, 403);

  const body = await readJson(request);
  if (!body || typeof body !== "object") return privateJson({ error: "Invalid account details." }, 400);
  const values = body as Record<string, unknown>;

  try {
    if (request.method === "POST") {
      const profile = validProfile(values);
      if (!profile || !isManagedRole(values.role) || !isNewPassword(values.password)) {
        return privateJson({ error: "Enter a name, a valid username, and a password of at least 12 characters." }, 400);
      }
      const account = await createManagedAccount(profile, values.role, values.password);
      if (account && account.role !== "supervisor") publishChatReset("all");
      return account ? privateJson({ account }, 201)
        : privateJson({ error: values.role === "supervisor" ? "That username is in use."
          : "That username is in use or this role already has an active account." }, 409);
    }

    const { id, revision } = values;
    if (!isAccountId(id) || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
      return privateJson({ error: "Invalid account details." }, 400);
    }

    if (request.method === "DELETE") {
      if (await archiveManagedAccount(id, revision, values.role === "supervisor")) {
        disconnectNotificationSockets(id);
        if (values.role !== "supervisor") publishChatReset("all");
        return privateJson({ success: true });
      }
      return privateJson({ error: "This account changed. Refresh the page and try again." }, 409);
    }

    const profile = validProfile(values);
    if (!profile || (values.password !== "" && !isNewPassword(values.password))) {
      return privateJson({ error: "Enter a name and a valid username. A new password must have at least 12 characters." }, 400);
    }
    const account = await editManagedAccount(id, revision, profile, values.password, values.role === "supervisor");
    if (account) {
      disconnectNotificationSockets(id);
      if (account.role !== "supervisor") publishChatReset("all");
    }
    return account ? privateJson({ account })
      : privateJson({ error: "The username is in use or this account changed. Refresh the page and try again." }, 409);
  } catch {
    console.error("Account management service unavailable.");
    return privateJson({ error: "Unable to save account changes. Try again." }, 500);
  }
}

export const POST = mutateAccount;
export const PATCH = mutateAccount;
export const DELETE = mutateAccount;
