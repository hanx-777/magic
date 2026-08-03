import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE, authDisabled, sessionSecret, verifySession } from './session';
import type { Role, SessionPayload } from './session';

/**
 * Server-side session access for route handlers and server components.
 *
 * When no entry code is configured the deployment is ungated (documented
 * local-dev mode) and every caller is treated as a teacher, so the product is
 * usable without setup. AuthNotice keeps that state visible at all times —
 * an ungated deployment that looks identical to a gated one is how a public
 * instance ends up publishing anyone's content.
 */
export const OPEN_SESSION: SessionPayload = {
  sub: 'teacher',
  role: 'teacher',
  name: '未启用门禁',
  iat: 0,
  exp: Number.MAX_SAFE_INTEGER,
};

/**
 * Node-side key access follows the same rule as middleware: gated
 * deployments must provide SESSION_SECRET explicitly. The database-backed
 * historical secret is still readable by `pnpm auth:secret`, but route
 * handlers no longer mint or adopt a key at request time.
 */
function secretForNode(): string | null {
  return sessionSecret();
}

export async function getSession(): Promise<SessionPayload | null> {
  if (authDisabled()) return OPEN_SESSION;
  const secret = secretForNode();
  if (!secret) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return verifySession(token, secret);
}

export async function getSessionFromRequest(req: NextRequest): Promise<SessionPayload | null> {
  if (authDisabled()) return OPEN_SESSION;
  const secret = secretForNode();
  if (!secret) return null;
  return verifySession(req.cookies.get(SESSION_COOKIE)?.value, secret);
}

export async function requireRole(req: NextRequest, role: Role): Promise<SessionPayload | null> {
  const session = await getSessionFromRequest(req);
  if (!session) return null;
  // A teacher is not implicitly a student: the two roles write to different
  // tables and a teacher has no student row to attribute submissions to.
  return session.role === role ? session : null;
}
