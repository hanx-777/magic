import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";
import type { KnowledgePoint } from "@/lib/kp/types";

/**
 * P2 split /api/kp/publish into create (no expectedVersion) and update
 * (expectedVersion present), replacing the old silent version-less upsert —
 * see lib/kp/store.ts's publishKnowledgePoint doc comment. These pin the
 * three outcomes a teacher can hit: first publish, a version-checked re-edit,
 * and a stale re-edit losing to a concurrent change (409, not a silent
 * overwrite or a 500). Also pins that a hand-edited slide-text draft gets
 * re-sanitized before it is persisted (lib/lecture/sanitize.ts).
 */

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

function unmappedKp(id: string): KnowledgePoint {
  const kp = makeKp(id);
  delete kp.conceptIds;
  kp.conceptCheck = [];
  delete kp.exercise.assessmentTags;
  return kp;
}

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-kp-publish-"));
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

async function teacherPublish(body: unknown) {
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost/api/kp/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // requireRole (not getSessionFromRequest) is what the route calls directly
  // — spying the function the route actually imports and invokes, rather
  // than one it calls internally, is what makes the mock reliably intercept.
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "requireRole").mockResolvedValue({
    sub: "teacher",
    role: "teacher",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
  const route = await import("@/app/api/kp/publish/route");
  return route.POST(req);
}

describe("/api/kp/publish", () => {
  it("creates a brand-new point when expectedVersion is absent", async () => {
    const res = await teacherPublish(makeKp("alpha-point"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({
      success: true,
      id: "alpha-point",
      version: 1,
    });

    const store = await import("@/lib/kp/store");
    const meta = await store.getKnowledgePointMeta("alpha-point");
    expect(meta).toMatchObject({ status: "published", version: 1 });
  });

  it("409s instead of silently overwriting when the id already exists and no expectedVersion is sent", async () => {
    await teacherPublish(makeKp("beta-point", { title: "第一次" }));
    const res = await teacherPublish(makeKp("beta-point", { title: "第二次" }));
    expect(res.status).toBe(409);

    const store = await import("@/lib/kp/store");
    expect((await store.getKnowledgePoint("beta-point"))?.title).toBe("第一次");
  });

  it("updates an existing point when expectedVersion matches", async () => {
    await teacherPublish(makeKp("gamma-point", { title: "第一次" }));
    const res = await teacherPublish({
      ...makeKp("gamma-point", { title: "第二次" }),
      expectedVersion: 1,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({
      success: true,
      id: "gamma-point",
      version: 2,
    });

    const store = await import("@/lib/kp/store");
    expect((await store.getKnowledgePoint("gamma-point"))?.title).toBe(
      "第二次",
    );
  });

  it("409s on a stale expectedVersion instead of clobbering a concurrent edit", async () => {
    await teacherPublish(makeKp("delta-point", { title: "第一次" }));
    // Teacher A saves (version becomes 2)...
    await teacherPublish({
      ...makeKp("delta-point", { title: "教师A" }),
      expectedVersion: 1,
    });
    // ...teacher B, who loaded version 1 before A saved, tries to save too.
    const res = await teacherPublish({
      ...makeKp("delta-point", { title: "教师B" }),
      expectedVersion: 1,
    });
    expect(res.status).toBe(409);

    const store = await import("@/lib/kp/store");
    expect((await store.getKnowledgePoint("delta-point"))?.title).toBe("教师A");
  });

  it("re-sanitizes hand-edited slide text before persisting it", async () => {
    const withUnsafeSlide = makeKp("epsilon-point", {
      studentLecture: {
        scenes: [
          {
            id: "s1",
            stageId: "epsilon-point",
            title: "第一页",
            order: 0,
            type: "slide",
            content: {
              type: "slide",
              canvas: {
                id: "s1-canvas",
                viewportSize: 1000,
                viewportRatio: 0.5625,
                theme: {
                  backgroundColor: "#fff",
                  themeColors: [],
                  fontColor: "#000",
                  fontName: "Arial",
                },
                background: { type: "solid", color: "#fff" },
                elements: [
                  {
                    id: "el1",
                    type: "text",
                    left: 0,
                    top: 0,
                    width: 100,
                    height: 20,
                    rotate: 0,
                    content: "<p>ok</p><script>alert(1)</script>",
                    defaultFontName: "Arial",
                    defaultColor: "#000",
                  },
                ],
              },
            },
            actions: [],
          },
        ],
      },
    });

    const res = await teacherPublish(withUnsafeSlide);
    expect(res.status).toBe(200);

    const store = await import("@/lib/kp/store");
    const kp = await store.getKnowledgePoint("epsilon-point");
    const scene = kp?.studentLecture.scenes[0];
    if (!scene || scene.type !== "slide")
      throw new Error("expected slide scene to persist");
    const el = scene.content.canvas.elements[0];
    if (el.type !== "text") throw new Error("expected text element to persist");
    expect(el.content).not.toContain("<script>");
    expect(el.content).toContain("<p>ok</p>");
  });

  it("rejects a non-teacher session", async () => {
    const { NextRequest } = await import("next/server");
    const req = new NextRequest("http://localhost/api/kp/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(makeKp("zeta-point")),
    });
    const server = await import("@/lib/auth/server");
    vi.spyOn(server, "requireRole").mockResolvedValue(null);
    const route = await import("@/app/api/kp/publish/route");
    const res = await route.POST(req);
    expect(res.status).toBe(403);
  });

  it("returns 400 when taxonomy mappings are incomplete on first publish", async () => {
    const res = await teacherPublish(unmappedKp("taxonomy-missing"));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/Knowledge taxonomy/i);
  });
});
