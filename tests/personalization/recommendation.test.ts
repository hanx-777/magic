import { describe, expect, it } from "vitest";
import { buildNextLearningActions } from "@/lib/personalization/recommendations";

const now = Date.UTC(2026, 7, 5);

const activity = (overrides: Record<string, unknown> = {}) => ({
  kpId: "binary-search",
  title: "二分查找",
  conceptIds: ["binary-search-boundaries"],
  difficulty: 2,
  hasLecture: true,
  hasConceptCheck: true,
  hasExercise: true,
  ...overrides,
});

describe("next learning actions", () => {
  it("falls back to a prerequisite review before the current concept", () => {
    const result = buildNextLearningActions({
      now,
      currentKpId: "binary-search",
      currentConceptId: "binary-search-boundaries",
      currentMastery: {
        mastery: 72,
        confidence: 0.78,
        status: "proficient",
        lastEvidenceAt: now,
      },
      prerequisites: [
        {
          conceptId: "sorted-sequence",
          state: {
            mastery: 30,
            confidence: 0.2,
            status: "weak",
            lastEvidenceAt: now,
          },
        },
      ],
      recentErrors: [],
      completedActivities: new Set(),
      activities: [
        activity({ kpId: "sorting-basics", conceptIds: ["sorted-sequence"] }),
      ],
    });

    expect(result.primary?.type).toBe("prerequisite-review");
    expect(result.primary?.targetKpId).toBe("sorting-basics");
  });

  it("recommends a real easier code activity for repeated boundary errors", () => {
    const result = buildNextLearningActions({
      now,
      currentKpId: "binary-search",
      currentConceptId: "binary-search-boundaries",
      currentMastery: {
        mastery: 45,
        confidence: 0.4,
        status: "weak",
        lastEvidenceAt: now,
      },
      prerequisites: [],
      recentErrors: [
        {
          errorCode: "boundary-condition",
          occurredAt: now - 2 * 24 * 60 * 60 * 1000,
        },
        { errorCode: "off-by-one", occurredAt: now - 5 * 24 * 60 * 60 * 1000 },
      ],
      completedActivities: new Set(["binary-search:concept-check"]),
      activities: [
        activity({ kpId: "binary-search-easy", difficulty: 1 }),
        activity({ kpId: "binary-search", difficulty: 2 }),
      ],
      currentDifficulty: 3,
    });

    expect(result.primary?.type).toBe("easier-code-task");
    expect(result.primary?.targetKpId).toBe("binary-search-easy");
    expect(result.primary?.why).toContain("边界");
  });

  it("deduplicates completed activities and never returns more than three actions", () => {
    const result = buildNextLearningActions({
      now,
      currentKpId: "binary-search",
      currentConceptId: "binary-search-boundaries",
      currentMastery: {
        mastery: 20,
        confidence: 0.2,
        status: "weak",
        lastEvidenceAt: now,
      },
      prerequisites: [],
      recentErrors: [],
      completedActivities: new Set(["binary-search:concept-check"]),
      activities: [activity()],
    });

    const all = [result.primary, ...result.alternatives].filter(Boolean);
    expect(all.length).toBeLessThanOrEqual(3);
    expect(
      new Set(all.map((item) => `${item!.type}:${item!.targetKpId ?? ""}`))
        .size,
    ).toBe(all.length);
    expect(
      all.every(
        (item) =>
          item!.targetKpId !== "binary-search" ||
          item!.type !== "concept-check",
      ),
    ).toBe(true);
  });

  it("does not recommend an action after its target module is completed", () => {
    const result = buildNextLearningActions({
      now,
      currentKpId: "binary-search",
      currentConceptId: "binary-search-boundaries",
      currentMastery: {
        mastery: 20,
        confidence: 0.2,
        status: "weak",
        lastEvidenceAt: now,
      },
      prerequisites: [],
      recentErrors: [],
      completedActivities: new Set([
        "binary-search:concept-check",
        "binary-search:lecture",
      ]),
      activities: [activity()],
    });

    expect(result.primary?.type).toBe("ask-teacher");
  });
});
