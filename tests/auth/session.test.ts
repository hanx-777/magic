import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const ENV_KEYS = [
  "SESSION_SECRET",
  "TEACHER_USERNAME",
  "TEACHER_PASSWORD",
  "ACCESS_CODE",
  "TEACHER_CODE",
  "CLASS_CODE",
  "MAGIC_DB_PATH",
];
let saved: Record<string, string | undefined>;
let tmpDir: string;

beforeEach(async () => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  ENV_KEYS.forEach((key) => delete process.env[key]);
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-auth-db-session-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("database session authentication", () => {
  it("stores an opaque token and resolves the account role from SQLite", async () => {
    const { registerAccount, createAuthSession, getAuthSession } =
      await import("@/lib/auth/accounts");
    const account = registerAccount({
      username: "student-session",
      password: "student-password",
      role: "student",
      displayName: "会话学生",
    });
    const session = createAuthSession(account.id, false);

    expect(session.token).toMatch(/^[a-f0-9]{64}$/);
    expect(getAuthSession(session.token)).toMatchObject({
      accountId: account.id,
      role: "student",
      sub: account.studentId,
      name: "会话学生",
    });

    const db = (await import("@/lib/db")).getDb();
    const stored = db
      .prepare("SELECT token_hash FROM auth_sessions WHERE id = ?")
      .get(session.id) as { token_hash: string };
    expect(stored.token_hash).not.toBe(session.token);
  });

  it("rejects the old signed-cookie shape", async () => {
    const { getAuthSession } = await import("@/lib/auth/accounts");
    expect(getAuthSession("legacy.payload.signature")).toBeNull();
  });

  it("never creates a teacher account from deprecated environment variables", async () => {
    process.env.TEACHER_USERNAME = "old-teacher";
    process.env.TEACHER_PASSWORD = "old-password";
    process.env.TEACHER_CODE = "old-teacher-code";
    process.env.CLASS_CODE = "old-class-code";
    process.env.ACCESS_CODE = "old-access-code";

    const { getDb } = await import("@/lib/db");
    const count = getDb()
      .prepare("SELECT COUNT(*) AS count FROM user_accounts WHERE role = 'teacher'")
      .get() as { count: number };
    expect(count.count).toBe(0);
  });
});

describe("auth readiness", () => {
  it("requires SESSION_SECRET and ignores deprecated entry codes", async () => {
    process.env.TEACHER_CODE = "legacy-teacher";
    process.env.CLASS_CODE = "legacy-class";
    process.env.ACCESS_CODE = "legacy-access";
    const { getAuthReadiness } = await import("@/lib/auth/readiness");

    expect(getAuthReadiness()).toMatchObject({
      gated: true,
      ready: false,
      errorCode: "AUTH_NOT_READY",
    });

    process.env.SESSION_SECRET = "stable-secret";
    expect(getAuthReadiness()).toMatchObject({
      gated: true,
      ready: true,
      errorCode: null,
    });
  });
});
