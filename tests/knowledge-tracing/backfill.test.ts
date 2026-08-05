import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-backfill-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "backfill.db");
  process.env.MAGIC_CONTENT_DIR = path.join(tmpDir, "content");
  fs.mkdirSync(process.env.MAGIC_CONTENT_DIR);
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
});

describe("legacy knowledge tracking backfill", () => {
  it("creates deterministic events and does not duplicate them on retry", async () => {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '测试学生', 1)`,
    ).run();
    const kp = {
      schemaVersion: 1,
      id: "backfill-kp",
      title: "回填测试",
      module: "栈与队列",
      difficulty: 2,
      prerequisites: [],
      conceptIds: ["stack-lifo"],
      status: "published",
      studentLecture: { scenes: [] },
      teacherLecture: { scenes: [] },
      explanation: [{ kind: "prose", id: "p", markdown: "测试" }],
      conceptCheck: [
        {
          id: "q1",
          type: "single",
          question: "栈是什么？",
          options: [
            { value: "A", label: "后进先出" },
            { value: "B", label: "先进先出" },
          ],
          answer: ["A"],
          assessmentTags: [
            {
              conceptId: "stack-lifo",
              weight: 1,
              evidenceType: "comprehension",
              expectedDifficulty: 2,
            },
          ],
        },
      ],
      exercise: {
        type: "code",
        language: "python",
        description: "实现栈",
        starterCode: "",
        testCases: [{ id: "t1", input: "print(1)", expected: "1" }],
        hints: [],
        solution: "",
        assessmentTags: [
          {
            conceptId: "stack-lifo",
            weight: 1,
            evidenceType: "application",
            expectedDifficulty: 2,
          },
        ],
      },
      teacherNotes: { misconceptions: [], suggestions: [] },
    };
    db.prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES ('backfill-kp', 1, 'published', '回填测试', '栈与队列', 2, ?, 1, 1)`,
    ).run(JSON.stringify(kp));
    db.prepare(
      `INSERT INTO knowledge_point_concepts (kp_id, concept_id, sort_order)
       VALUES ('backfill-kp', 'stack-lifo', 0)`,
    ).run();
    db.prepare(
      `INSERT INTO assessment_concept_tags
        (kp_id, assessment_type, assessment_id, concept_id, weight, evidence_type, expected_difficulty)
       VALUES ('backfill-kp', 'concept_question', 'q1', 'stack-lifo', 1, 'comprehension', 2)`,
    ).run();
    db.prepare(
      `INSERT INTO concept_attempts
        (id, student_id, kp_id, attempt_no, correct_count, total, created_at, client_id)
       VALUES ('attempt-1', 'student-1', 'backfill-kp', 1, 1, 1, 1000, NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO concept_answers (attempt_id, question_id, selected, is_correct)
       VALUES ('attempt-1', 'q1', '["A"]', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO kp_progress
        (student_id, kp_id, lecture_finished, first_seen_at, last_active_at)
       VALUES ('student-1', 'backfill-kp', 1, 1, 1000)`,
    ).run();

    const backfill = await import("@/lib/knowledge-tracing/backfill");
    const first = backfill.backfillLegacyEvidence(db);
    const second = backfill.backfillLegacyEvidence(db);
    const events = db
      .prepare("SELECT event_type, correctness FROM learning_evidence_events")
      .all() as Array<{ event_type: string; correctness: number | null }>;

    expect(first.eventsCreated).toBeGreaterThan(0);
    expect(second.eventsCreated).toBe(0);
    expect(events).toEqual(
      expect.arrayContaining([
        { event_type: "lecture_started", correctness: null },
        { event_type: "concept_attempt", correctness: 1 },
      ]),
    );
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM mastery_change_logs").get(),
    ).toEqual({ count: events.length });
  });
});
