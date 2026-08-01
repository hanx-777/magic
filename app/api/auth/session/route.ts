import { NextRequest } from 'next/server';
import { apiSuccess } from '@/lib/server/api-response';
import { getSessionFromRequest } from '@/lib/auth/server';
import { authDisabled } from '@/lib/auth/session';
import { SESSION_COOKIE } from '@/lib/auth/session';

/** Who am I — drives the header greeting and the sign-out affordance. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  return apiSuccess({
    authDisabled: authDisabled(),
    session: session ? { role: session.role, name: session.name ?? null } : null,
  });
}

/** Sign out. */
export async function DELETE() {
  const res = apiSuccess({ signedOut: true });
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
  return res;
}
