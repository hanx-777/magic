import { describe, expect, it } from "vitest";
import { extractExecutionFacts } from "@/lib/personalization/execution-facts";

describe("execution fact extraction", () => {
  it("prioritizes deterministic Python errors over generic output differences", () => {
    const facts = extractExecutionFacts({
      verdict: "RE",
      cases: [
        {
          caseId: "case-1",
          verdict: "RE",
          expectedOutput: "1",
          actualOutput: "",
          errorType: "NameError",
          errorMessage: "name 'items' is not defined",
        },
      ],
    });

    expect(facts[0]).toMatchObject({
      errorCode: "name-error",
      source: "deterministic",
    });
    expect(facts[0].confidence).toBeGreaterThan(0.95);
  });

  it("classifies timeout, output format, empty input, and duplicate signals", () => {
    const facts = extractExecutionFacts({
      verdict: "TLE",
      cases: [
        {
          caseId: "empty",
          description: "空输入与重复元素",
          input: "values = []",
          verdict: "WA",
          expectedOutput: "1 2",
          actualOutput: "1  2",
        },
      ],
    });

    expect(facts.map((fact) => fact.errorCode)).toEqual([
      "timeout",
      "output-format",
      "empty-input",
      "duplicate-element",
    ]);
    expect(facts.every((fact) => fact.evidenceRefs.length > 0)).toBe(true);
  });

  it("recognizes boundary and update hints from public testcase metadata", () => {
    const facts = extractExecutionFacts({
      verdict: "WA",
      cases: [
        {
          caseId: "boundary",
          description: "最大下标边界：检查 left/right 更新",
          input: "left = 0; right = 0",
          verdict: "WA",
          expectedOutput: "ok",
          actualOutput: "bad",
        },
      ],
    });

    expect(facts.map((fact) => fact.errorCode)).toContain("boundary-condition");
    expect(facts.map((fact) => fact.errorCode)).toContain("incorrect-update");
  });

  it("does not infer errors from passing cases", () => {
    const facts = extractExecutionFacts({
      verdict: "AC",
      cases: [
        {
          caseId: "boundary-pass",
          description: "边界下标更新",
          input: "left = 0; right = 0",
          verdict: "AC",
          expectedOutput: "ok",
          actualOutput: "ok",
        },
      ],
    });

    expect(facts).toEqual([]);
  });
});
