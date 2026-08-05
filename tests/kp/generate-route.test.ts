import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";
import type { KnowledgePoint } from "@/lib/kp/types";

/**
 * P2's id-collision check: before this, /api/kp/generate would hand back
 * whatever id the model (or slugify(topic)) proposed with no existence
 * check, and the old publish route silently upserted — so regenerating the
 * same topic, or two different topics translating to the same slug, would
 * quietly overwrite an unrelated existing knowledge point with no warning.
 * Now /api/kp/publish does a real INSERT for new content, so an unresolved
 * collision would instead surface as a 409 mid-edit; this pins that
 * generate resolves it to a free id up front and says so in the response.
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

function makeKp(
  id: string,
  overrides: Partial<KnowledgePoint> = {},
): KnowledgePoint {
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
    ...overrides,
  } as KnowledgePoint;
}

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-kp-generate-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  process.env.MAGIC_CONTENT_DIR = path.join(tmpDir, "content");
  fs.mkdirSync(process.env.MAGIC_CONTENT_DIR);
  callLLM.mockReset();
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
  vi.restoreAllMocks();
});

async function mockTeacherSession() {
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "requireRole").mockResolvedValue({
    sub: "teacher",
    role: "teacher",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
}

/**
 * POST is task-ified (P3): it returns a taskId immediately and the pipeline
 * runs in an un-awaited background promise. The mocked callLLM resolves
 * near-instantly, but the task still finishes asynchronously relative to
 * this call — poll GET the same way /teach's client does, rather than
 * asserting on POST's own (now minimal) response body.
 */
async function generateAndAwaitTask(
  body: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  await mockTeacherSession();
  const { NextRequest } = await import("next/server");
  const postReq = new NextRequest("http://localhost/api/kp/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const route = await import("@/app/api/kp/generate/route");
  const postRes = await route.POST(postReq);
  expect(postRes.status).toBe(200);
  const { taskId } = await postRes.json();
  expect(typeof taskId).toBe("string");

  for (let i = 0; i < 50; i++) {
    const getReq = new NextRequest(
      `http://localhost/api/kp/generate?taskId=${taskId}`,
    );
    const getRes = await route.GET(getReq);
    const data = await getRes.json();
    if (data.status !== "pending" && data.status !== "running") {
      return { status: getRes.status, data };
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(
    "Task never left pending/running — is the background promise actually resolving?",
  );
}

describe("/api/kp/generate id collision", () => {
  it("keeps the model-proposed id when it is free", async () => {
    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp("fresh-topic")) });

    const { data } = await generateAndAwaitTask({ topic: "一个全新的话题" });
    expect(data.status).toBe("succeeded");
    expect((data.knowledgePoint as KnowledgePoint).id).toBe("fresh-topic");
    expect(data.idRenamed).toBe(false);
  });

  it("disambiguates when the model-proposed id already exists", async () => {
    const store = await import("@/lib/kp/store");
    await store.createKnowledgePoint(makeKp("stack-queue"), "published");

    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp("stack-queue")) });

    const { data } = await generateAndAwaitTask({ topic: "两个栈实现队列" });
    expect(data.status).toBe("succeeded");
    expect(data.idRenamed).toBe(true);
    expect(data.baseId).toBe("stack-queue");
    expect((data.knowledgePoint as KnowledgePoint).id).toBe("stack-queue-2");
  });

  it("keeps disambiguating past the second collision", async () => {
    const store = await import("@/lib/kp/store");
    await store.createKnowledgePoint(makeKp("stack-queue"), "published");
    await store.createKnowledgePoint(makeKp("stack-queue-2"), "draft");

    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp("stack-queue")) });

    const { data } = await generateAndAwaitTask({ topic: "两个栈实现队列" });
    expect((data.knowledgePoint as KnowledgePoint).id).toBe("stack-queue-3");
  });

  it("treats an archived id as still taken", async () => {
    // archiveKnowledgePoint is a soft delete — the id must stay reserved so a
    // regenerate doesn't collide with (and can't resurrect) archived content.
    const store = await import("@/lib/kp/store");
    await store.createKnowledgePoint(makeKp("old-topic"), "published");
    await store.archiveKnowledgePoint("old-topic");

    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp("old-topic")) });

    const { data } = await generateAndAwaitTask({ topic: "旧话题" });
    expect(data.idRenamed).toBe(true);
    expect((data.knowledgePoint as KnowledgePoint).id).toBe("old-topic-2");
  });
});
