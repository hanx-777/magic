import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-studio-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

async function seedStudent() {
  const students = await import("@/lib/students/store");
  students.upsertRoster([{ studentNo: "001", displayName: "张三" }]);
  return students.findStudentByNumber("001")!;
}

describe("studio explain sessions", () => {
  it("persists a studio session and typed artifacts", async () => {
    const student = await seedStudent();
    const store = await import("@/lib/explain/studio-store");

    const session = store.createStudioSession({
      studentId: student.id,
      question: "计算 10MB 数据在 100Mbps 链路上的传输耗时",
      initialCode: "",
      clientId: "studio-1",
    });
    store.setStudioStatus(session.id, "analyzing");
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      steps: [],
    });
    store.saveStudioArtifact(session.id, "solution", {
      solution: "完整解答不应进入公开 session artifact",
      answer: "secret",
    });

    const restored = store.getStudioSession(session.id)!;
    expect(restored).toMatchObject({
      id: session.id,
      mode: "studio",
      studioStatus: "analyzing",
      initialCode: "",
    });
    expect(restored.artifacts.plan).toEqual({ schemaVersion: 1, steps: [] });
  });

  it("scopes studio request idempotency keys to each student", async () => {
    const firstStudent = await seedStudent();
    const students = await import("@/lib/students/store");
    students.upsertRoster([{ studentNo: "002", displayName: "李四" }]);
    const secondStudent = students.findStudentByNumber("002")!;
    const store = await import("@/lib/explain/studio-store");

    const first = store.createStudioSession({
      studentId: firstStudent.id,
      question: "A",
      clientId: "shared-client",
    });
    const second = store.createStudioSession({
      studentId: secondStudent.id,
      question: "B",
      clientId: "shared-client",
    });

    expect(second.id).not.toBe(first.id);
    expect(second.studentId).toBe(secondStudent.id);
  });

  it("records learning events idempotently and unlocks a solution after an attempt", async () => {
    const student = await seedStudent();
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "写一个排序函数",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "programming",
      title: "排序",
      normalizedQuestion: "写一个排序函数",
      missingInformation: [],
      concepts: ["排序"],
      hints: ["h1", "h2", "h3"],
      relatedKpIds: [],
      confidence: "high",
      offTopic: false,
      steps: [
        {
          id: "check",
          type: "checkpoint",
          title: "检查",
          prompt: "排序顺序？",
        },
        {
          id: "run",
          type: "codeRunner",
          title: "运行",
          description: "实现排序",
          starterCode: "def sort_values(items):\n    pass",
          testCases: [
            {
              id: "a",
              input: "print(sort_values([2, 1]))",
              expected: "[1, 2]",
            },
          ],
        },
        { id: "review", type: "review", title: "回顾", prompts: ["总结"] },
      ],
    });

    expect(store.canRevealStudioSolution(session.id, student.id)).toBe(false);

    store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "code_run",
      payload: { stepId: "run", verdict: "WA", code: "print('saved')" },
      clientId: "run-1",
    });
    store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "code_run",
      payload: { stepId: "run", verdict: "WA", code: "print('saved')" },
      clientId: "run-1",
    });

    expect(store.listLearningEvents(session.id)).toHaveLength(1);
    expect(store.canRevealStudioSolution(session.id, student.id)).toBe(true);
    expect(store.getStudioSession(session.id)?.initialCode).toBe(
      "print('saved')",
    );
  });

  it("keeps validation reserved for trusted server judges and tracks local pass separately", async () => {
    const student = await seedStudent();
    const store = await import("@/lib/explain/studio-store");

    const trusted = store.createStudioSession({
      studentId: student.id,
      question: "q1",
    });
    store.recordLearningEvent({
      requestId: trusted.id,
      studentId: student.id,
      type: "validation_passed",
      payload: { method: "server-judge" },
    });
    expect(
      store.getStudioSession(trusted.id)?.independentPassedAt,
    ).not.toBeNull();

    const local = store.createStudioSession({
      studentId: student.id,
      question: "q2",
    });
    store.recordLearningEvent({
      requestId: local.id,
      studentId: student.id,
      type: "code_run",
      payload: {
        stepId: "run",
        verdict: "AC",
        code: "print(1)",
        passedCases: 1,
        totalCases: 1,
        allPublicTestsPassed: true,
      },
    });
    expect(store.getStudioSession(local.id)?.localPassedAt).not.toBeNull();
    expect(store.getStudioSession(local.id)?.independentPassedAt).toBeNull();

    const revealed = store.createStudioSession({
      studentId: student.id,
      question: "q3",
    });
    store.markStudioSolutionRevealed(revealed.id, student.id);
    store.recordLearningEvent({
      requestId: revealed.id,
      studentId: student.id,
      type: "code_run",
      payload: {
        stepId: "run",
        verdict: "AC",
        code: "print(1)",
        passedCases: 1,
        totalCases: 1,
        allPublicTestsPassed: true,
      },
    });
    expect(store.getStudioSession(revealed.id)?.localPassedAt).toBeNull();
  });

  it("starts a new analysis generation without reusing old workflow progress", async () => {
    const student = await seedStudent();
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "validation_passed",
      payload: { stepId: "old-run" },
    });
    store.saveStudioWorkspaceState(
      session.id,
      student.id,
      {
        activeStepId: "old-run",
        code: "print(1)",
        answers: {},
        latestRun: null,
      },
      { analysisGeneration: 0, workspaceRevision: 0 },
    );

    expect(store.beginStudioAnalysis(session.id)).toBe(1);
    const restarted = store.getStudioSession(session.id)!;
    expect(restarted.workspaceState).toBeNull();
    expect(restarted.independentPassedAt).toBeNull();
    expect(restarted.localPassedAt).toBeNull();
    expect(store.listLearningEvents(session.id)).toEqual([]);
  });

  it("serializes only public studio plan data with revealed hints", async () => {
    const student = await seedStudent();
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "programming",
      title: "运行",
      normalizedQuestion: "q",
      missingInformation: [],
      concepts: ["函数"],
      hints: ["第一层", "第二层", "第三层"],
      relatedKpIds: [],
      confidence: "high",
      offTopic: false,
      steps: [
        { id: "check", type: "checkpoint", title: "检查", prompt: "为什么？" },
        {
          id: "run",
          type: "codeRunner",
          title: "运行",
          description: "实现",
          starterCode: "def solve():\n    pass",
          testCases: [
            { id: "visible", input: "print(solve())", expected: "1" },
            {
              id: "old-hidden",
              input: "print(solve())",
              expected: "2",
              isHidden: true,
            },
          ],
        },
        { id: "review", type: "review", title: "回顾", prompts: ["总结"] },
      ],
    });
    const hintEvent = store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "hint_revealed",
      payload: { level: 1 },
      clientId: "hint-1",
    });

    const publicSession = store.toPublicStudioSession(
      store.getStudioSession(session.id)!,
      [hintEvent],
    );
    const publicPlan = publicSession.artifacts.plan;
    expect(publicSession.artifacts.solution).toBeUndefined();
    expect(publicPlan).toMatchObject({
      hintCount: 3,
      revealedHints: ["第一层"],
    });
    expect("hints" in publicPlan!).toBe(false);
    const runner = publicPlan!.steps.find((step) => step.type === "codeRunner");
    expect(runner?.type).toBe("codeRunner");
    if (runner?.type === "codeRunner") {
      expect(runner.testCases).toEqual([
        expect.objectContaining({ id: "visible", isHidden: false }),
      ]);
      expect(runner.testCases).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: "old-hidden" })]),
      );
    }
  });
});
