import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isSameOrigin, privateJson } from "../../../../server/http";
import { revokeSession } from "../../../../server/session";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return privateJson({ error: "Request could not be verified." }, 403);

  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: "/", "Cache-Control": "private, no-store" },
  });
  await revokeSession(response);
  return response;
}
