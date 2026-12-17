import type { NextRequest } from "next/server";
import { latestActivityId, readActivity, readActivityChanges } from "../../../server/activity";
import { privateJson } from "../../../server/http";
import { readSession } from "../../../server/session";

export async function GET(request: NextRequest) {
  if (!(await readSession())) return privateJson({ error: "Sign in to view activity." }, 401);
  const query = request.nextUrl.searchParams;
  const search = (query.get("q") ?? "").trim().replace(/\s+/gu, " ");
  if (search.length > 200 || search.includes("\0")) return privateJson({ error: "Invalid search." }, 400);
  const after = query.get("after");
  const before = query.get("before");
  if (after !== null) {
    if (before !== null || !/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) {
      return privateJson({ error: "Invalid activity cursor." }, 400);
    }
    return privateJson(await readActivityChanges(search, Number(after)));
  }
  const latestId = before === null ? await latestActivityId() : undefined;
  const page = await readActivity(search, before);
  return page ? privateJson({ ...page, latestId }) : privateJson({ error: "Invalid activity page." }, 400);
}
