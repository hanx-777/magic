import { describe, expect, it } from "vitest";
import { chooseAttributionProposal } from "@/lib/personalization/attribution";

describe("attribution proposal", () => {
  it("uses the first deterministic fact and restricts concepts to allowed IDs", () => {
    const proposal = chooseAttributionProposal({
      studentId: "student-1",
      submissionId: "submission-1",
      facts: [
        {
          errorCode: "index-error",
          source: "deterministic",
          confidence: 0.99,
          evidenceRefs: ["E1"],
          caseIds: ["case-1"],
          explanation: "执行时访问了不存在的下标。",
        },
      ],
      errorConceptMappings: {
        "index-error": ["arrays", "binary-search-boundaries"],
      },
      allowedConceptIds: ["binary-search-boundaries"],
      evidenceBundleId: "bundle-1",
    });

    expect(proposal).toMatchObject({
      errorCode: "index-error",
      conceptId: "binary-search-boundaries",
      source: "deterministic",
      status: "active",
    });
    expect(proposal?.evidenceReferences).toEqual(["E1"]);
  });

  it("keeps an ambiguous or low-confidence proposal out of mastery", () => {
    const proposal = chooseAttributionProposal({
      studentId: "student-1",
      submissionId: "submission-2",
      facts: [
        {
          errorCode: "wrong-output",
          source: "rule",
          confidence: 0.51,
          evidenceRefs: ["E1"],
          caseIds: ["case-1"],
          explanation: "公开用例输出与期望不一致。",
        },
      ],
      errorConceptMappings: {
        "wrong-output": ["arrays"],
      },
      allowedConceptIds: ["arrays"],
      evidenceBundleId: "bundle-2",
    });

    expect(proposal?.status).toBe("proposed");
    expect(proposal?.confidence).toBe(0.51);
  });

  it("returns no attribution when there is no valid concept candidate", () => {
    const proposal = chooseAttributionProposal({
      studentId: "student-1",
      submissionId: "submission-3",
      facts: [
        {
          errorCode: "timeout",
          source: "deterministic",
          confidence: 0.99,
          evidenceRefs: ["E1"],
          caseIds: ["case-1"],
          explanation: "代码超过执行时限。",
        },
      ],
      errorConceptMappings: { timeout: ["unknown-concept"] },
      allowedConceptIds: [],
      evidenceBundleId: "bundle-3",
    });

    expect(proposal).toBeNull();
  });

  it("does not silently choose the first concept when mappings are ambiguous", () => {
    const proposal = chooseAttributionProposal({
      studentId: "student-1",
      submissionId: "submission-4",
      facts: [
        {
          errorCode: "index-error",
          source: "deterministic",
          confidence: 0.99,
          evidenceRefs: ["E1"],
          caseIds: ["case-1"],
          explanation: "执行时访问了不存在的下标。",
        },
      ],
      errorConceptMappings: {
        "index-error": ["arrays", "binary-search-boundaries"],
      },
      allowedConceptIds: ["arrays", "binary-search-boundaries"],
      evidenceBundleId: "bundle-4",
    });

    expect(proposal).toBeNull();
  });
});
