import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import type { KnowledgePoint } from "@/lib/kp/types";

let tmpDir: string;

function makeLectureKnowledgePoint(): KnowledgePoint {
  const speech = (id: string, text: string) => ({
    id,
    type: "speech" as const,
    text,
  });
  const scene = (id: string, actionId: string, text: string) => ({
    id,
    stageId: "backfill-point",
    title: "讲解",
    order: 0,
    type: "slide" as const,
    content: {
      type: "slide" as const,
      canvas: {
        id: `${id}-canvas`,
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: {
          backgroundColor: "#fff",
          themeColors: [],
          fontColor: "#000",
          fontName: "Arial",
        },
        background: { type: "solid" as const, color: "#fff" },
        elements: [],
      },
    },
    actions: [speech(actionId, text)],
  });

  return {
    schemaVersion: 1,
    id: "backfill-point",
    title: "补生成测试",
    module: "栈与队列",
    difficulty: 2,
    prerequisites: [],
    conceptIds: ["two-stack-queue"],
    status: "draft",
    studentLecture: {
      scenes: [scene("student-s1", "student-a1", "学生讲解文本")],
    },
    teacherLecture: {
      scenes: [scene("teacher-s1", "teacher-a1", "教师讲解文本")],
    },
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
  };
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("SESSION_SECRET", "backfill-secret");
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-audio-backfill-"));
  vi.stubEnv("MAGIC_DB_PATH", path.join(tmpDir, "test.db"));

  const auth = await import("@/lib/auth/server");
  vi.spyOn(auth, "requireRole").mockResolvedValue({
    sub: "teacher-account",
    role: "teacher",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  const { closeDb } = await import("@/lib/db");
  closeDb();
  vi.unstubAllEnvs();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("POST /api/lecture/audio/backfill", () => {
  it("generates audio for already-published lecture decks from transient browser config", async () => {
    const { createKnowledgePoint } = await import("@/lib/kp/store");
    await createKnowledgePoint(makeLectureKnowledgePoint(), "published");
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  audio: { data: Buffer.from([1, 2, 3]).toString("base64") },
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const route = await import("@/app/api/lecture/audio/backfill/route");
    const response = await route.POST(
      new NextRequest("http://localhost/api/lecture/audio/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: {
            providerId: "xiaomi-tts",
            modelId: "mimo-v2.5-tts",
            voice: "mimo_default",
            speed: 1,
            apiKey: "browser-only-key",
          },
          kpIds: ["backfill-point"],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      total: 2,
      ready: 2,
      failed: 0,
    });

    const { getDb } = await import("@/lib/db");
    expect(
      getDb()
        .prepare(
          "SELECT COUNT(*) AS count FROM lecture_audio_assets WHERE status = 'ready'",
        )
        .get(),
    ).toEqual({ count: 2 });
    const { getKnowledgePoint } = await import("@/lib/kp/store");
    const kp = await getKnowledgePoint("backfill-point");
    expect(kp?.studentLecture.scenes[0]?.actions?.[0]).toMatchObject({
      type: "speech",
      audioId: expect.stringMatching(/^lecture-audio-/),
    });
  });
});
