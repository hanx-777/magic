import { describe, expect, it } from "vitest";
import {
  createEphemeralEvidenceBundle,
  sanitizeInvalidEvidenceCitations,
  validateEvidenceCitations,
} from "@/lib/knowledge-base/evidence";

describe("evidence bundle citation validation", () => {
  it("accepts only labels that exist in the current bundle and keeps order stable", () => {
    const bundle = createEphemeralEvidenceBundle({
      purpose: "exercise_explain",
      query: "两个栈实现队列",
      sources: [
        {
          chunkId: "chunk-a",
          sourceId: "source-a",
          score: 1.2,
          excerpt: "两个栈可以通过反转顺序实现队列。",
          headingPath: ["栈与队列"],
          conceptIds: ["two-stack-queue"],
          source: {
            title: "教师讲义",
            authorOrOrganization: "MAGIC",
            edition: "2026",
            publisher: "MAGIC",
            year: 2026,
            chapter: "栈与队列",
            section: "两个栈实现队列",
            pageStart: null,
            pageEnd: null,
          },
        },
      ],
      executions: [
        {
          summary: "本地 Pyodide 运行：1/2 个公开用例通过",
          payload: { verdict: "WA", passedCases: 1, totalCases: 2 },
        },
      ],
    });

    const result = validateEvidenceCitations(bundle, {
      reasoning: "队列顺序来自 stack_in 到 stack_out 的反转 [S1]。",
      runEvidence: "当前代码没有通过第二个公开用例 [E1]。",
      references: ["S1", "E1"],
    });

    expect(result.valid).toBe(true);
    if (result.valid) expect(result.labels).toEqual(["S1", "E1"]);
  });

  it("rejects fabricated, out-of-range, and mixed execution/source citations", () => {
    const bundle = createEphemeralEvidenceBundle({
      purpose: "code_diagnosis",
      query: "二分边界错误",
      sources: [],
      executions: [
        {
          summary: "本地 Pyodide 运行：0/1 个公开用例通过",
          payload: { verdict: "WA" },
        },
      ],
    });

    expect(
      validateEvidenceCitations(bundle, {
        diagnosis: "课本说这里应该移动 left [S1]。",
        sourceCitations: ["E1"],
      }).valid,
    ).toBe(false);
    expect(
      validateEvidenceCitations(bundle, {
        diagnosis: "公开用例失败 [E2]。",
      }).valid,
    ).toBe(false);
  });

  it("cleans invalid labels and marks insufficient bundles with the fixed warning", () => {
    const bundle = createEphemeralEvidenceBundle({
      purpose: "exercise_solution",
      query: "队列",
      sources: [],
      executions: [],
    });

    const cleaned = sanitizeInvalidEvidenceCitations(bundle, {
      answer: "两个栈可以实现队列 [S1]。",
      nested: ["没有证据时也不能保留 [E1]"],
    });

    expect(cleaned.degraded).toBe(true);
    expect(cleaned.warning).toBe(
      "当前知识库证据不足，以下内容仅作为模型解释，建议由教师核对。",
    );
    expect(JSON.stringify(cleaned.value)).not.toContain("[S1]");
    expect(JSON.stringify(cleaned.value)).not.toContain("[E1]");
  });
});
