import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";

/**
 * The happy path for 习题讲解, with the model stubbed.
 *
 * It cannot be exercised against a live provider in CI (and the project's
 * current Kimi account is out of balance), but the risky part is not the
 * network call — it's what the route does with whatever the model returns.
 * In particular `relatedKpIds` is a set of ids the MODEL invented and the
 * page turns into links, so filtering it against the real library is a
 * correctness property worth pinning.
 */

const callLLM = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/llm", () => ({ callLLM }));
vi.mock("@/lib/server/resolve-model", () => ({
  resolveModelFromRequest: vi.fn(async () => ({
    model: {},
    modelString: "stub:stub",
  })),
}));

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-ask-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  const seedDir = path.join(tmpDir, "content");
  fs.mkdirSync(seedDir);
  process.env.MAGIC_CONTENT_DIR = seedDir;
  process.env.TEACHER_CODE = "t";
  process.env.CLASS_CODE = "c";
  callLLM.mockReset();
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
  delete process.env.TEACHER_CODE;
  delete process.env.CLASS_CODE;
  delete process.env.EXPLAIN_ALLOW_SOLUTION;
});

async function studentRequest(body: unknown, studentId: string) {
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost/api/learn/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // The route reads identity through getSessionFromRequest; stub it to a
  // known student rather than minting a real signed cookie.
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "getSessionFromRequest").mockResolvedValue({
    sub: studentId,
    role: "student",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
  const route = await import("@/app/api/learn/ask/route");
  return route.POST(req);
}

async function seedStudent() {
  const students = await import("@/lib/students/store");
  students.upsertRoster([{ studentNo: "001", displayName: "张三" }]);
  return students.findStudentByNumber("001")!;
}

const GOOD_EXPLAIN = JSON.stringify({
  restate: "求最长严格递增子序列的长度",
  topics: ["动态规划"],
  approach: "按以每个位置结尾的最长长度来递推",
  steps: [{ title: "第一步：定义状态", detail: "dp[i] 表示以 i 结尾的长度" }],
  checkYourself: ["数组只有一个元素时结果是多少？"],
  // One real id and one the model invented — the invented one must be dropped.
  relatedKpIds: ["real-kp", "hallucinated-kp"],
  confidence: "high",
  offTopic: false,
});

describe("POST /api/learn/ask", () => {
  it("returns a structured explanation, persists it, and drops invented kp ids", async () => {
    const student = await seedStudent();
    const kp = await import("@/lib/kp/store");
    const { makeKp } = await import("../helpers/make-kp");
    await kp.createKnowledgePoint(makeKp("real-kp"), "published");

    callLLM.mockResolvedValue({ text: GOOD_EXPLAIN });

    const res = await studentRequest(
      {
        action: "new",
        question: "给定一个整数数组，求最长严格递增子序列的长度。",
      },
      student.id,
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.persisted).toBe(true);
    expect(data.turn.payload.restate).toContain("最长严格递增子序列");
    // A link to a knowledge point that doesn't exist would 404 for the
    // student, so unknown ids must never reach the page.
    expect(data.turn.payload.relatedKpIds).toEqual(["real-kp"]);

    const store = await import("@/lib/explain/store");
    const saved = store.getExplainRequest(data.askId)!;
    expect(saved.status).toBe("answered");
    expect(saved.topics).toEqual(["动态规划"]);
  });

  it("does not include the final answer in the first tier", async () => {
    const student = await seedStudent();
    callLLM.mockResolvedValue({ text: GOOD_EXPLAIN });

    const res = await studentRequest(
      { action: "new", question: "q" },
      student.id,
    );
    const data = await res.json();

    // The restraint is server-side: the answer must not be in the payload at
    // all, not merely hidden by the UI.
    expect(Object.keys(data.turn.payload)).not.toContain("answer");
    expect(Object.keys(data.turn.payload)).not.toContain("solution");
  });

  it("records the question even when the model fails", async () => {
    const student = await seedStudent();
    callLLM.mockRejectedValue(new Error("upstream is down"));

    const res = await studentRequest(
      { action: "new", question: "一道很难的题" },
      student.id,
    );
    expect(res.status).toBeGreaterThanOrEqual(400);

    // The question IS the artifact — a model failure must not erase the fact
    // that a student asked, because that is the teacher-facing signal.
    const store = await import("@/lib/explain/store");
    const [saved] = store.listStudentRequests(student.id);
    expect(saved).toMatchObject({ status: "failed", question: "一道很难的题" });
  });

  it("refuses the full solution when the teacher switched it off", async () => {
    const student = await seedStudent();
    callLLM.mockResolvedValue({ text: GOOD_EXPLAIN });
    const first = await (
      await studentRequest({ action: "new", question: "q" }, student.id)
    ).json();

    process.env.EXPLAIN_ALLOW_SOLUTION = "false";
    const res = await studentRequest(
      { action: "solution", askId: first.askId },
      student.id,
    );

    expect(res.status).toBe(409);
  });

  it("rejects a solution request for another student’s question as 404", async () => {
    const student = await seedStudent();
    callLLM.mockResolvedValue({ text: GOOD_EXPLAIN });
    const first = await (
      await studentRequest({ action: "new", question: "q" }, student.id)
    ).json();

    const students = await import("@/lib/students/store");
    students.upsertRoster([{ studentNo: "002", displayName: "李四" }]);
    const other = students.findStudentByNumber("002")!;

    const res = await studentRequest(
      { action: "solution", askId: first.askId },
      other.id,
    );
    // 404 not 403 — never confirm that someone else's id exists.
    expect(res.status).toBe(404);
  });

  it("returns and idempotently reuses a full solution for a legacy question", async () => {
    const student = await seedStudent();
    callLLM
      .mockResolvedValueOnce({ text: GOOD_EXPLAIN })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          solution: "完整推导过程",
          answer: "42",
          commonMistakes: [],
        }),
      });
    const first = await (
      await studentRequest({ action: "new", question: "q" }, student.id)
    ).json();

    const reveal = await studentRequest(
      { action: "solution", askId: first.askId },
      student.id,
    );
    const revealData = await reveal.json();
    expect(reveal.status).toBe(200);
    expect(revealData.turn.payload.answer).toBe("42");

    const retry = await studentRequest(
      { action: "solution", askId: first.askId },
      student.id,
    );
    expect(retry.status).toBe(200);
    expect(callLLM).toHaveBeenCalledTimes(2);
  });

  it("rejects unparseable model output rather than showing garbage", async () => {
    const student = await seedStudent();
    callLLM.mockResolvedValue({ text: "sorry, I cannot help with that" });

    const res = await studentRequest(
      { action: "new", question: "q" },
      student.id,
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
