import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';
import {
  SESSION_TTL_MS,
  authDisabled,
  anyEntryCodeConfigured,
  createSession,
  sessionSecret,
  verifySession,
} from '@/lib/auth/session';

/**
 * The security boundary shipped with zero tests, and two critical defects
 * lived in it. Both are pinned here — each of these would have failed on the
 * code that was actually deployed.
 */

const ENV_KEYS = ['SESSION_SECRET', 'ACCESS_CODE', 'TEACHER_CODE', 'CLASS_CODE', 'MAGIC_DB_PATH'];
let saved: Record<string, string | undefined>;
let tmpDir: string;

beforeEach(async () => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  ENV_KEYS.forEach((k) => delete process.env[k]);
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-auth-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('session sign/verify', () => {
  it('round-trips a payload', async () => {
    const token = await createSession({ sub: 's1', role: 'student', name: '张三' }, 'k');
    const payload = await verifySession(token, 'k');
    expect(payload).toMatchObject({ sub: 's1', role: 'student', name: '张三' });
    expect(payload!.exp - payload!.iat).toBe(SESSION_TTL_MS);
  });

  it('rejects a token signed with a different key', async () => {
    const token = await createSession({ sub: 's1', role: 'teacher' }, 'key-a');
    expect(await verifySession(token, 'key-b')).toBeNull();
  });

  it('rejects a tampered payload', async () => {
    const token = await createSession({ sub: 's1', role: 'student' }, 'k');
    const [body, sig] = token.split('.');
    const decoded = JSON.parse(
      Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    );
    decoded.role = 'teacher';
    const forgedBody = Buffer.from(JSON.stringify(decoded))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(await verifySession(`${forgedBody}.${sig}`, 'k')).toBeNull();
  });

  it('rejects an expired token', async () => {
    const token = await createSession({ sub: 's1', role: 'student' }, 'k');
    const [body] = token.split('.');
    const decoded = JSON.parse(
      Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    );
    decoded.exp = Date.now() - 1;
    // Re-sign properly, so this tests expiry and not the signature.
    const expired = await (async () => {
      const b = Buffer.from(JSON.stringify(decoded))
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      const { createHmac } = await import('crypto');
      return `${b}.${createHmac('sha256', 'k').update(b).digest('hex')}`;
    })();
    expect(await verifySession(expired, 'k')).toBeNull();
  });

  it('rejects malformed cookies without throwing', async () => {
    for (const bad of [undefined, '', '.', 'nodot', 'a.b', '....', 'x'.repeat(10_000)]) {
      expect(await verifySession(bad, 'k')).toBeNull();
    }
  });
});

describe('secret resolution (C1 regression)', () => {
  it('never uses a code a student types as the signing key', async () => {
    // This is the shipped vulnerability: ACCESS_CODE was both the class code
    // handed to students AND the HMAC key, so any student could mint a
    // teacher session. The key must be independent of every entry code.
    process.env.ACCESS_CODE = 'class-code-everyone-knows';
    process.env.CLASS_CODE = 'class-code-everyone-knows';
    process.env.TEACHER_CODE = 'teacher-only';

    const { primeSessionSecret } = await import('@/lib/auth/secret');
    const secret = primeSessionSecret();

    expect(secret).not.toBe('class-code-everyone-knows');
    expect(secret).not.toBe('teacher-only');

    // A token forged with the class code must not verify.
    const forged = await createSession({ sub: 'x', role: 'teacher' }, 'class-code-everyone-knows');
    expect(await verifySession(forged, secret)).toBeNull();
  });

  it('prefers an explicit SESSION_SECRET and persists a generated one', async () => {
    process.env.TEACHER_CODE = 't';
    const { primeSessionSecret, resolveSessionSecret } = await import('@/lib/auth/secret');

    const generated = primeSessionSecret();
    expect(generated).toHaveLength(64);
    // Stable across calls — a per-boot key would sign everyone out on restart.
    delete process.env.SESSION_SECRET;
    expect(resolveSessionSecret()).toBe(generated);

    process.env.SESSION_SECRET = 'explicit';
    expect(resolveSessionSecret()).toBe('explicit');
  });

  it('can export or create a stable stored secret for migration', async () => {
    const { ensureStoredSessionSecretForMigration } = await import('@/lib/auth/secret');

    const first = ensureStoredSessionSecretForMigration();
    expect(first).toHaveLength(64);
    expect(ensureStoredSessionSecretForMigration()).toBe(first);

    process.env.SESSION_SECRET = 'explicit-env';
    expect(ensureStoredSessionSecretForMigration()).toBe(first);
  });
});

describe('gating vs signing (C2 regression)', () => {
  it('treats TEACHER_CODE + CLASS_CODE alone as a GATED deployment', () => {
    // The README's recommended configuration. Because authDisabled() keyed
    // off the signing secret, this exact setup returned "auth disabled" and
    // the middleware waved every request through — the operator set two
    // access codes and got no access control.
    process.env.TEACHER_CODE = 'abc';
    process.env.CLASS_CODE = 'xyz';
    expect(anyEntryCodeConfigured()).toBe(true);
    expect(authDisabled()).toBe(false);
  });

  it('is ungated only when no entry code at all is configured', () => {
    expect(anyEntryCodeConfigured()).toBe(false);
    expect(authDisabled()).toBe(true);
    process.env.ACCESS_CODE = 'legacy';
    expect(authDisabled()).toBe(false);
  });

  it('does not report a secret merely because an entry code exists', () => {
    process.env.CLASS_CODE = 'xyz';
    // sessionSecret() reads only the primed env var; the class code must
    // never leak into it.
    expect(sessionSecret()).toBeNull();
  });
});

describe('auth readiness', () => {
  it('is ready for ungated local development without a session secret', async () => {
    const { getAuthReadiness } = await import('@/lib/auth/readiness');

    expect(getAuthReadiness()).toMatchObject({
      gated: false,
      ready: true,
      errorCode: null,
    });
  });

  it('requires SESSION_SECRET when any entry code is configured', async () => {
    process.env.CLASS_CODE = 'class-demo';
    const { getAuthReadiness } = await import('@/lib/auth/readiness');

    expect(getAuthReadiness()).toMatchObject({
      gated: true,
      ready: false,
      errorCode: 'AUTH_NOT_READY',
    });
  });

  it('accepts an explicit SESSION_SECRET for gated deployments', async () => {
    process.env.TEACHER_CODE = 'teacher-demo';
    process.env.SESSION_SECRET = 'stable-secret';
    const { getAuthReadiness } = await import('@/lib/auth/readiness');

    expect(getAuthReadiness()).toMatchObject({
      gated: true,
      ready: true,
      errorCode: null,
    });
  });
});
