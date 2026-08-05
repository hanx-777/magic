import { describe, expect, it } from "vitest";
import {
  assessKnowledgePointTaxonomy,
  suggestKnowledgePointMappings,
  validateAssessmentTags,
  validateConceptGraph,
} from "@/lib/knowledge/validation";
import {
  COURSE_MODULE_SEED,
  KNOWLEDGE_CONCEPT_SEED,
} from "@/lib/knowledge/seed";
import type { AssessmentTag, KnowledgeConcept } from "@/lib/knowledge/types";
import { makeKp } from "@/tests/helpers/make-kp";

function legacyKp(id: string, overrides = {}) {
  const kp = makeKp(id, overrides);
  delete kp.conceptIds;
  for (const question of kp.conceptCheck) delete question.assessmentTags;
  delete kp.exercise.assessmentTags;
  return kp;
}

describe("knowledge taxonomy domain validation", () => {
  it("rejects duplicate concept ids before seed import can touch the database", () => {
    const concepts: KnowledgeConcept[] = [
      { ...KNOWLEDGE_CONCEPT_SEED[0], id: "same-concept" },
      { ...KNOWLEDGE_CONCEPT_SEED[1], id: "same-concept" },
    ];

    expect(() => validateConceptGraph(COURSE_MODULE_SEED, concepts)).toThrow(
      /duplicate concept id/i,
    );
  });

  it("rejects missing prerequisites and indirect prerequisite cycles", () => {
    const missingPrereq: KnowledgeConcept[] = [
      {
        ...KNOWLEDGE_CONCEPT_SEED[0],
        id: "a",
        prerequisites: ["not-real"],
      },
    ];
    expect(() =>
      validateConceptGraph(COURSE_MODULE_SEED, missingPrereq),
    ).toThrow(/unknown prerequisite/i);

    const cycle: KnowledgeConcept[] = [
      {
        ...KNOWLEDGE_CONCEPT_SEED[0],
        id: "cycle-a",
        prerequisites: ["cycle-b"],
      },
      {
        ...KNOWLEDGE_CONCEPT_SEED[1],
        id: "cycle-b",
        prerequisites: ["cycle-c"],
      },
      {
        ...KNOWLEDGE_CONCEPT_SEED[2],
        id: "cycle-c",
        prerequisites: ["cycle-a"],
      },
    ];
    expect(() => validateConceptGraph(COURSE_MODULE_SEED, cycle)).toThrow(
      /cycle/i,
    );
  });

  it("accepts assessment tags only when weights are positive, unique, and sum to one", () => {
    const valid: AssessmentTag[] = [
      {
        conceptId: "stack-lifo",
        weight: 0.4,
        evidenceType: "comprehension",
        expectedDifficulty: 2,
      },
      {
        conceptId: "two-stack-queue",
        weight: 0.6,
        evidenceType: "application",
        expectedDifficulty: 3,
      },
    ];
    expect(validateAssessmentTags(valid).success).toBe(true);

    expect(
      validateAssessmentTags([
        ...valid,
        {
          conceptId: "stack-lifo",
          weight: 0.1,
          evidenceType: "debugging",
          expectedDifficulty: 3,
        },
      ]).success,
    ).toBe(false);
    expect(validateAssessmentTags([{ ...valid[0], weight: -1 }]).success).toBe(
      false,
    );
    expect(
      validateAssessmentTags([
        {
          ...valid[0],
          expectedDifficulty: 6 as AssessmentTag["expectedDifficulty"],
        },
      ]).success,
    ).toBe(false);
    expect(
      validateAssessmentTags([{ ...valid[0], weight: 0.99 }]).success,
    ).toBe(false);
  });

  it("keeps legacy documents readable while suggesting deterministic mappings without writing them back", () => {
    const legacy = legacyKp("legacy-two-stack-queue", {
      title: "两个栈实现队列",
      module: "栈与队列",
      prerequisites: ["栈的后进先出", "队列的先进先出"],
    });

    const assessment = assessKnowledgePointTaxonomy(legacy);
    expect(assessment.isFullyMapped).toBe(false);
    expect(assessment.missing).toEqual(
      expect.arrayContaining(["conceptIds", "exercise.assessmentTags"]),
    );
    expect(legacy.conceptIds).toBeUndefined();

    const suggestion = suggestKnowledgePointMappings(
      legacy,
      KNOWLEDGE_CONCEPT_SEED,
    );
    expect(suggestion.status).toBe("mapped");
    expect(suggestion.conceptIds).toContain("two-stack-queue");
    expect(legacy.conceptIds).toBeUndefined();
  });
});
