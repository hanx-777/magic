import { NextRequest, NextResponse } from "next/server";
import { getAuthReadiness } from "@/lib/auth/readiness";
import { SESSION_COOKIE } from "@/lib/auth/session";

/**
 * Readiness gate only. Identity and role decisions happen in server layouts
 * and route handlers because this Edge-compatible middleware cannot query the
 * SQLite session store without turning the database into an untrusted cache.
 */

/** Reachable without a session at all. */
const PUBLIC_PREFIXES = ["/enter", "/api/auth/", "/api/health"];

function isUnder(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(p));
}

/**
 * Let a request through with any caller-supplied identity headers removed.
 *
 * Nothing reads `x-magic-*` today — every handler re-verifies the cookie —
 * but on the paths that return early these headers reached handlers verbatim
 * from the client. That is a loaded gun for whoever eventually trusts them,
 * so they are stripped on every path that does not set them itself.
 */
function stripIdentityHeaders(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete("x-magic-sub");
  headers.delete("x-magic-role");
  const response = NextResponse.next({ request: { headers } });
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token && !/^[a-f0-9]{64}$/i.test(token)) {
    response.cookies.set({
      name: SESSION_COOKIE,
      value: "",
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 0,
    });
  }
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isUnder(pathname, PUBLIC_PREFIXES)) return stripIdentityHeaders(request);

  const readiness = getAuthReadiness();
  if (!readiness.ready) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        {
          success: false,
          errorCode: readiness.errorCode,
          error: readiness.message ?? "认证服务未就绪",
        },
        { status: 503 },
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/enter";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // The cookie is an opaque database session token. Edge middleware cannot
  // safely query SQLite, so it never makes identity or role decisions here;
  // every page/layout and API handler verifies the session server-side.
  return stripIdentityHeaders(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logos/).*)"],
};
