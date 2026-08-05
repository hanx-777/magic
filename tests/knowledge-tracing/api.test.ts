import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-mastery-api-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "api.db");
  process.env.MAGIC_CONTENT_DIR = path.join(tmpDir, "content");
  fs.mkdirSync(process.env.MAGIC_CONTENT_DIR);
  const students = await import("@/lib/students/store");
  students.upsertRoster([
    { studentNo: "001", displayName: "学生一" },
    { studentNo: "002", displayName: "学生二" },
  ]);
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
  vi.restoreAllMocks();
});

async function request(
  pathname: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) {
  const { NextRequest } = await import("next/server");
  return new NextRequest(`http://localhost${pathname}`, init);
}

describe("mastery service boundaries", () => {
  it("returns only the signed-in student's states", async () => {
    const students = await import("@/lib/students/store");
    const student = students.findStudentByNumber("001")!;
    const store = await import("@/lib/knowledge-tracing/store");
    store.recordLearningEvidence({
      studentId: student.id,
      conceptId: "stack-lifo",
      sourceType: "concept_answer",
      sourceId: "a-1",
      eventType: "concept_attempt",
      correctness: true,
      score: 1,
      difficulty: 2,
      independenceLevel: "independent",
      occurredAt: 1000,
      metadata: {},
      idempotencyKey: "a-1",
    });
    const auth = await import("@/lib/auth/server");
    vi.spyOn(auth, "getSessionFromRequest").mockResolvedValue({
      sub: student.id,
      role: "student",
      iat: 0,
      exp: Number.MAX_SAFE_INTEGER,
    });
    const route = await import("@/app/api/mastery/route");
    const response = await route.GET(await request("/api/mastery"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(
      body.states.find(
        (state: { conceptId: string }) => state.conceptId === "stack-lifo",
      ),
    ).toMatchObject({
      studentId: student.id,
      status: "weak",
    });
  });

  it("does not let a student trigger a recompute", async () => {
    const students = await import("@/lib/students/store");
    const student = students.findStudentByNumber("001")!;
    const auth = await import("@/lib/auth/server");
    vi.spyOn(auth, "requireRole").mockResolvedValue(null);
    const route = await import("@/app/api/mastery/recompute/route");
    const response = await route.POST(
      await request("/api/mastery/recompute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: student.id }),
      }),
    );

    expect(response.status).toBe(403);
  });
});
