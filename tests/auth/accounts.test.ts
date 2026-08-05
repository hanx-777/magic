import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-accounts-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "accounts.db");
  process.env.SESSION_SECRET = "test-session-secret";
  delete process.env.TEACHER_CODE;
  delete process.env.CLASS_CODE;
  delete process.env.ACCESS_CODE;
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const key of [
    "MAGIC_DB_PATH",
    "SESSION_SECRET",
    "TEACHER_CODE",
    "CLASS_CODE",
    "ACCESS_CODE",
  ])
    delete process.env[key];
});

describe("account store", () => {
  it("creates passwordless student bindings for preserved student rows", async () => {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    const accounts = await import("@/lib/auth/accounts");

    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', 'S001', '学生一', 1)`,
    ).run();
    accounts.ensureStudentAccount(db, "student-1", "S001");

    const student = accounts.findAccountForLogin("s001");
    expect(student).toMatchObject({
      username: "S001",
      role: "student",
      studentId: "student-1",
      hasPassword: false,
    });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_accounts'",
        )
        .get(),
    ).toMatchObject({ name: "user_accounts" });
  });

  it("stores only a password hash and rejects disabled students", async () => {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    const accounts = await import("@/lib/auth/accounts");
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', 'S001', '学生一', 1)`,
    ).run();
    accounts.ensureStudentAccount(db, "student-1", "S001");

    accounts.setStudentPassword(db, "student-1", "student-password");
    const row = db
      .prepare("SELECT password_hash FROM user_accounts WHERE student_id = ?")
      .get("student-1") as { password_hash: string };
    expect(row.password_hash).not.toContain("student-password");
    expect(accounts.verifyPassword("student-password", row.password_hash)).toBe(
      true,
    );
    expect(accounts.verifyPassword("wrong-password", row.password_hash)).toBe(
      false,
    );

    db.prepare("UPDATE students SET disabled_at = ? WHERE id = ?").run(
      Date.now(),
      "student-1",
    );
    expect(accounts.findAccountForLogin("S001")).toBeNull();
  });
});
