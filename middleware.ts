import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, sessionSecret, verifySession } from '@/lib/auth/session';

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

/** Teacher-only. Everything else authenticated is available to both roles. */
const TEACHER_PREFIXES = ['/teach', '/api/kp/', '/api/roster', '/api/class'];

function isUnder(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(p));
}

export async function middleware(request: NextRequest) {
  const secret = sessionSecret();
  const { pathname } = request.nextUrl;

  // No secret configured: the deployment is ungated by design for local
  // development. The standing banner in the UI is what keeps this from being
  // silently shipped to a public URL.
  if (!secret) return NextResponse.next();

  if (isUnder(pathname, PUBLIC_PREFIXES)) return NextResponse.next();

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
