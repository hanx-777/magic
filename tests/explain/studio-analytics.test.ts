import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-studio-analytics-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

describe("studio teacher analytics", () => {
  it("aggregates local pass completion, difficulty signals, hints, solution reveals, and code errors", async () => {
    const students = await import("@/lib/students/store");
    students.upsertRoster([{ studentNo: "001", displayName: "张三" }]);
    const student = students.findStudentByNumber("001")!;
    const store = await import("@/lib/explain/studio-store");

    const localPassed = store.createStudioSession({
      studentId: student.id,
      question: "q1",
    });
    store.recordLearningEvent({
      requestId: localPassed.id,
      studentId: student.id,
      type: "code_run",
      payload: {
        verdict: "AC",
        code: "print(1)",
        passedCases: 2,
        totalCases: 2,
        allPublicTestsPassed: true,
      },
    });

    const revealed = store.createStudioSession({
      studentId: student.id,
      question: "q2",
    });
    store.setStudioStatus(revealed.id, "ready");
    store.recordLearningEvent({
      requestId: revealed.id,
      studentId: student.id,
      type: "hint_revealed",
      payload: { level: 2 },
    });
    store.saveStudioWorkspaceState(
      revealed.id,
      student.id,
      {
        activeStepId: "review",
        code: "print(items[4])",
        answers: { checkpoint_1: "先判断队列先进先出" },
        latestRun: null,
      },
      { analysisGeneration: revealed.analysisGeneration, workspaceRevision: 0 },
    );
    store.recordLearningEvent({
      requestId: revealed.id,
      studentId: student.id,
      type: "code_run",
      payload: {
        verdict: "RE",
        errorType: "IndexError",
        code: "print(items[4])",
        passedCases: 1,
        totalCases: 3,
      },
    });
    store.markStudioSolutionRevealed(revealed.id, student.id);
    const explainStore = await import("@/lib/explain/store");
    explainStore.markAnswered(revealed.id, {
      topics: ["数组边界"],
      relatedKpIds: ["array-index"],
    });
    explainStore.addTurn({
      requestId: revealed.id,
      kind: "solution",
      payload: { solution: "检查下标范围", answer: "3" },
    });

    const popularButNotDifficult = store.createStudioSession({
      studentId: student.id,
      question: "q3",
    });
    explainStore.markAnswered(popularButNotDifficult.id, {
      topics: ["普通高频"],
      relatedKpIds: ["popular"],
    });

    const analytics = await import("@/lib/explain/analytics");
    expect(analytics.studioQuestionSummary()).toEqual({
      total: 3,
      completed: 0,
      localPassed: 1,
      solutionRevealed: 1,
      localPassRate: 1 / 3,
      completionRate: 0,
      solutionRevealRate: 1 / 3,
      averageHintLevel: 2 / 3,
    });
    expect(analytics.listStudioErrorTypes()).toEqual([
      { errorType: "IndexError", count: 1 },
    ]);
    expect(analytics.listStudioDifficultKnowledgePoints()).toEqual([
      { kpId: "array-index", sessionCount: 1, studentCount: 1 },
    ]);
    expect(
      analytics.listQuestions().find((item) => item.id === revealed.id),
    ).toMatchObject({
      initialCode: "print(items[4])",
      checkpointAnswers: { checkpoint_1: "先判断队列先进先出" },
      highestHintLevel: 2,
      completionStatus: "ready",
      revealed: true,
      latestRun: {
        verdict: "RE",
        errorType: "IndexError",
        passedCases: 1,
        totalCases: 3,
      },
      finalAnswer: "3",
    });
  });
});
