import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-progress-events-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "events.db");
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

describe("progress evidence adapters", () => {
  it("creates weighted concept evidence from assessment tags", async () => {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '测试学生', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES ('kp-1', 1, 'published', '测试', '栈与队列', 2, '{}', 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_point_concepts (kp_id, concept_id, sort_order)
       VALUES ('kp-1', 'stack-lifo', 0)`,
    ).run();
    db.prepare(
      `INSERT INTO assessment_concept_tags
        (kp_id, assessment_type, assessment_id, concept_id, weight, evidence_type, expected_difficulty)
       VALUES ('kp-1', 'concept_question', 'q1', 'stack-lifo', 0.75, 'comprehension', 2),
              ('kp-1', 'concept_question', 'q1', 'stack-operations', 0.25, 'application', 3)`,
    ).run();

    const adapters = await import("@/lib/knowledge-tracing/progress-events");
    adapters.recordConceptAttemptEvidence({
      studentId: "student-1",
      kpId: "kp-1",
      attemptId: "attempt-1",
      answers: [{ questionId: "q1", isCorrect: true }],
      occurredAt: 1000,
      db,
    });

    const events = db
      .prepare(
        `SELECT concept_id, event_type, score, metadata
           FROM learning_evidence_events ORDER BY concept_id`,
      )
      .all() as Array<{
      concept_id: string;
      event_type: string;
      score: number;
      metadata: string;
    }>;
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.concept_id)).toEqual([
      "stack-lifo",
      "stack-operations",
    ]);
    expect(JSON.parse(events[0].metadata)).toMatchObject({
      assessmentWeight: 0.75,
    });
  });

  it("records local code evidence separately without guessing a specific error", async () => {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '测试学生', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES ('kp-1', 1, 'published', '测试', '栈与队列', 2, '{}', 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO assessment_concept_tags
        (kp_id, assessment_type, assessment_id, concept_id, weight, evidence_type, expected_difficulty)
       VALUES ('kp-1', 'code_exercise', 'exercise', 'stack-lifo', 1, 'application', 3)`,
    ).run();

    const adapters = await import("@/lib/knowledge-tracing/progress-events");
    adapters.recordCodeSubmissionEvidence({
      studentId: "student-1",
      kpId: "kp-1",
      submissionId: "submission-1",
      verdict: "WA",
      passedCases: 1,
      totalCases: 2,
      occurredAt: 1000,
      db,
    });

    const events = db
      .prepare(
        `SELECT event_type, metadata FROM learning_evidence_events ORDER BY event_type`,
      )
      .all() as Array<{ event_type: string; metadata: string }>;
    expect(events.map((event) => event.event_type)).toEqual([
      "code_submission",
      "code_test_failed",
    ]);
    expect(JSON.parse(events[1].metadata)).toMatchObject({
      trustLevel: "client_local",
    });
  });

  it("only attributes a self-study event when the knowledge point has one concept", async () => {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '测试学生', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES ('kp-1', 1, 'published', '测试', '栈与队列', 2, '{}', 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO knowledge_point_concepts (kp_id, concept_id, sort_order)
       VALUES ('kp-1', 'stack-lifo', 0)`,
    ).run();
    const adapters = await import("@/lib/knowledge-tracing/progress-events");
    adapters.recordExplainLearningEvidence({
      studentId: "student-1",
      requestId: "ask-1",
      kpId: "kp-1",
      eventId: "explain-event-1",
      eventType: "checkpoint_completed",
      payload: { stepId: "checkpoint" },
      occurredAt: 1000,
      db,
    });

    expect(
      db.prepare("SELECT event_type FROM learning_evidence_events").all(),
    ).toEqual([{ event_type: "concept_attempt" }]);
  });
});
