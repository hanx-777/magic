import type { NextRequest } from "next/server";

/** Allows same-origin browser requests while keeping non-browser test clients usable. */
export function isSameOriginRequest(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.nextUrl.host;
  } catch {
    return false;
  }
}
