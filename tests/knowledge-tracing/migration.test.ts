import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { MIGRATIONS, runMigrations } from "@/lib/db/migrations";

describe("knowledge tracking migration", () => {
  let db: Database.Database | null = null;

  afterEach(() => {
    db?.close();
    db = null;
  });

  it("upgrades v13 and preserves existing student progress through current migrations", () => {
    db = new Database(":memory:");
    for (const migration of MIGRATIONS.slice(0, 13)) {
      db.exec(migration.up);
      db.pragma(`user_version = ${migration.version}`);
    }
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '测试学生', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO kp_progress
        (student_id, kp_id, first_seen_at, last_active_at)
       VALUES ('student-1', 'kp-1', 1, 2)`,
    ).run();

    expect(runMigrations(db)).toBe(7);
    expect(db.pragma("user_version", { simple: true })).toBe(20);
    expect(
      db
        .prepare("SELECT * FROM kp_progress WHERE student_id = 'student-1'")
        .get(),
    ).toMatchObject({ kp_id: "kp-1", last_active_at: 2 });

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        "learning_evidence_events",
        "concept_mastery_states",
        "mastery_change_logs",
        "knowledge_tracking_backfill_runs",
        "knowledge_tracking_unmapped_records",
      ]),
    );
  });

  it("enforces event idempotency and bounded numeric fields", () => {
    db = new Database(":memory:");
    runMigrations(db);
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '测试学生', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO course_modules
        (id, title, description, aliases, sort_order, status)
       VALUES ('stacks-queues', '栈与队列', '', '[]', 1, 'published')`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_concepts
        (id, title, description, module_id, difficulty, learning_objectives,
         aliases, status, version, created_at, updated_at)
       VALUES ('stack-lifo', '栈', '', 'stacks-queues', 1, '[]', '[]',
         'published', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO learning_evidence_events
        (id, student_id, concept_id, source_type, source_id, event_type,
         correctness, score, difficulty, independence_level, occurred_at,
         metadata, idempotency_key, created_at)
       VALUES ('event-1', 'student-1', 'stack-lifo', 'concept_answer', 'a-1',
         'concept_attempt', 1, 1, 2, 'independent', 1, '{}', 'retry-1', 1)`,
    ).run();

    expect(() =>
      db!
        .prepare(
          `INSERT INTO learning_evidence_events
          (id, student_id, concept_id, source_type, source_id, event_type,
           correctness, score, difficulty, independence_level, occurred_at,
           metadata, idempotency_key)
         VALUES ('event-2', 'student-1', 'stack-lifo', 'concept_answer', 'a-1',
           'concept_attempt', 1, 1, 2, 'independent', 1, '{}', 'retry-1')`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      db!
        .prepare(
          `INSERT INTO learning_evidence_events
          (id, student_id, concept_id, source_type, source_id, event_type,
           correctness, score, difficulty, independence_level, occurred_at,
           metadata, idempotency_key)
         VALUES ('event-3', 'student-1', 'stack-lifo', 'concept_answer', 'a-2',
           'concept_attempt', 1, 2, 2, 'independent', 1, '{}', 'retry-2')`,
        )
        .run(),
    ).toThrow();
  });

  it("upgrades v14 with auditable attributions and recommendation snapshots", () => {
    db = new Database(":memory:");
    for (const migration of MIGRATIONS.slice(0, 14)) {
      db.exec(migration.up);
      db.pragma(`user_version = ${migration.version}`);
    }

    expect(runMigrations(db)).toBe(6);
    expect(db.pragma("user_version", { simple: true })).toBe(20);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        "error_attributions",
        "error_attribution_secondary_concepts",
        "error_attribution_feedback",
        "next_learning_action_sets",
        "next_learning_actions",
      ]),
    );

    const columns = db
      .prepare("PRAGMA table_info(learning_evidence_events)")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(columns).toContain("error_attribution_id");
    expect(
      db
        .prepare("PRAGMA table_info(next_learning_actions)")
        .all()
        .map((row) => (row as { name: string }).name),
    ).toContain("target_module");
    expect(
      db
        .prepare("PRAGMA table_info(code_submissions)")
        .all()
        .map((row) => (row as { name: string }).name),
    ).toContain("evidence_bundle_id");
    expect(runMigrations(db)).toBe(0);
  });
});
