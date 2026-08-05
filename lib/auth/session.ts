/**
 * Session payload shape returned by the server after a database session is
 * verified. Runtime cookies contain opaque random tokens stored in
 * `auth_sessions`.
 *
 * IMPORTANT, and stated plainly because it affects how the data may be used:
 * **this is not an anti-cheating mechanism.** A student number is not a
 * secret; one student can enter another's. It is enough to keep a班 of
 * cooperating students' work separated and attributed, which is what a small
 * classroom trial needs. Do not treat these records as proof of authorship
 * for grading without corroboration.
 *
 */

export type Role = "teacher" | "student";

export interface SessionPayload {
  /** students.id for a student; user_accounts.id for a teacher. */
  sub: string;
  role: Role;
  /** Display name, carried so headers/greetings don't need a database read. */
  name?: string;
  /** Issued-at / expires-at, epoch ms. */
  iat: number;
  exp: number;
}

export const SESSION_COOKIE = "magic_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The signing key, as visible to the Edge middleware.
 *
 * It is deliberately independent of any code a user types. `SESSION_SECRET`
 * is supplied out of band and is only used as the deployment readiness gate;
 * the runtime session credential is the random token stored in SQLite.
 *
 * Returns null when the deployment is not ready to verify database sessions,
 * which callers must treat as "cannot verify", never as "allow".
 */
export function sessionSecret(): string | null {
  return process.env.SESSION_SECRET?.trim() || null;
}
