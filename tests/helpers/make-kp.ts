import type { KnowledgePoint } from "@/lib/kp/types";

/** Minimal schema-valid knowledge point, for tests that need one to exist. */
export function makeKp(
  id: string,
  overrides: Partial<KnowledgePoint> = {},
): KnowledgePoint {
  return {
    schemaVersion: 1,
    id,
    title: `标题 ${id}`,
    module: "测试模块",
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
        question: "队列的顺序是什么？",
        options: [
          { label: "A", value: "先进先出" },
          { label: "B", value: "后进先出" },
        ],
        answer: ["先进先出"],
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
