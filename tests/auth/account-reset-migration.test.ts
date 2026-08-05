import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { MIGRATIONS, runMigrations } from "@/lib/db/migrations";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-account-reset-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("migration 19 account reset", () => {
  it("clears credentials while preserving student history for rebinding", async () => {
    const db = new Database(path.join(tmpDir, "v18.db"));
    db.pragma("foreign_keys = ON");
    for (const migration of MIGRATIONS.filter((item) => item.version <= 18)) {
      db.exec(migration.up);
      db.pragma(`user_version = ${migration.version}`);
    }

    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', 'S001', '学生一', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO course_modules
        (id, title, description, aliases, sort_order, status)
       VALUES ('module-1', '模块', '说明', '[]', 1, 'published')`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_concepts
        (id, title, description, module_id, difficulty, learning_objectives,
         aliases, status, version, created_at, updated_at)
       VALUES ('concept-1', '概念', '说明', 'module-1', 1, '[]', '[]',
               'published', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO kp_progress
        (student_id, kp_id, lecture_finished, code_solved, submission_count,
         first_seen_at, last_active_at)
       VALUES ('student-1', 'kp-1', 1, 1, 1, 1, 2)`,
    ).run();
    db.prepare(
      `INSERT INTO code_submissions
        (id, student_id, kp_id, code, verdict, passed_cases, total_cases,
         total_ms, report, created_at)
       VALUES ('submission-1', 'student-1', 'kp-1', 'print(1)', 'AC', 1, 1,
               1, '{}', 2)`,
    ).run();
    db.prepare(
      `INSERT INTO learning_evidence_events
        (id, student_id, concept_id, source_type, source_id, event_type,
         correctness, score, difficulty, independence_level, occurred_at,
         metadata, idempotency_key, created_at)
       VALUES ('event-1', 'student-1', 'concept-1', 'code_submission',
               'submission-1', 'code_test_passed', 1, 1, 1, 'independent',
               2, '{}', 'event-1', 2)`,
    ).run();
    db.prepare(
      `INSERT INTO concept_mastery_states
        (student_id, concept_id, mastery, confidence, evidence_count, status,
         last_evidence_at, updated_at, version, algorithm_version)
       VALUES ('student-1', 'concept-1', 42, 0.4, 1, 'weak', 2, 2, 1,
               'weighted-evidence-v1')`,
    ).run();
    db.prepare(
      `INSERT INTO user_accounts
        (id, username, password_hash, role, student_id, created_at, updated_at)
       VALUES ('teacher-1', 'old-teacher', 'scrypt$old', 'teacher', NULL, 1, 1),
              ('student-account-1', 'old-student', 'scrypt$old', 'student',
               'student-1', 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO auth_sessions
        (id, account_id, token_hash, created_at, expires_at, last_seen_at)
       VALUES ('session-1', 'teacher-1', 'token-hash', 1, 9999999999999, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO registration_invites
        (id, student_id, created_by, code_hash, created_at, expires_at)
       VALUES ('invite-1', 'student-1', 'teacher-1', 'invite-hash', 1,
               9999999999999)`,
    ).run();
    db.prepare(
      `INSERT INTO auth_login_attempts
        (attempt_key, failure_count, first_failed_at, updated_at)
       VALUES ('attempt-1', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO app_secrets (name, value, created_at)
       VALUES ('session_secret', 'old-secret', 1)`,
    ).run();

    expect(runMigrations(db)).toBe(2);
    expect(db.pragma("user_version", { simple: true })).toBe(20);
    expect(db.prepare("SELECT COUNT(*) AS count FROM user_accounts").get()).toEqual({
      count: 0,
    });
    expect(db.prepare("SELECT COUNT(*) AS count FROM auth_sessions").get()).toEqual({
      count: 0,
    });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM registration_invites").get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM auth_login_attempts").get(),
    ).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM app_secrets").get()).toEqual({
      count: 0,
    });
    expect(db.prepare("SELECT id FROM students").all()).toEqual([
      { id: "student-1" },
    ]);
    expect(db.prepare("SELECT COUNT(*) AS count FROM kp_progress").get()).toEqual({
      count: 1,
    });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM code_submissions").get(),
    ).toEqual({ count: 1 });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM learning_evidence_events").get(),
    ).toEqual({ count: 1 });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM concept_mastery_states").get(),
    ).toEqual({ count: 1 });

    const { ensureStudentAccountBindings } = await import("@/lib/auth/accounts");
    ensureStudentAccountBindings(db);
    expect(
      db
        .prepare(
          "SELECT username, password_hash, student_id FROM user_accounts",
        )
        .all(),
    ).toEqual([
      { username: "S001", password_hash: null, student_id: "student-1" },
    ]);

    db.close();
    const reopened = new Database(path.join(tmpDir, "v18.db"));
    reopened.pragma("foreign_keys = ON");
    expect(runMigrations(reopened)).toBe(0);
    expect(reopened.pragma("user_version", { simple: true })).toBe(20);
    reopened.close();
  });
});
