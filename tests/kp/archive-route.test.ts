import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-kp-archive-"));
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
  vi.restoreAllMocks();
});

async function teacherArchive(body: unknown) {
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost/api/kp/archive", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "requireRole").mockResolvedValue({
    sub: "teacher",
    role: "teacher",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
  const route = await import("@/app/api/kp/archive/route");
  return route.PATCH(req);
}

describe("/api/kp/archive", () => {
  it("archives a point so it stops being addressable", async () => {
    const store = await import("@/lib/kp/store");
    await store.createKnowledgePoint(makeKp("point-a"), "published");

    const res = await teacherArchive({ id: "point-a", action: "archive" });
    expect(res.status).toBe(200);
    expect(await store.getKnowledgePoint("point-a")).toBeNull();
    expect((await store.getKnowledgePointMeta("point-a"))?.status).toBe(
      "archived",
    );
  });

  it("restores an archived point back to draft", async () => {
    const store = await import("@/lib/kp/store");
    await store.createKnowledgePoint(makeKp("point-b"), "published");
    await store.archiveKnowledgePoint("point-b");

    const res = await teacherArchive({ id: "point-b", action: "restore" });
    expect(res.status).toBe(200);
    expect((await store.getKnowledgePointMeta("point-b"))?.status).toBe(
      "draft",
    );
  });

  it("404s archiving an id that does not exist", async () => {
    const res = await teacherArchive({
      id: "no-such-point",
      action: "archive",
    });
    expect(res.status).toBe(404);
  });

  it("rejects a non-teacher session", async () => {
    const server = await import("@/lib/auth/server");
    vi.spyOn(server, "requireRole").mockResolvedValue(null);
    const { NextRequest } = await import("next/server");
    const req = new NextRequest("http://localhost/api/kp/archive", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "point-a", action: "archive" }),
    });
    const route = await import("@/app/api/kp/archive/route");
    const res = await route.PATCH(req);
    expect(res.status).toBe(403);
  });
});
