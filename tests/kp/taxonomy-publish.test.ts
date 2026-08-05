import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { makeKp } from "@/tests/helpers/make-kp";
import type { KnowledgePoint } from "@/lib/kp/types";

let tmpDir: string;

function mappedKp(
  id: string,
  overrides: Partial<KnowledgePoint> = {},
): KnowledgePoint {
  return makeKp(id, {
    module: "栈与队列",
    conceptIds: ["two-stack-queue"],
    conceptCheck: [
      {
        id: "q1",
        type: "single",
        question: "队列的核心顺序是什么？",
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
      description: "实现两个栈队列",
      starterCode: "class MyQueue:\n    pass",
      testCases: [{ id: "c1", input: "push 1\\npeek", expected: "1" }],
      hints: [],
      solution: "class MyQueue: pass",
      assessmentTags: [
        {
          conceptId: "two-stack-queue",
          weight: 1,
          evidenceType: "application",
          expectedDifficulty: 3,
        },
      ],
    },
    ...overrides,
  });
}

function unmappedKp(
  id: string,
  overrides: Partial<KnowledgePoint> = {},
): KnowledgePoint {
  const kp = makeKp(id, overrides);
  delete kp.conceptIds;
  for (const question of kp.conceptCheck) delete question.assessmentTags;
  delete kp.exercise.assessmentTags;
  return kp;
}

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-taxonomy-publish-"));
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

describe("knowledge point taxonomy publishing", () => {
  it("rejects a brand-new published point until all root and assessment mappings are present", async () => {
    const store = await import("@/lib/kp/store");
    await expect(
      store.createKnowledgePoint(unmappedKp("new-unmapped"), "published"),
    ).rejects.toThrow(/knowledge taxonomy/i);
  });

  it("rejects unknown or archived concept ids for new published content", async () => {
    const store = await import("@/lib/kp/store");
    await expect(
      store.createKnowledgePoint(
        mappedKp("unknown-concept", { conceptIds: ["not-real"] }),
        "published",
      ),
    ).rejects.toThrow(/unknown concept/i);

    const { getDb } = await import("@/lib/db");
    getDb()
      .prepare(
        "UPDATE knowledge_concepts SET status = 'archived' WHERE id = 'two-stack-queue'",
      )
      .run();
    await expect(
      store.createKnowledgePoint(mappedKp("archived-concept"), "published"),
    ).rejects.toThrow(/published concept/i);
  });

  it("syncs valid root, question, and exercise mappings in the same transaction as the document", async () => {
    const store = await import("@/lib/kp/store");
    const created = await store.createKnowledgePoint(
      mappedKp("mapped-point"),
      "published",
    );
    expect(created.status).toBe("published");

    const { getKnowledgePointConceptMappings } =
      await import("@/lib/knowledge/store");
    const mappings = getKnowledgePointConceptMappings("mapped-point");
    expect(mappings.rootConceptIds).toEqual(["two-stack-queue"]);
    expect(mappings.assessmentTags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          assessmentType: "concept_question",
          assessmentId: "q1",
          conceptId: "queue-fifo",
        }),
        expect.objectContaining({
          assessmentType: "code_exercise",
          assessmentId: "exercise",
          conceptId: "two-stack-queue",
        }),
      ]),
    );
  });

  it("lets legacy content save drafts while preventing a fully mapped point from regressing", async () => {
    const store = await import("@/lib/kp/store");
    await store.createKnowledgePoint(unmappedKp("legacy-draft"), "draft");
    await store.updateKnowledgePoint(mappedKp("legacy-draft"), 1, {
      status: "published",
    });

    await expect(
      store.updateKnowledgePoint(
        unmappedKp("legacy-draft", { title: "退回未映射" }),
        2,
        {
          status: "published",
        },
      ),
    ).rejects.toThrow(/cannot remove taxonomy mappings/i);
  });
});
