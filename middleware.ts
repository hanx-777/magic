import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, authDisabled, sessionSecret, verifySession } from '@/lib/auth/session';
import { getAuthReadiness } from '@/lib/auth/readiness';

/**
 * Role-aware gate.
 *
 * This replaced a single shared access code whose cookie carried no subject:
 * `/teach` and `/learn` were opened by the same string, so there was no way to
 * tell a teacher from a student — or one student from another — and therefore
 * nowhere to attribute a submission. Sessions now carry `{sub, role}` (see
 * lib/auth/session.ts).
 *
 * Behaviour on failure is deliberately asymmetric:
 *  - API requests get a JSON 401/403, because that is the boundary that
 *    actually protects money (LLM generation) and data (publishing).
 *  - Page requests are redirected to /enter, which is a better experience
 *    than the previous "render the page and let a modal cover it".
 */

/** Reachable without a session at all. */
const PUBLIC_PREFIXES = ['/enter', '/api/auth/', '/api/health'];

/**
 * Teacher-only. Everything else authenticated is available to both roles.
 *
 * The operator/provider endpoints are here because they are teacher tooling,
 * not learning surface: /api/usage exposes deployment-wide LLM spend,
 * /api/verify-model and /api/provider/* make the server issue outbound
 * requests to a caller-supplied URL. Leaving them open to student sessions
 * handed the largest, least-trusted population the ability to enumerate
 * provider config and drive server-side fetches.
 */
const TEACHER_PREFIXES = [
  '/teach',
  '/api/kp/',
  '/api/roster',
  '/api/class',
  '/api/usage',
  '/api/server-providers',
  '/api/verify-model',
  '/api/provider/',
];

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
  headers.delete('x-magic-sub');
  headers.delete('x-magic-role');
  return NextResponse.next({ request: { headers } });
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Whether the deployment is gated is decided by the entry codes ALONE.
  // This used to key off the signing secret, so the README's recommended
  // config (TEACHER_CODE + CLASS_CODE, no SESSION_SECRET) produced a
  // completely open deployment — the operator set two access codes and got
  // no access control.
  if (authDisabled()) return stripIdentityHeaders(request);

  if (isUnder(pathname, PUBLIC_PREFIXES)) return stripIdentityHeaders(request);

  const readiness = getAuthReadiness();
  if (!readiness.ready) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        {
          success: false,
          errorCode: readiness.errorCode,
          error: readiness.message ?? '认证服务未就绪',
        },
        { status: 503 },
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = '/enter';
    url.search = '';
    return NextResponse.redirect(url);
  }

  // Gated but missing a secret: fail closed rather than open. This should
  // only be reachable if the readiness check and environment diverge during
  // startup.
  const secret = sessionSecret();
  if (!secret) {
    return NextResponse.json(
      { success: false, errorCode: 'AUTH_NOT_READY', error: '认证服务未就绪' },
      { status: 503 },
    );
  }

  const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value, secret);

  if (!session) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { success: false, errorCode: 'INVALID_REQUEST', error: '请先登录' },
        { status: 401 },
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = '/enter';
    url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }

  if (isUnder(pathname, TEACHER_PREFIXES) && session.role !== 'teacher') {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { success: false, errorCode: 'INVALID_REQUEST', error: '需要教师权限' },
        { status: 403 },
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = '/learn';
    url.search = '';
    return NextResponse.redirect(url);
  }

  // Hand the identity to route handlers and server components so they never
  // re-verify (and can never disagree with the gate about who this is).
  const headers = new Headers(request.headers);
  headers.set('x-magic-sub', session.sub);
  headers.set('x-magic-role', session.role);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logos/).*)'],
};
