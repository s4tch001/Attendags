import { NextRequest, NextResponse } from "next/server";

export function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function isSameOrigin(request: NextRequest) {
  const origin = request.headers.get("x-attendags-origin");
  return origin !== null && request.headers.get("Origin") === origin;
}

export async function readJson(request: NextRequest, maxBytes = 4096): Promise<unknown> {
  if (request.headers.get("Content-Type")?.split(";")[0].toLowerCase().trim() !== "application/json") return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
