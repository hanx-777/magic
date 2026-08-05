import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import type { Database } from "better-sqlite3";
import type { KnowledgePoint } from "@/lib/kp/types";
import { makeKp } from "@/tests/helpers/make-kp";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "magic-competition-preservation-"),
  );
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  const seedDir = path.join(tmpDir, "content");
  fs.mkdirSync(seedDir);
  process.env.MAGIC_CONTENT_DIR = seedDir;
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
});

function countRows(db: Database, table: string): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }
  ).n;
}

function competitionKp(
  overrides: Partial<KnowledgePoint> = {},
): KnowledgePoint {
  return makeKp("competition-baseline-kp", {
    title: "竞赛基线保护知识点",
    module: "数据结构",
    prerequisites: ["stack-basics", "queue-basics"],
    conceptCheck: [
      {
        id: "q1",
        type: "single",
        question: "两个栈实现队列时，出队应优先检查哪个栈？",
        options: [
          { label: "输入栈", value: "in" },
          { label: "输出栈", value: "out" },
        ],
        answer: ["输出栈"],
        analysis: "输出栈已有元素时，其栈顶就是队首。",
        assessmentTags: [
          {
            conceptId: "queue-fifo",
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
      description: "补全双栈队列。",
      starterCode: "class MyQueue:\n    pass\n",
      testCases: [
        { id: "visible-1", input: "push 1\\npeek\\n", expected: "1" },
      ],
      hints: ["维护输入栈和输出栈。"],
      solution: "class MyQueue:\n    pass\n",
      assessmentTags: [
        {
          conceptId: "two-stack-queue",
          weight: 1,
          evidenceType: "application",
          expectedDifficulty: 3,
        },
      ],
    },
    ...overrides,
  });
}

describe("competition upgrade data preservation baseline", () => {
  it("keeps student learning data across knowledge-point update, publish, archive, restore, and reopen", async () => {
    const kpStore = await import("@/lib/kp/store");
    const students = await import("@/lib/students/store");
    const progress = await import("@/lib/progress/store");
    const analytics = await import("@/lib/progress/analytics");
    const { getDb, closeDb } = await import("@/lib/db");

    await kpStore.createKnowledgePoint(competitionKp(), "published");
    students.upsertRoster([{ studentNo: "S001", displayName: "测试学生" }]);
    const student = students.findStudentByNumber("S001");
    expect(student).not.toBeNull();

    progress.recordLectureView(student!.id, "competition-baseline-kp");
    progress.recordConceptAttempt(
      student!.id,
      "competition-baseline-kp",
      [{ questionId: "q1", selected: ["输出栈"], isCorrect: true }],
      "concept-preserve-1",
    );
    progress.recordCodeSubmission(student!.id, "competition-baseline-kp", {
      code: "first wrong attempt",
      verdict: "WA",
      passedCases: 0,
      totalCases: 1,
      clientId: "code-preserve-wa",
    });
    progress.recordCodeSubmission(student!.id, "competition-baseline-kp", {
      code: "second accepted attempt",
      verdict: "AC",
      passedCases: 1,
      totalCases: 1,
      clientId: "code-preserve-ac",
    });

    const initial = await kpStore.getKnowledgePointRecord(
      "competition-baseline-kp",
    );
    expect(initial).not.toBeNull();
    await kpStore.updateKnowledgePoint(
      competitionKp({ title: "竞赛基线保护知识点（修订）" }),
      initial!.version,
      { status: "published", note: "competition baseline update" },
    );
    await kpStore.archiveKnowledgePoint("competition-baseline-kp");
    await kpStore.restoreKnowledgePoint("competition-baseline-kp");

    closeDb();

    const reopenedDb = getDb();
    expect(reopenedDb.pragma("user_version", { simple: true })).toBe(20);
    expect(countRows(reopenedDb, "students")).toBe(1);
    expect(countRows(reopenedDb, "kp_progress")).toBe(1);
    expect(countRows(reopenedDb, "concept_attempts")).toBe(1);
    expect(countRows(reopenedDb, "concept_answers")).toBe(1);
    expect(countRows(reopenedDb, "code_submissions")).toBe(2);
    expect(countRows(reopenedDb, "knowledge_point_versions")).toBe(1);

    const restoredStudent = students.findStudentByNumber("S001");
    expect(restoredStudent?.id).toBe(student!.id);

    const [restoredProgress] = progress.listStudentProgress(student!.id);
    expect(restoredProgress).toMatchObject({
      kpId: "competition-baseline-kp",
      lectureFinished: true,
      conceptBest: 1,
      conceptTotal: 1,
      codeSolved: true,
      submissionCount: 2,
    });

    expect(
      progress.getStudentKpState(student!.id, "competition-baseline-kp"),
    ).toMatchObject({
      lastAttempt: {
        answers: { q1: ["输出栈"] },
        correctCount: 1,
        total: 1,
      },
      lastCode: "second accepted attempt",
    });

    const submissions = analytics.listSubmissionsForKp(
      "competition-baseline-kp",
    );
    expect(submissions.map((s) => s.verdict)).toEqual(["AC", "WA"]);

    const restoredRecord = await kpStore.getKnowledgePointRecord(
      "competition-baseline-kp",
    );
    expect(restoredRecord).toMatchObject({ status: "draft", version: 4 });
    expect(restoredRecord?.kp.prerequisites).toEqual([
      "stack-basics",
      "queue-basics",
    ]);

    const versions = await kpStore.listKnowledgePointVersions(
      "competition-baseline-kp",
    );
    expect(versions.map((v) => v.version)).toEqual([1]);
    expect(
      await kpStore.getKnowledgePointVersion("competition-baseline-kp", 1),
    ).toMatchObject({
      title: "竞赛基线保护知识点",
      prerequisites: ["stack-basics", "queue-basics"],
    });
  });
});
