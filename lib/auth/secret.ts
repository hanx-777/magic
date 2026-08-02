import { randomBytes } from 'crypto';
import { getDb } from '@/lib/db';

/**
 * Resolves the key that session cookies are signed with.
 *
 * This exists because of a real, shipped vulnerability: the key used to be
 * `SESSION_SECRET || ACCESS_CODE`, while `ACCESS_CODE` was simultaneously the
 * class code handed to every student. Anyone who could log in as a student
 * therefore held the signing key and could mint themselves a
 * `role: 'teacher'` cookie — reaching publishing, the roster, LLM spend and
 * every student's records.
 *
 * The rule now is absolute: **the signing key is never anything a user
 * types.** It is either supplied out of band (SESSION_SECRET) or generated
 * on first start and kept server-side in the database, where a student has
 * no path to read it.
 *
 * Persisting rather than generating per boot matters: an in-memory key would
 * silently sign everyone out on every restart and, worse, would differ
 * between processes if this is ever run with more than one.
 */

const SECRET_NAME = 'session_secret';

/** Node-side resolution. Reads (or creates) the stored secret; needs the DB. */
export function resolveSessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;

  const db = getDb();
  const row = db.prepare('SELECT value FROM app_secrets WHERE name = ?').get(SECRET_NAME) as
    | { value: string }
    | undefined;
  if (row) return row.value;

  const generated = randomBytes(32).toString('hex');
  // INSERT OR IGNORE + re-read: if a concurrent caller won the race, use
  // theirs rather than overwriting it and invalidating cookies they issued.
  db.prepare('INSERT OR IGNORE INTO app_secrets (name, value, created_at) VALUES (?, ?, ?)').run(
    SECRET_NAME,
    generated,
    Date.now(),
  );
  const stored = db.prepare('SELECT value FROM app_secrets WHERE name = ?').get(SECRET_NAME) as {
    value: string;
  };
  return stored.value;
}

/**
 * Publishes the secret into the process environment so the Edge middleware —
 * which cannot open SQLite — can verify sessions with the same key. Both run
 * in this single Node process, which is exactly why the deployment model is
 * one long-lived container (see Dockerfile).
 *
 * Called from instrumentation.ts at startup so the key is in place before
 * the first request, and defensively from the Node-side session helpers.
 */
export function primeSessionSecret(): string {
  const secret = resolveSessionSecret();
  process.env.SESSION_SECRET = secret;
  return secret;
}
