import { NextRequest } from "next/server";
import { apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { SESSION_COOKIE } from "@/lib/auth/session";
import {
  getAuthSession,
  revokeAllAuthSessions,
  revokeAuthSession,
} from "@/lib/auth/accounts";
import { isSameOriginRequest } from "@/lib/auth/request";

/** Who am I — drives the header greeting and the sign-out affordance. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const res = apiSuccess({
    session: session
      ? { role: session.role, name: session.name ?? null }
      : null,
  });
  if (req.cookies.get(SESSION_COOKIE)?.value && !session) {
    res.headers.append(
      "Set-Cookie",
      `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    );
  }
  return res;
}

/** Sign out. */
export async function DELETE(req: NextRequest) {
  if (!isSameOriginRequest(req)) {
    return Response.json(
      { success: false, errorCode: "INVALID_REQUEST", error: "请求来源不合法" },
      { status: 403 },
    );
  }
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const current = token ? getAuthSession(token) : null;
  if (current) {
    if (req.nextUrl.searchParams.get("all") === "1")
      revokeAllAuthSessions(current.accountId);
    else revokeAuthSession(token!);
  }
  const res = apiSuccess({ signedOut: true });
  res.headers.append(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
  return res;
}
