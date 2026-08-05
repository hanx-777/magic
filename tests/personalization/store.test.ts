import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-personalization-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "personalization.db");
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

async function setup() {
  const { getDb } = await import("@/lib/db");
  const db = getDb();
  db.prepare(
    `INSERT INTO students (id, class_id, student_no, display_name, created_at)
     VALUES ('student-1', 'default', '001', '测试学生', 1)`,
  ).run();
  db.prepare(
    `INSERT INTO knowledge_points
      (id, version, status, title, module, difficulty, doc, created_at, updated_at)
     VALUES ('kp-1', 1, 'published', '测试知识点', '查找', 2, '{}', 1, 1)`,
  ).run();
  db.prepare(
    `INSERT INTO code_submissions
      (id, student_id, kp_id, code, verdict, passed_cases, total_cases, created_at)
     VALUES ('submission-1', 'student-1', 'kp-1', 'pass', 'WA', 0, 1, 1)`,
  ).run();
  return db;
}

describe("error attribution store", () => {
  it("persists one active attribution and projects its error evidence", async () => {
    const db = await setup();
    const { createErrorAttribution, getEffectiveAttribution } =
      await import("@/lib/personalization/store");

    const created = createErrorAttribution({
      id: "attribution-1",
      studentId: "student-1",
      submissionId: "submission-1",
      errorCode: "wrong-output",
      conceptId: "variables-control-flow",
      confidence: 0.9,
      evidence: { caseIds: ["case-1"] },
      evidenceReferences: ["E1"],
      source: "rule",
      explanation: "输出与期望不一致。",
      status: "active",
      db,
    });

    expect(created.status).toBe("active");
    expect(getEffectiveAttribution("submission-1", db)?.conceptId).toBe(
      "variables-control-flow",
    );
    expect(
      db
        .prepare(
          "SELECT error_attribution_id FROM learning_evidence_events WHERE event_type = 'error_attributed'",
        )
        .get(),
    ).toMatchObject({ error_attribution_id: "attribution-1" });
  });

  it("supersedes the old attribution without losing the audit history", async () => {
    const db = await setup();
    const store = await import("@/lib/personalization/store");
    store.createErrorAttribution({
      id: "attribution-1",
      studentId: "student-1",
      submissionId: "submission-1",
      errorCode: "wrong-output",
      conceptId: "variables-control-flow",
      confidence: 0.9,
      evidence: {},
      evidenceReferences: ["E1"],
      source: "rule",
      explanation: "原判断",
      status: "active",
      db,
    });

    const corrected = store.correctAttribution({
      attributionId: "attribution-1",
      conceptId: "arrays",
      reviewer: "teacher-1",
      explanation: "教师修正为数组下标问题。",
      db,
    });

    expect(corrected.source).toBe("teacher");
    expect(store.getEffectiveAttribution("submission-1", db)?.conceptId).toBe(
      "arrays",
    );
    expect(
      db
        .prepare(
          "SELECT status FROM error_attributions WHERE id = 'attribution-1'",
        )
        .get(),
    ).toMatchObject({ status: "superseded" });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM error_attributions").get(),
    ).toMatchObject({ count: 2 });
  });

  it("keeps secondary concepts and makes student feedback idempotent", async () => {
    const db = await setup();
    const store = await import("@/lib/personalization/store");
    const created = store.createErrorAttribution({
      id: "attribution-feedback",
      studentId: "student-1",
      submissionId: "submission-1",
      errorCode: "wrong-output",
      conceptId: "variables-control-flow",
      secondaryConceptIds: ["arrays"],
      confidence: 0.8,
      evidence: {},
      evidenceReferences: ["E1"],
      source: "rule",
      explanation: "需要检查状态更新。",
      status: "active",
      db,
    });

    expect(created.secondaryConceptIds).toEqual(["arrays"]);
    store.recordAttributionFeedback({
      attributionId: created.id,
      studentId: "student-1",
      note: "我认为不是数组问题",
      db,
    });
    store.recordAttributionFeedback({
      attributionId: created.id,
      studentId: "student-1",
      note: "请老师再看一次",
      db,
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count, note FROM error_attribution_feedback WHERE attribution_id = ?",
        )
        .get(created.id),
    ).toMatchObject({ count: 1, note: "请老师再看一次" });
  });

  it("allows a teacher to correct a proposed attribution with optimistic locking", async () => {
    const db = await setup();
    const store = await import("@/lib/personalization/store");
    const proposed = store.createErrorAttribution({
      id: "attribution-proposed",
      studentId: "student-1",
      submissionId: "submission-1",
      errorCode: "wrong-output",
      conceptId: "variables-control-flow",
      confidence: 0.4,
      evidence: {},
      evidenceReferences: ["E1"],
      source: "llm",
      explanation: "待教师确认的判断。",
      status: "proposed",
      db,
    });

    const corrected = store.correctAttribution({
      attributionId: proposed.id,
      conceptId: "arrays",
      reviewer: "teacher-1",
      explanation: "教师确认是数组处理问题。",
      expectedVersion: proposed.version,
      db,
    });

    expect(corrected.source).toBe("teacher");
    expect(store.getEffectiveAttribution("submission-1", db)?.conceptId).toBe(
      "arrays",
    );
    expect(() =>
      store.correctAttribution({
        attributionId: proposed.id,
        conceptId: "arrays",
        reviewer: "teacher-1",
        explanation: "重复提交",
        expectedVersion: proposed.version,
        db,
      }),
    ).toThrow(/处理/);
  });

  it("removes a completed action set from recovery", async () => {
    const db = await setup();
    const store = await import("@/lib/personalization/store");
    const { recordLearningEvidence } = await import(
      "@/lib/knowledge-tracing/store"
    );
    store.createNextLearningActionSet({
      studentId: "student-1",
      submissionId: "submission-1",
      inputSnapshot: {},
      recommendation: {
        primary: {
          type: "review-lecture",
          targetModule: "lecture",
          targetKpId: "kp-1",
          targetConceptId: "variables-control-flow",
          reasonCode: "test",
          why: "test",
          href: "/learn/kp-1?module=lecture",
        },
        alternatives: [],
      },
      db,
    });
    expect(store.getActionSetForSubmission("submission-1", db)?.primary).not.toBeNull();

    recordLearningEvidence(
      {
        studentId: "student-1",
        conceptId: "variables-control-flow",
        sourceType: "knowledge_point",
        sourceId: "kp-1",
        eventType: "lecture_completed",
        correctness: null,
        score: null,
        difficulty: null,
        independenceLevel: "unknown",
        occurredAt: Date.now(),
        metadata: { kpId: "kp-1" },
        idempotencyKey: "lecture:student-1:kp-1",
      },
      db,
    );

    expect(store.getActionSetForSubmission("submission-1", db)).toBeNull();
  });
});
