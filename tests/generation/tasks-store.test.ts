import { describe, expect, it, beforeEach, afterEach } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";
import type { KnowledgePoint } from "@/lib/kp/types";

let tmpDir: string;

function makeKp(id: string): KnowledgePoint {
  return {
    schemaVersion: 1,
    id,
    title: `标题 ${id}`,
    module: "栈与队列",
    difficulty: 2,
    prerequisites: [],
    conceptIds: ["two-stack-queue"],
    status: "draft",
    studentLecture: { scenes: [] },
    teacherLecture: { scenes: [] },
    explanation: [{ kind: "prose", id: "b1", markdown: "正文" }],
    conceptCheck: [
      {
        id: "q1",
        type: "single",
        question: "队列顺序是什么？",
        options: [
          { label: "A", value: "fifo" },
          { label: "B", value: "lifo" },
        ],
        answer: ["fifo"],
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
      description: "描述",
      starterCode: "pass",
      testCases: [{ id: "c1", input: "1", expected: "1" }],
      hints: [],
      solution: "pass",
      assessmentTags: [
        {
          conceptId: "two-stack-queue",
          weight: 1,
          evidenceType: "application",
          expectedDifficulty: 3,
        },
      ],
    },
    teacherNotes: { misconceptions: [], suggestions: [] },
  } as KnowledgePoint;
}

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-gen-tasks-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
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

describe("generation tasks store", () => {
  it("creates a pending task at the kp-author stage", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "两个栈实现队列" });
    expect(task).toMatchObject({
      status: "pending",
      stage: "kp-author",
      topic: "两个栈实现队列",
    });
    expect(store.getGenerationTask(task.id)).toMatchObject({
      status: "pending",
    });
  });

  it("lists recent generation tasks newest first", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const older = store.createGenerationTask({ topic: "旧任务" });
    const newer = store.createGenerationTask({ topic: "新任务" });

    expect(store.listRecentGenerationTasks(2).map((task) => task.id)).toEqual([
      newer.id,
      older.id,
    ]);
  });

  it("lists only actionable dashboard tasks after filtering terminal noise", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const kpStore = await import("@/lib/kp/store");

    const cancelled = store.createGenerationTask({ topic: "已取消" });
    store.requestCancel(cancelled.id);

    const persisted = store.createGenerationTask({ topic: "已落库成功" });
    const persistedKp = makeKp("persisted-task-kp");
    store.completeGenerationTask(persisted.id, {
      knowledgePoint: persistedKp,
      idRenamed: false,
      baseId: persistedKp.id,
    });
    await kpStore.createKnowledgePoint(persistedKp, "published");

    const recoverable = store.createGenerationTask({ topic: "可恢复成功草稿" });
    store.completeGenerationTask(recoverable.id, {
      knowledgePoint: makeKp("recoverable-task-kp"),
      idRenamed: false,
      baseId: "recoverable-task-kp",
    });

    const failed = store.createGenerationTask({ topic: "失败任务" });
    store.failGenerationTask(failed.id, "boom");

    const running = store.createGenerationTask({ topic: "进行中任务" });
    store.markRunning(running.id, "lecture-decks");

    expect(
      store.listDashboardGenerationTasks(5).map((task) => task.id),
    ).toEqual([running.id, failed.id, recoverable.id]);
  });

  it("applies the dashboard task limit after filtering", async () => {
    const store = await import("@/lib/generation/tasks-store");

    const cancelled = Array.from({ length: 5 }, (_, index) =>
      store.createGenerationTask({ topic: `取消噪声 ${index}` }),
    );
    for (const task of cancelled) store.requestCancel(task.id);

    const olderFailed = store.createGenerationTask({ topic: "较早失败" });
    store.failGenerationTask(olderFailed.id, "boom");
    const newerRunning = store.createGenerationTask({ topic: "较新进行中" });
    store.markRunning(newerRunning.id, "kp-author");

    expect(
      store.listDashboardGenerationTasks(1).map((task) => task.id),
    ).toEqual([newerRunning.id]);
  });

  it("advances stage/status through markRunning, savePartialResult, and completeGenerationTask", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });

    store.markRunning(task.id, "kp-author");
    expect(store.getGenerationTask(task.id)).toMatchObject({
      status: "running",
      stage: "kp-author",
    });

    const kp = makeKp("t");
    store.savePartialResult(task.id, kp);
    expect(store.getGenerationTask(task.id)?.partialResult).toMatchObject({
      id: "t",
    });

    store.markRunning(task.id, "lecture-decks");
    expect(store.getGenerationTask(task.id)).toMatchObject({
      status: "running",
      stage: "lecture-decks",
    });

    store.completeGenerationTask(task.id, {
      knowledgePoint: kp,
      idRenamed: false,
      baseId: "t",
    });
    const done = store.getGenerationTask(task.id);
    expect(done).toMatchObject({ status: "succeeded", stage: "done" });
    expect(done?.result?.knowledgePoint.id).toBe("t");
  });

  it("failGenerationTask records the error and status", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });
    store.failGenerationTask(task.id, "boom");
    expect(store.getGenerationTask(task.id)).toMatchObject({
      status: "failed",
      error: "boom",
    });
  });

  it("requestCancel only takes effect on a non-terminal task", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });

    expect(store.requestCancel(task.id)).toBe(true);
    expect(store.getGenerationTask(task.id)?.status).toBe("cancelled");
    expect(store.isCancelled(task.id)).toBe(true);

    // Already cancelled — a second cancel is a no-op, not a re-cancel.
    expect(store.requestCancel(task.id)).toBe(false);
  });

  it("a completion/failure after cancel does not resurrect the task", async () => {
    // The teacher asked to stop; a result that arrives a beat later (the
    // in-flight call had already returned before the AbortSignal reached it)
    // must not silently un-cancel the task.
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });
    store.requestCancel(task.id);

    store.completeGenerationTask(task.id, {
      knowledgePoint: makeKp("t"),
      idRenamed: false,
      baseId: "t",
    });
    expect(store.getGenerationTask(task.id)?.status).toBe("cancelled");

    store.failGenerationTask(task.id, "late error");
    expect(store.getGenerationTask(task.id)?.status).toBe("cancelled");
  });

  it("requestCancel on an already-succeeded task is a no-op", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const task = store.createGenerationTask({ topic: "t" });
    store.completeGenerationTask(task.id, {
      knowledgePoint: makeKp("t"),
      idRenamed: false,
      baseId: "t",
    });

    expect(store.requestCancel(task.id)).toBe(false);
    expect(store.getGenerationTask(task.id)?.status).toBe("succeeded");
  });
});

describe("isGenerationTaskStale", () => {
  it("is not stale immediately after being touched", async () => {
    const store = await import("@/lib/generation/tasks-store");
    expect(
      store.isGenerationTaskStale({ status: "running", updatedAt: Date.now() }),
    ).toBe(false);
    expect(
      store.isGenerationTaskStale({ status: "pending", updatedAt: Date.now() }),
    ).toBe(false);
  });

  it("is stale once a pending/running task has not moved past the threshold", async () => {
    const store = await import("@/lib/generation/tasks-store");
    const longAgo = Date.now() - store.GENERATION_STALE_MS - 1000;
    expect(
      store.isGenerationTaskStale({ status: "running", updatedAt: longAgo }),
    ).toBe(true);
    expect(
      store.isGenerationTaskStale({ status: "pending", updatedAt: longAgo }),
    ).toBe(true);
  });

  it("a terminal task is never stale, no matter how old", async () => {
    // A process restart orphans pending/running rows — a task that already
    // reached a real conclusion isn't "stuck", it's just old.
    const store = await import("@/lib/generation/tasks-store");
    const longAgo = Date.now() - store.GENERATION_STALE_MS * 10;
    expect(
      store.isGenerationTaskStale({ status: "succeeded", updatedAt: longAgo }),
    ).toBe(false);
    expect(
      store.isGenerationTaskStale({ status: "failed", updatedAt: longAgo }),
    ).toBe(false);
    expect(
      store.isGenerationTaskStale({ status: "cancelled", updatedAt: longAgo }),
    ).toBe(false);
  });
});
