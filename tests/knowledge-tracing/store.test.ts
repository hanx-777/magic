import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-tracing-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "tracking.db");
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

async function studentId(): Promise<string> {
  const students = await import("@/lib/students/store");
  students.upsertRoster([{ studentNo: "001", displayName: "测试学生" }]);
  return students.findStudentByNumber("001")!.id;
}

describe("learning evidence store", () => {
  it("projects one idempotent event into state and an auditable change log", async () => {
    const id = await studentId();
    const store = await import("@/lib/knowledge-tracing/store");

    const input = {
      studentId: id,
      conceptId: "stack-lifo",
      sourceType: "concept_answer" as const,
      sourceId: "attempt-1",
      eventType: "concept_attempt" as const,
      correctness: true,
      score: 1,
      difficulty: 2,
      independenceLevel: "independent" as const,
      occurredAt: 1_000,
      metadata: { assessmentWeight: 1 },
      idempotencyKey: "concept-answer-1",
    };

    const first = store.recordLearningEvidence(input);
    const second = store.recordLearningEvidence(input);
    const state = store.getConceptMasteryState(id, "stack-lifo");

    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.event.id).toBe(first.event.id);
    expect(state).toMatchObject({
      studentId: id,
      conceptId: "stack-lifo",
      evidenceCount: 1,
      status: "weak",
    });
    expect(store.listMasteryChangeLogs(id, "stack-lifo")).toHaveLength(1);
  });

  it("replays out-of-order events and keeps mastery within bounds", async () => {
    const id = await studentId();
    const store = await import("@/lib/knowledge-tracing/store");
    const base = {
      studentId: id,
      conceptId: "stack-lifo",
      sourceType: "concept_answer" as const,
      sourceId: "attempt",
      eventType: "concept_attempt" as const,
      score: 1,
      difficulty: 2,
      independenceLevel: "independent" as const,
      metadata: { assessmentWeight: 1 },
    };

    store.recordLearningEvidence({
      ...base,
      correctness: true,
      occurredAt: 3_000,
      idempotencyKey: "third",
    });
    store.recordLearningEvidence({
      ...base,
      correctness: false,
      occurredAt: 1_000,
      idempotencyKey: "first",
    });
    store.recordLearningEvidence({
      ...base,
      correctness: true,
      occurredAt: 2_000,
      idempotencyKey: "second",
    });

    const state = store.getConceptMasteryState(id, "stack-lifo")!;
    expect(state.evidenceCount).toBe(3);
    expect(state.mastery).toBeGreaterThanOrEqual(0);
    expect(state.mastery).toBeLessThanOrEqual(100);
    expect(state.confidence).toBeGreaterThanOrEqual(0);
    expect(state.confidence).toBeLessThanOrEqual(1);
    expect(store.listMasteryChangeLogs(id, "stack-lifo")).toHaveLength(3);
  });
});
