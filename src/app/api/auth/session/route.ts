import type { NextRequest } from "next/server";
import { isSameOrigin, privateJson } from "../../../../server/http";
import { readSession, renewSession } from "../../../../server/session";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);
  const session = await readSession();
  if (!session) return privateJson({ error: "Sign in required." }, 401);

  const response = privateJson({ success: true });
  await renewSession(response, session);
  return response;
}
