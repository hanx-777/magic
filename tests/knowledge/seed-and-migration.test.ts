import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { MIGRATIONS, runMigrations } from "@/lib/db/migrations";
import { importKnowledgeTaxonomySeed } from "@/lib/knowledge/store";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-taxonomy-"));
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
});

describe("knowledge taxonomy migration and seed", () => {
  it("upgrades a v11 database to v12 without losing legacy learning data", () => {
    const db = new Database(path.join(tmpDir, "v11.db"));
    for (const migration of MIGRATIONS.slice(0, 11)) {
      db.exec(migration.up);
      db.pragma(`user_version = ${migration.version}`);
    }

    db.prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES (?, 1, 'published', '两个栈实现队列', '栈与队列', 2, ?, 1, 1)`,
    ).run(
      "two-stack-queue",
      JSON.stringify({ schemaVersion: 1, id: "two-stack-queue" }),
    );
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '学生一', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO kp_progress
        (student_id, kp_id, lecture_finished, concept_best, concept_total, code_solved,
         submission_count, first_seen_at, last_active_at)
       VALUES ('student-1', 'two-stack-queue', 1, 2, 3, 1, 2, 1, 2)`,
    ).run();
    db.prepare(
      `INSERT INTO code_submissions
        (id, student_id, kp_id, code, verdict, passed_cases, total_cases, created_at)
       VALUES ('sub-1', 'student-1', 'two-stack-queue', 'print(1)', 'AC', 1, 1, 2)`,
    ).run();

    expect(runMigrations(db)).toBe(9);
    expect(db.pragma("user_version", { simple: true })).toBe(20);
    expect(
      db
        .prepare(
          "SELECT lecture_finished FROM kp_progress WHERE student_id = 'student-1'",
        )
        .get(),
    ).toMatchObject({ lecture_finished: 1 });
    expect(
      db
        .prepare("SELECT verdict FROM code_submissions WHERE id = 'sub-1'")
        .get(),
    ).toMatchObject({
      verdict: "AC",
    });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_concepts'",
        )
        .get(),
    ).toMatchObject({ name: "knowledge_concepts" });
    db.close();
  });

  it("imports the reviewed taxonomy seed idempotently with all required counts", () => {
    const db = new Database(path.join(tmpDir, "seed.db"));
    db.pragma("foreign_keys = ON");
    runMigrations(db);

    importKnowledgeTaxonomySeed(db);
    importKnowledgeTaxonomySeed(db);

    expect(
      db.prepare("SELECT COUNT(*) AS c FROM course_modules").get(),
    ).toMatchObject({ c: 10 });
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM knowledge_concepts").get(),
    ).toMatchObject({ c: 32 });
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM error_taxonomy").get(),
    ).toMatchObject({ c: 17 });
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM error_concept_mappings").get(),
    ).toMatchObject({ c: 20 });
    expect(
      db
        .prepare(
          "SELECT status FROM knowledge_concepts WHERE id = 'two-stack-queue'",
        )
        .get(),
    ).toMatchObject({ status: "published" });
    db.close();
  });
});
