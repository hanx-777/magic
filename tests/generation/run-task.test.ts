import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";
import type { KnowledgePoint } from "@/lib/kp/types";

/**
 * lib/generation/run-task.ts is the pipeline extracted out of
 * /api/kp/generate/route.ts for P3's task-ification: it now writes its
 * progress to the generation_tasks row instead of returning it in one
 * response. These exercise the runner directly (not through the HTTP route)
 * so the staged-persistence and cancellation behavior — the actual point of
 * task-ifying — is pinned independent of the route's thin wrapping.
 */

const callLLM = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/llm", () => ({ callLLM }));

let tmpDir: string;

function makeKp(id: string): KnowledgePoint {
  return {
    schemaVersion: 1,
    id,
    title: `标题 ${id}`,
    module: "栈与队列",
    difficulty: 2,
    prerequisites: [],
    status: "draft",
    studentLecture: { scenes: [] },
    teacherLecture: { scenes: [] },
    explanation: [{ kind: "prose", id: "b1", markdown: "正文" }],
    conceptCheck: [],
    exercise: {
      type: "code",
      language: "python",
      description: "描述",
      starterCode: "pass",
      testCases: [{ id: "c1", input: "1", expected: "1" }],
      hints: [],
      solution: "pass",
    },
    teacherNotes: { misconceptions: [], suggestions: [] },
  } as KnowledgePoint;
}

const slideScene = (id: string) => ({
  id,
  title: "第一页",
  type: "slide",
  elements: [
    {
      kind: "text",
      id: `${id}-el`,
      left: 0,
      top: 0,
      width: 100,
      height: 20,
      html: "<p>hi</p>",
    },
  ],
  actions: [{ type: "speech", text: "讲一下" }],
});

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-run-task-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  callLLM.mockReset();
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  vi.restoreAllMocks();
});

/** Routes each callLLM call to a per-stage response by its `source` label. */
function stubCallLLMBySource(responses: Record<string, string>) {
  callLLM.mockImplementation(async (_params: unknown, source: string) => {
    const text = responses[source];
    if (text === undefined)
      throw new Error(`Unexpected callLLM source in test: ${source}`);
    return { text };
  });
}

describe("runGenerationTask", () => {
  it("completes with a full knowledge point including lecture decks on success", async () => {
    stubCallLLMBySource({
      "kp-author": JSON.stringify(makeKp("stack-queue")),
      "student-lecture": JSON.stringify({ scenes: [slideScene("s1")] }),
      "teacher-lecture": JSON.stringify({ scenes: [slideScene("t1")] }),
    });

    const { runGenerationTask } = await import("@/lib/generation/run-task");
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "两个栈实现队列" });

    await runGenerationTask({
      taskId: task.id,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: {} as any,
      topic: "两个栈实现队列",
    });

    const done = store.getGenerationTask(task.id);
    expect(done?.status).toBe("succeeded");
    expect(done?.stage).toBe("done");
    expect(done?.result?.knowledgePoint.studentLecture.scenes).toHaveLength(1);
    expect(done?.result?.knowledgePoint.teacherLecture.scenes).toHaveLength(1);
  });

  it("saves the partial result as soon as kp-author succeeds, before the lecture-decks stage", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });
    let partialSeenDuringLectureStage: unknown;

    callLLM.mockImplementation(async (_params: unknown, source: string) => {
      if (source === "kp-author")
        return { text: JSON.stringify(makeKp("stack-queue")) };
      // By the time the lecture-deck calls run, the partial result must
      // already be visible to a concurrent poller.
      partialSeenDuringLectureStage ??= store.getGenerationTask(
        task.id,
      )?.partialResult;
      return { text: JSON.stringify({ scenes: [slideScene("s1")] }) };
    });

    const { runGenerationTask } = await import("@/lib/generation/run-task");
    await runGenerationTask({
      taskId: task.id,
      model: {} as never,
      topic: "t",
    });

    expect(partialSeenDuringLectureStage).toMatchObject({ id: "stack-queue" });
  });

  it("fails the task when kp-author output does not match the schema, without touching lecture generation", async () => {
    stubCallLLMBySource({ "kp-author": "not json at all {{{" });

    const { runGenerationTask } = await import("@/lib/generation/run-task");
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });

    await runGenerationTask({
      taskId: task.id,
      model: {} as never,
      topic: "t",
    });

    const done = store.getGenerationTask(task.id);
    expect(done?.status).toBe("failed");
    expect(done?.error).toBeTruthy();
    // callLLM itself is mocked wholesale here (its own retry-with-feedback
    // loop is pinned separately in tests/ai/llm-retry.test.ts), so this is
    // just confirming the lecture-deck stage was never reached.
    expect(callLLM).toHaveBeenCalledTimes(1);
  });

  it("keeps generated drafts while removing unknown taxonomy candidates before preview", async () => {
    const kp = {
      ...makeKp("taxonomy-candidate"),
      conceptIds: ["two-stack-queue", "not-real"],
      conceptCheck: [
        {
          id: "q1",
          type: "single" as const,
          question: "队列顺序是什么？",
          options: [
            { label: "A", value: "fifo" },
            { label: "B", value: "lifo" },
          ],
          answer: ["fifo"],
          assessmentTags: [
            {
              conceptId: "queue-fifo",
              weight: 0.5,
              evidenceType: "comprehension",
              expectedDifficulty: 2,
            },
            {
              conceptId: "not-real",
              weight: 0.5,
              evidenceType: "application",
              expectedDifficulty: 2,
            },
          ],
        },
      ],
      exercise: {
        ...makeKp("taxonomy-candidate").exercise,
        assessmentTags: [
          {
            conceptId: "two-stack-queue",
            weight: 0.7,
            evidenceType: "application",
            expectedDifficulty: 3,
          },
          {
            conceptId: "not-real",
            weight: 0.3,
            evidenceType: "debugging",
            expectedDifficulty: 3,
          },
        ],
      },
    };
    stubCallLLMBySource({
      "kp-author": JSON.stringify(kp),
      "student-lecture": JSON.stringify({ scenes: [slideScene("s1")] }),
      "teacher-lecture": JSON.stringify({ scenes: [slideScene("t1")] }),
    });

    const { runGenerationTask } = await import("@/lib/generation/run-task");
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "两个栈实现队列" });

    await runGenerationTask({
      taskId: task.id,
      model: {} as never,
      topic: "两个栈实现队列",
    });

    const draft = store.getGenerationTask(task.id)?.result?.knowledgePoint;
    expect(draft?.conceptIds).toEqual(["two-stack-queue"]);
    expect(draft?.conceptCheck[0]?.assessmentTags).toEqual([]);
    expect(draft?.exercise.assessmentTags).toEqual([]);
  });

  it("a cancel requested mid-run leaves the task cancelled instead of overwriting it with the eventual result", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });

    // Simulates a cancel arriving while kp-author's call is in flight: the
    // call still resolves normally (this stub doesn't abort), but the
    // runner's isCancelled() checkpoint right after must catch it and never
    // start the lecture-decks stage.
    callLLM.mockImplementation(async (_p: unknown, source: string) => {
      if (source === "kp-author") {
        store.requestCancel(task.id);
        return { text: JSON.stringify(makeKp("t")) };
      }
      throw new Error(
        `Lecture generation must not run after a cancel (source: ${source})`,
      );
    });

    const { runGenerationTask } = await import("@/lib/generation/run-task");
    await runGenerationTask({
      taskId: task.id,
      model: {} as never,
      topic: "t",
    });

    const done = store.getGenerationTask(task.id);
    expect(done?.status).toBe("cancelled");
  });
});
