/**
 * Signed session cookie carrying an identity, replacing the old
 * `openmaic_access` cookie which was an HMAC over a *timestamp* keyed by one
 * deployment-wide code — it proved "someone typed the shared code", never
 * "who", so no learning data could be attributed to anyone.
 *
 * IMPORTANT, and stated plainly because it affects how the data may be used:
 * **this is not an anti-cheating mechanism.** A student number is not a
 * secret; one student can enter another's. It is enough to keep a班 of
 * cooperating students' work separated and attributed, which is what a small
 * classroom trial needs. Do not treat these records as proof of authorship
 * for grading without corroboration.
 *
 * Format: `base64url(payload).hexHmac`. Web Crypto only, so the identical
 * code verifies in the Edge middleware and in Node route handlers.
 */

export type Role = 'teacher' | 'student';

export interface SessionPayload {
  /** students.id for a student; the literal 'teacher' for a teacher. */
  sub: string;
  role: Role;
  /** Display name, carried so headers/greetings don't need a database read. */
  name?: string;
  /** Issued-at / expires-at, epoch ms. */
  iat: number;
  exp: number;
}

export const SESSION_COOKIE = 'magic_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days — a school term's worth of convenience.

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array {
  const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret) as unknown as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

async function sign(data: string, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  return toHex(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data) as unknown as ArrayBuffer),
  );
}

/**
 * The signing key, as visible to the Edge middleware.
 *
 * It is deliberately NOT derived from any code a user types. It used to fall
 * back to `ACCESS_CODE`, which is also the class code students are given —
 * so a student could sign themselves a teacher cookie. The key is now either
 * `SESSION_SECRET` (supplied out of band) or a random value generated and
 * stored server-side on first start; `lib/auth/secret.ts` owns that, and
 * publishes it into `process.env.SESSION_SECRET` at startup so this function
 * works identically in Edge and Node.
 *
 * Returns null only if the process has not been primed yet, which callers
 * must treat as "cannot verify", never as "allow".
 */
export function sessionSecret(): string | null {
  return process.env.SESSION_SECRET?.trim() || null;
}

/**
 * True when the operator configured no entry code at all — the documented
 * local-development mode, where nothing is gated.
 *
 * This is intentionally decoupled from the signing key. Tying the two
 * together is what produced the second critical bug: setting only
 * `TEACHER_CODE` + `CLASS_CODE` (the configuration the README recommends)
 * left `sessionSecret()` null, which the gate read as "auth disabled" and
 * opened the entire deployment to the internet. Whether access is gated is
 * decided by the codes; how sessions are signed is a separate concern.
 */
export function authDisabled(): boolean {
  return !anyEntryCodeConfigured();
}

/** Any of the three ways an operator can declare the deployment gated. */
export function anyEntryCodeConfigured(): boolean {
  return Boolean(
    process.env.TEACHER_CODE?.trim() ||
      process.env.CLASS_CODE?.trim() ||
      process.env.ACCESS_CODE?.trim(),
  );
}

export async function createSession(
  payload: Omit<SessionPayload, 'iat' | 'exp'>,
  secret: string,
): Promise<string> {
  const now = Date.now();
  const full: SessionPayload = { ...payload, iat: now, exp: now + SESSION_TTL_MS };
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(full)));
  return `${body}.${await sign(body, secret)}`;
}

/** Returns the payload only if the signature verifies AND it has not expired. */
export async function verifySession(
  token: string | undefined,
  secret: string,
): Promise<SessionPayload | null> {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;

  const body = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = await sign(body, secret);

  // Length check first, then an accumulate-XOR compare so the loop always
  // runs to completion over equal-length inputs.
  if (signature.length !== expected.length) return null;
  let mismatch = 0;
  for (let i = 0; i < signature.length; i++) {
    mismatch |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (mismatch !== 0) return null;

  try {
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body))) as SessionPayload;
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) return null;
    if (payload.role !== 'teacher' && payload.role !== 'student') return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    return payload;
  } catch {
    return null;
  }
}
