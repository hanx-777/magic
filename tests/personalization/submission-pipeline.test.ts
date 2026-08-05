import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { makeKp } from "@/tests/helpers/make-kp";
import {
  SubmissionValidationError,
  getStoredCodeInsight,
  processCodeSubmission,
} from "@/lib/personalization/submission-pipeline";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-submission-pipeline-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "pipeline.db");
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

async function setup() {
  const { getDb } = await import("@/lib/db");
  const db = getDb();
  const kp = makeKp("pipeline-kp", {
    status: "published",
    conceptIds: ["binary-search-boundaries"],
    exercise: {
      type: "code",
      language: "python",
      description: "处理下标边界",
      starterCode: "pass",
      testCases: [
        {
          id: "case-1",
          input: "left = 0; right = 0",
          expected: "ok",
          description: "边界下标更新",
        },
      ],
      hints: [],
      solution: "pass",
      assessmentTags: [
        {
          conceptId: "binary-search-boundaries",
          weight: 1,
          evidenceType: "debugging",
          expectedDifficulty: 2,
        },
      ],
    },
  });
  db.prepare(
    `INSERT INTO students (id, class_id, student_no, display_name, created_at)
     VALUES ('student-1', 'default', '001', '测试学生', 1)`,
  ).run();
  db.prepare(
    `INSERT INTO knowledge_points
      (id, version, status, title, module, difficulty, doc, created_at, updated_at)
     VALUES (?, 1, 'published', ?, ?, 2, ?, 1, 1)`,
  ).run(kp.id, kp.title, kp.module, JSON.stringify(kp));
  db.prepare(
    `INSERT INTO knowledge_point_concepts (kp_id, concept_id, sort_order)
     VALUES (?, 'binary-search-boundaries', 0)`,
  ).run(kp.id);
  db.prepare(
    `INSERT INTO assessment_concept_tags
      (kp_id, assessment_type, assessment_id, concept_id, weight, evidence_type, expected_difficulty)
     VALUES (?, 'code_exercise', 'exercise', 'binary-search-boundaries', 1, 'debugging', 2)`,
  ).run(kp.id);
}

describe("code submission personalization pipeline", () => {
  it("persists deterministic attribution and a bounded recommendation set", async () => {
    await setup();
    const result = await processCodeSubmission({
      studentId: "student-1",
      kpId: "pipeline-kp",
      code: "print('bad')",
      verdict: "RE",
      passedCases: 0,
      totalCases: 1,
      report: {
        verdict: "RE",
        cases: [
          {
            caseId: "case-1",
            verdict: "RE",
            errorType: "IndexError",
            errorMessage: "list index out of range",
          },
        ],
      },
    });

    expect(result.insight.attribution).toMatchObject({
      errorCode: "index-error",
      conceptId: "binary-search-boundaries",
      source: "deterministic",
      status: "active",
    });
    expect(
      result.insight.recommendation.alternatives.length,
    ).toBeLessThanOrEqual(2);
    expect(result.insight.evidence).not.toBeNull();
    expect(getStoredCodeInsight(result.submissionId)?.evidence).not.toBeNull();
  });

  it("rejects a report whose aggregate result does not match the cases", async () => {
    await setup();
    await expect(
      processCodeSubmission({
        studentId: "student-1",
        kpId: "pipeline-kp",
        code: "pass",
        verdict: "AC",
        passedCases: 1,
        totalCases: 1,
        report: {
          verdict: "AC",
          cases: [{ caseId: "case-1", verdict: "WA", actualOutput: "bad" }],
        },
      }),
    ).rejects.toBeInstanceOf(SubmissionValidationError);
  });

  it("stores a legacy submission without projecting missing-report data into mastery", async () => {
    await setup();
    const result = await processCodeSubmission({
      studentId: "student-1",
      kpId: "pipeline-kp",
      code: "pass",
      verdict: "AC",
      passedCases: 1,
      totalCases: 1,
    });

    expect(result.storedReport).toBeNull();
    expect(result.insight.attribution).toBeNull();
    expect(result.insight.evidence).toBeNull();
    expect(result.insight.warning).toContain("未参与知识追踪");
  });
});
