import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const callLLM = vi.hoisted(() => vi.fn());
const runStudioAnalysis = vi.hoisted(() => vi.fn(async () => undefined));
const after = vi.hoisted(() =>
  vi.fn((callback: () => unknown) => void callback()),
);
vi.mock("@/lib/ai/llm", () => ({ callLLM }));
vi.mock("@/lib/explain/studio-analysis", () => ({ runStudioAnalysis }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after,
}));
vi.mock("@/lib/server/resolve-model", () => ({
  resolveModelFromRequest: vi.fn(async () => ({
    model: {},
    modelString: "stub:stub",
  })),
}));

let tmpDir: string;

beforeEach(async () => {
  vi.restoreAllMocks();
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-studio-route-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  process.env.MAGIC_CONTENT_DIR = path.join(tmpDir, "content");
  fs.mkdirSync(process.env.MAGIC_CONTENT_DIR);
  process.env.TEACHER_CODE = "teacher";
  process.env.CLASS_CODE = "class";
  callLLM.mockReset();
  runStudioAnalysis.mockClear();
  after.mockClear();
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
  delete process.env.TEACHER_CODE;
  delete process.env.CLASS_CODE;
});

async function seedStudent(no = "001") {
  const students = await import("@/lib/students/store");
  students.upsertRoster([{ studentNo: no, displayName: `学生${no}` }]);
  return students.findStudentByNumber(no)!;
}

async function mockStudentSession(studentId: string) {
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "getSessionFromRequest").mockResolvedValue({
    sub: studentId,
    role: "student",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
}

describe("studio ask routes", () => {
  it("creates a persisted studio session and starts analysis asynchronously", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");
    const request = new NextRequest("http://localhost/api/learn/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-model": "stub:stub" },
      body: JSON.stringify({
        action: "new",
        mode: "studio",
        question: "写一个二分查找函数",
        initialCode: "def search(nums, target):\n    pass",
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(202);
    expect(data).toMatchObject({
      success: true,
      mode: "studio",
      status: "pending",
    });
    expect(runStudioAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: data.askId }),
    );
    expect(after).toHaveBeenCalledOnce();
    const store = await import("@/lib/explain/studio-store");
    expect(store.getStudioSession(data.askId)?.initialCode).toContain(
      "def search",
    );
  });

  it("returns the same session without duplicate analysis for a retried client id", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");
    const makeRequest = () =>
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "new",
          mode: "studio",
          question: "实现队列",
          clientId: "stable-form-id",
        }),
      });

    const first = await POST(makeRequest());
    const firstData = await first.json();
    const second = await POST(makeRequest());
    const secondData = await second.json();

    expect(second.status).toBe(202);
    expect(secondData.askId).toBe(firstData.askId);
    expect(runStudioAnalysis).toHaveBeenCalledTimes(1);
  });

  it("records events idempotently and restores only public plan data for the owner", async () => {
    const owner = await seedStudent("001");
    await mockStudentSession(owner.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: owner.id,
      question: "q",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "concept",
      title: "概念",
      normalizedQuestion: "q",
      missingInformation: [],
      concepts: ["概念"],
      hints: ["h1", "h2", "h3"],
      relatedKpIds: [],
      confidence: "high",
      offTopic: false,
      steps: [
        { id: "check", type: "checkpoint", title: "检查", prompt: "为什么？" },
        { id: "review", type: "review", title: "回顾", prompts: ["总结"] },
      ],
    });
    const { NextRequest } = await import("next/server");
    const eventsRoute =
      await import("@/app/api/learn/ask/[askId]/events/route");

    for (let index = 0; index < 2; index++) {
      const response = await eventsRoute.POST(
        new NextRequest(`http://localhost/api/learn/ask/${session.id}/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "checkpoint_completed",
            payload: { stepId: "check", answer: "6" },
            clientId: "checkpoint-1",
          }),
        }),
        { params: Promise.resolve({ askId: session.id }) },
      );
      expect(response.status).toBe(200);
    }
    expect(store.listLearningEvents(session.id)).toHaveLength(1);

    const { GET } = await import("@/app/api/learn/ask/route");
    const restored = await GET(
      new NextRequest(
        `http://localhost/api/learn/ask?askId=${encodeURIComponent(session.id)}`,
      ),
    );
    const restoredData = await restored.json();
    expect(restored.status).toBe(200);
    expect(restoredData.request.artifacts.plan).toMatchObject({
      hintCount: 3,
      revealedHints: [],
    });
    expect(restoredData.request.artifacts.plan.hints).toBeUndefined();

    const other = await seedStudent("002");
    await mockStudentSession(other.id);
    const denied = await eventsRoute.POST(
      new NextRequest(`http://localhost/api/learn/ask/${session.id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "hint_revealed", payload: { level: 1 } }),
      }),
      { params: Promise.resolve({ askId: session.id }) },
    );
    expect(denied.status).toBe(404);
  });

  it("rejects oversized event payloads and server-only solution events", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    const { NextRequest } = await import("next/server");
    const eventsRoute =
      await import("@/app/api/learn/ask/[askId]/events/route");

    for (const body of [
      { type: "checkpoint_completed", payload: { answer: "x".repeat(70000) } },
      { type: "solution_revealed", payload: {} },
      { type: "validation_passed", payload: { stepId: "review" } },
    ]) {
      const response = await eventsRoute.POST(
        new NextRequest(`http://localhost/api/learn/ask/${session.id}/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ askId: session.id }) },
      );
      expect(response.status).toBe(400);
    }
  });

  it("validates event step types and derives code validation on the server", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "programming",
      title: "队列",
      normalizedQuestion: "实现队列",
      missingInformation: [],
      concepts: ["队列"],
      hints: ["h1", "h2", "h3"],
      relatedKpIds: [],
      confidence: "high",
      offTopic: false,
      steps: [
        {
          id: "explain",
          type: "explanation",
          title: "题意",
          markdown: "先读题",
        },
        {
          id: "check",
          type: "checkpoint",
          title: "检查",
          prompt: "队列顺序？",
        },
        {
          id: "run",
          type: "codeRunner",
          title: "运行",
          description: "实现",
          starterCode: "def solve():\n    pass",
          testCases: [
            { id: "a", input: "print(solve())", expected: "1" },
            { id: "b", input: "print(solve())", expected: "2", isHidden: true },
          ],
        },
        { id: "review", type: "review", title: "回顾", prompts: ["为什么？"] },
      ],
    });
    store.setStudioStatus(session.id, "ready", "programming");
    const { NextRequest } = await import("next/server");
    const eventsRoute =
      await import("@/app/api/learn/ask/[askId]/events/route");
    const post = (body: unknown) =>
      eventsRoute.POST(
        new NextRequest(`http://localhost/api/learn/ask/${session.id}/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ askId: session.id }) },
      );

    expect(
      (await post({ type: "trace_completed", payload: { stepId: "missing" } }))
        .status,
    ).toBe(400);
    expect(
      (
        await post({
          type: "checkpoint_completed",
          payload: { stepId: "check" },
        })
      ).status,
    ).toBe(400);
    const forged = await post({
      type: "code_run",
      payload: {
        stepId: "run",
        verdict: "AC",
        code: "def solve(): return 1",
        passedCases: 1,
        totalCases: 1,
      },
    });
    const forgedData = await forged.json();
    expect(forged.status).toBe(200);
    expect(forgedData.validationEvent).toBeNull();

    expect(
      store.listLearningEvents(session.id).map((event) => event.type),
    ).toEqual(["code_run"]);
    const updated = store.getStudioSession(session.id);
    expect(updated?.independentPassedAt).toBeNull();
    expect(updated?.localPassedAt).not.toBeNull();
  });

  it("unlocks hints only through the dedicated sequential hints endpoint", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "concept",
      title: "概念",
      normalizedQuestion: "q",
      missingInformation: [],
      concepts: ["概念"],
      hints: ["先想定义", "再想反例", "最后写完整表述"],
      relatedKpIds: [],
      confidence: "high",
      offTopic: false,
      steps: [
        { id: "check", type: "checkpoint", title: "检查", prompt: "为什么？" },
        { id: "review", type: "review", title: "回顾", prompts: ["总结"] },
      ],
    });
    const { NextRequest } = await import("next/server");
    const eventsRoute =
      await import("@/app/api/learn/ask/[askId]/events/route");
    const rejected = await eventsRoute.POST(
      new NextRequest(`http://localhost/api/learn/ask/${session.id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "hint_revealed",
          payload: { level: 3 },
          clientId: "direct-hint",
        }),
      }),
      { params: Promise.resolve({ askId: session.id }) },
    );
    expect(rejected.status).toBe(400);

    const hintsRoute = await import("@/app/api/learn/ask/[askId]/hints/route");
    const unlock = (clientId: string) =>
      hintsRoute.POST(
        new NextRequest(`http://localhost/api/learn/ask/${session.id}/hints`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientId }),
        }),
        { params: Promise.resolve({ askId: session.id }) },
      );

    const first = await unlock("hint-1");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      success: true,
      level: 1,
      hint: "先想定义",
    });
    const duplicate = await unlock("hint-1");
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ level: 1 });
    const second = await unlock("hint-2");
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({
      level: 2,
      hint: "再想反例",
    });

    const { GET } = await import("@/app/api/learn/ask/route");
    const restored = await GET(
      new NextRequest(
        `http://localhost/api/learn/ask?askId=${encodeURIComponent(session.id)}`,
      ),
    );
    const restoredData = await restored.json();
    expect(restoredData.request.artifacts.plan).toMatchObject({
      hintCount: 3,
      revealedHints: ["先想定义", "再想反例"],
    });
  });

  it("enforces an attempt before revealing a studio solution", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "反转链表",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "concept",
      title: "反转链表",
      normalizedQuestion: "反转链表",
      missingInformation: [],
      concepts: ["链表"],
      hints: ["h1", "h2", "h3"],
      relatedKpIds: [],
      confidence: "high",
      offTopic: false,
      steps: [
        {
          id: "check",
          type: "checkpoint",
          title: "检查",
          prompt: "如何移动指针？",
        },
        { id: "review", type: "review", title: "回顾", prompts: ["总结"] },
      ],
    });
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");

    const makeRequest = () =>
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "solution", askId: session.id }),
      });

    const locked = await POST(makeRequest());
    expect(locked.status).toBe(409);

    store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "checkpoint_completed",
      payload: { stepId: "explain" },
    });
    expect((await POST(makeRequest())).status).toBe(409);

    store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "checkpoint_completed",
      payload: { stepId: "forged" },
    });
    expect((await POST(makeRequest())).status).toBe(409);

    store.recordLearningEvent({
      requestId: session.id,
      studentId: student.id,
      type: "checkpoint_completed",
      payload: { stepId: "check" },
    });
    callLLM.mockResolvedValue({
      text: JSON.stringify({
        solution: "完整过程",
        answer: "head",
        commonMistakes: [],
      }),
    });

    const revealed = await POST(makeRequest());
    expect(revealed.status).toBe(200);
    expect(
      store.getStudioSession(session.id)?.solutionRevealedAt,
    ).not.toBeNull();
  });

  it("retries analysis in the existing owner session", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    store.setStudioStatus(session.id, "failed");
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");
    runStudioAnalysis.mockClear();

    const response = await POST(
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-model": "vision:model",
        },
        body: JSON.stringify({ action: "retry", askId: session.id }),
      }),
    );

    expect(response.status).toBe(202);
    expect(runStudioAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: session.id }),
    );
  });

  it("does not start a second analysis while the current generation is active", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    store.beginStudioAnalysis(session.id);
    store.markStudioAnalyzing(session.id, 1);
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");
    runStudioAnalysis.mockClear();

    const response = await POST(
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry", askId: session.id }),
      }),
    );

    expect(response.status).toBe(409);
    expect(runStudioAnalysis).not.toHaveBeenCalled();
  });

  it("persists missing information supplements and reanalyzes the same session", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "根据图中的网络拓扑计算时延",
    });
    store.saveStudioArtifact(session.id, "plan", {
      schemaVersion: 1,
      problemKind: "concept",
      title: "网络时延",
      normalizedQuestion: "计算网络时延",
      missingInformation: ["链路带宽", "数据大小"],
      concepts: ["传输时延"],
      hints: ["h1", "h2", "h3"],
      relatedKpIds: [],
      confidence: "low",
      offTopic: false,
      steps: [
        {
          id: "check",
          type: "checkpoint",
          title: "检查",
          prompt: "还缺什么？",
        },
        { id: "review", type: "review", title: "回顾", prompts: ["总结"] },
      ],
    });
    store.setStudioStatus(session.id, "ready");
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");

    const response = await POST(
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "supplement",
          askId: session.id,
          supplement: "链路带宽为 100Mbps，数据大小为 10MB。",
        }),
      }),
    );

    expect(response.status).toBe(202);
    expect(response.headers.get("content-type")).toContain("application/json");
    const restored = store.getStudioSession(session.id)!;
    expect(restored.studioStatus).toBe("pending");
    expect(restored.artifacts.intake).toMatchObject({
      supplements: ["链路带宽为 100Mbps，数据大小为 10MB。"],
    });
    expect(runStudioAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: session.id }),
    );
  });

  it("persists workspace code, answers, active step, and the latest run", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "q",
    });
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/learn/ask/route");

    const response = await POST(
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "progress",
          askId: session.id,
          workspaceState: {
            activeStepId: "runner",
            code: "print(1)",
            answers: { check: "FIFO" },
            latestRun: { verdict: "AC", cases: [], totalMs: 12 },
          },
          analysisGeneration: 0,
          workspaceRevision: 0,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(store.getStudioSession(session.id)?.workspaceState).toMatchObject({
      activeStepId: "runner",
      code: "print(1)",
      answers: { check: "FIFO" },
      latestRun: { verdict: "AC" },
    });
    expect(store.getStudioSession(session.id)?.workspaceRevision).toBe(1);

    const stale = await POST(
      new NextRequest("http://localhost/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "progress",
          askId: session.id,
          workspaceState: {
            activeStepId: "old",
            code: "print(0)",
            answers: {},
            latestRun: null,
          },
          analysisGeneration: 0,
          workspaceRevision: 0,
        }),
      }),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      currentWorkspaceRevision: 1,
    });
    expect(store.getStudioSession(session.id)?.workspaceState?.code).toBe(
      "print(1)",
    );
  });
});
