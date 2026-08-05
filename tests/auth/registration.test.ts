import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-registration-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "registration.db");
  process.env.SESSION_SECRET = "registration-test-secret";
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("registration accounts", () => {
  it("creates student and teacher accounts without storing plaintext passwords", async () => {
    const { registerAccount } = await import("@/lib/auth/accounts");
    const { getDb } = await import("@/lib/db");

    const student = registerAccount({
      username: "alice",
      password: "alice-password",
      role: "student",
      displayName: "Alice",
    });
    const teacher = registerAccount({
      username: "teacher-two",
      password: "teacher-password",
      role: "teacher",
    });

    expect(student.role).toBe("student");
    expect(student.studentId).toBeTruthy();
    expect(teacher).toMatchObject({ role: "teacher", studentId: null });

    const row = getDb()
      .prepare("SELECT password_hash FROM user_accounts WHERE username = ?")
      .get("alice") as { password_hash: string };
    expect(row.password_hash).toContain("scrypt$");
    expect(row.password_hash).not.toContain("alice-password");
  });

  it("binds a passwordless legacy student account with a one-time invite", async () => {
    const { getDb } = await import("@/lib/db");
    const { upsertRoster } = await import("@/lib/students/store");
    const { createRegistrationInvite, registerAccount } =
      await import("@/lib/auth/accounts");

    upsertRoster([{ studentNo: "S001", displayName: "旧学生" }]);
    const db = getDb();
    const teacherAccount = registerAccount({
      username: "new-teacher",
      password: "teacher-password",
      role: "teacher",
    });
    const student = db
      .prepare("SELECT id FROM students WHERE student_no = ?")
      .get("S001") as { id: string };
    const invite = createRegistrationInvite(student.id, teacherAccount.id);
    const account = registerAccount({
      username: "S001",
      password: "student-password",
      role: "student",
      displayName: "新名字",
      inviteCode: invite.code,
    });

    expect(account.studentId).toBe(student.id);
    expect(
      db
        .prepare("SELECT password_hash FROM user_accounts WHERE student_id = ?")
        .get(student.id),
    ).toBeTruthy();
    expect(() =>
      registerAccount({
        username: "S001",
        password: "another-password",
        role: "student",
        displayName: "再次注册",
        inviteCode: invite.code,
      }),
    ).toThrow(/已存在|邀请码/);
  });

  it("creates, reads, and revokes database sessions", async () => {
    const {
      registerAccount,
      createAuthSession,
      getAuthSession,
      revokeAuthSession,
    } = await import("@/lib/auth/accounts");

    const account = registerAccount({
      username: "session-user",
      password: "session-password",
      role: "student",
      displayName: "会话用户",
    });
    const session = createAuthSession(account.id, false);
    expect(session.token).toHaveLength(64);
    expect(getAuthSession(session.token)).toMatchObject({
      role: "student",
      sub: account.studentId,
      name: "会话用户",
    });

    revokeAuthSession(session.token);
    expect(getAuthSession(session.token)).toBeNull();
  });
});
