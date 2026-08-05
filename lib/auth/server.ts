import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, sessionSecret } from "./session";
import type { Role, SessionPayload } from "./session";
import { getAuthSession } from "./accounts";

/**
 * Server-side session access for route handlers and server components.
 *
 * A valid database session is necessary: the account and linked student row
 * must still exist and be active. This makes disabling an account and
 * revoking a device take effect immediately.
 */
function secretForNode(): string | null {
  return sessionSecret();
}

export async function getSession(): Promise<SessionPayload | null> {
  if (!secretForNode()) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? getAuthSession(token) : null;
  return session
    ? {
        sub: session.sub,
        role: session.role,
        name: session.name,
        iat: session.createdAt,
        exp: session.expiresAt,
      }
    : null;
}

export async function getSessionFromRequest(
  req: NextRequest,
): Promise<SessionPayload | null> {
  if (!secretForNode()) return null;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? getAuthSession(token) : null;
  return session
    ? {
        sub: session.sub,
        role: session.role,
        name: session.name,
        iat: session.createdAt,
        exp: session.expiresAt,
      }
    : null;
}

export async function requireRole(
  req: NextRequest,
  role: Role,
): Promise<SessionPayload | null> {
  const session = await getSessionFromRequest(req);
  if (!session) return null;
  // A teacher is not implicitly a student: the two roles write to different
  // tables and a teacher has no student row to attribute submissions to.
  return session.role === role ? session : null;
}
