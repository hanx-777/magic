import { describe, expect, it, beforeEach, afterEach } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-explain-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

async function seedStudents() {
  const students = await import("@/lib/students/store");
  students.upsertRoster([
    { studentNo: "001", displayName: "张三" },
    { studentNo: "002", displayName: "李四" },
  ]);
  return {
    a: students.findStudentByNumber("001")!,
    b: students.findStudentByNumber("002")!,
  };
}

describe("explain requests", () => {
  it("records the question before the model answers, and survives a model failure", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");

    const req = store.createExplainRequest({
      studentId: a.id,
      question: "这道题怎么做",
    });
    expect(req.status).toBe("pending");

    // The model failing must not erase the fact that a student asked — that
    // record is the teacher-facing signal, independent of the answer.
    store.markFailed(req.id);
    const after = store.getExplainRequest(req.id)!;
    expect(after.status).toBe("failed");
    expect(after.question).toBe("这道题怎么做");
    expect(store.listStudentRequests(a.id)).toHaveLength(1);
  });

  it("stores topics and validated related knowledge points on success", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");
    const req = store.createExplainRequest({ studentId: a.id, question: "q" });

    store.markAnswered(req.id, {
      topics: ["单调栈", "边界条件"],
      relatedKpIds: ["binary-search"],
    });
    const after = store.getExplainRequest(req.id)!;

    expect(after.status).toBe("answered");
    expect(after.topics).toEqual(["单调栈", "边界条件"]);
    expect(after.relatedKpIds).toEqual(["binary-search"]);
    expect(after.offTopic).toBe(false);
  });

  it("numbers turns and reports when the full solution was revealed", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");
    const req = store.createExplainRequest({ studentId: a.id, question: "q" });

    const t1 = store.addTurn({
      requestId: req.id,
      kind: "explain",
      payload: { restate: "x" },
    });
    expect(t1.turnNo).toBe(1);
    expect(store.hasSolutionTurn(req.id)).toBe(false);

    const t2 = store.addTurn({
      requestId: req.id,
      kind: "solution",
      payload: { answer: "42" },
    });
    expect(t2.turnNo).toBe(2);
    expect(store.hasSolutionTurn(req.id)).toBe(true);
    expect(store.countTurns(req.id)).toBe(2);
    expect(store.listTurns(req.id).map((t) => t.kind)).toEqual([
      "explain",
      "solution",
    ]);
  });

  it("claims follow-on turns atomically and makes retries idempotent", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");
    const req = store.createExplainRequest({ studentId: a.id, question: "q" });
    store.addTurn({ requestId: req.id, kind: "explain", payload: {} });

    const first = store.claimExplainTurn({
      requestId: req.id,
      kind: "solution",
      clientId: "solution-1",
      maxTurns: store.MAX_TURNS,
    });
    expect(first.status).toBe("claimed");
    expect(
      store.claimExplainTurn({
        requestId: req.id,
        kind: "solution",
        clientId: "solution-2",
        maxTurns: store.MAX_TURNS,
      }),
    ).toMatchObject({ status: "in_progress" });

    if (first.status !== "claimed") throw new Error("claim was not acquired");
    const turn = store.completeExplainTurn({
      claimId: first.claimId,
      requestId: req.id,
      kind: "solution",
      clientId: "solution-1",
      payload: { answer: "42" },
    });
    expect(turn.turnNo).toBe(2);
    expect(
      store.claimExplainTurn({
        requestId: req.id,
        kind: "solution",
        clientId: "solution-1",
        maxTurns: store.MAX_TURNS,
      }),
    ).toMatchObject({ status: "existing", turn: { id: turn.id } });
  });

  it("is idempotent on a double-submitted clientId", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");

    const first = store.createExplainRequest({
      studentId: a.id,
      question: "q",
      clientId: "c1",
    });
    const second = store.createExplainRequest({
      studentId: a.id,
      question: "q",
      clientId: "c1",
    });

    expect(second.id).toBe(first.id);
    expect(store.listStudentRequests(a.id)).toHaveLength(1);
  });

  it("scopes request idempotency keys to each student", async () => {
    const { a, b } = await seedStudents();
    const store = await import("@/lib/explain/store");

    const first = store.createExplainRequest({
      studentId: a.id,
      question: "A",
      clientId: "same-client-id",
    });
    const second = store.createExplainRequest({
      studentId: b.id,
      question: "B",
      clientId: "same-client-id",
    });

    expect(second.id).not.toBe(first.id);
    expect(store.listStudentRequests(a.id)).toHaveLength(1);
    expect(store.listStudentRequests(b.id)).toHaveLength(1);
  });

  it("keeps one student’s questions out of another’s", async () => {
    const { a, b } = await seedStudents();
    const store = await import("@/lib/explain/store");
    store.createExplainRequest({ studentId: a.id, question: "A 的题" });

    expect(store.listStudentRequests(b.id)).toHaveLength(0);
  });

  it("rejects an over-long question at the schema level", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");
    expect(() =>
      store.createExplainRequest({
        studentId: a.id,
        question: "x".repeat(4001),
      }),
    ).toThrow();
  });
});

describe("teacher-side analytics", () => {
  it("rolls topics up into class-wide hot words", async () => {
    const { a, b } = await seedStudents();
    const store = await import("@/lib/explain/store");
    const analytics = await import("@/lib/explain/analytics");

    for (const [student, topics] of [
      [a, ["单调栈", "边界条件"]],
      [b, ["单调栈"]],
    ] as const) {
      const r = store.createExplainRequest({
        studentId: student.id,
        question: "q",
      });
      store.markAnswered(r.id, { topics: [...topics] });
    }

    const hot = analytics.listHotTopics();
    expect(hot[0]).toEqual({ topic: "单调栈", count: 2 });
    expect(hot.find((h) => h.topic === "边界条件")?.count).toBe(1);
  });

  it('separates "only read the explanation" from "revealed the answer"', async () => {
    const { a, b } = await seedStudents();
    const store = await import("@/lib/explain/store");
    const analytics = await import("@/lib/explain/analytics");

    const r1 = store.createExplainRequest({ studentId: a.id, question: "q1" });
    store.addTurn({ requestId: r1.id, kind: "explain", payload: {} });

    const r2 = store.createExplainRequest({ studentId: b.id, question: "q2" });
    store.addTurn({ requestId: r2.id, kind: "explain", payload: {} });
    store.addTurn({ requestId: r2.id, kind: "solution", payload: {} });

    // This pair is what makes homework-laundering legible without reading
    // every question.
    expect(analytics.questionSummary()).toMatchObject({
      total: 2,
      explainOnly: 1,
      revealed: 1,
    });

    const perStudent = analytics.listStudentQuestionStats();
    expect(perStudent[0]).toMatchObject({
      studentNo: "002",
      asked: 1,
      revealed: 1,
    });
  });

  it("shows the teacher every question with its student attached", async () => {
    const { a } = await seedStudents();
    const store = await import("@/lib/explain/store");
    const analytics = await import("@/lib/explain/analytics");
    store.createExplainRequest({
      studentId: a.id,
      question: "一道链表题",
      kpId: "binary-search",
    });

    const [row] = analytics.listQuestions();
    expect(row).toMatchObject({
      studentNo: "001",
      displayName: "张三",
      question: "一道链表题",
      kpId: "binary-search",
      revealed: false,
    });
  });
});
