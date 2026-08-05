import type { KnowledgePoint } from "@/lib/kp/types";
import type {
  AssessmentTag,
  CourseModule,
  KnowledgeConcept,
  MappingSuggestion,
} from "./types";

export const TAXONOMY_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const EVIDENCE_TYPES = [
  "recall",
  "comprehension",
  "application",
  "analysis",
  "debugging",
] as const;
const WEIGHT_EPSILON = 1e-6;

export class KnowledgeTaxonomyValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeTaxonomyValidationError";
  }
}

export function validateConceptGraph(
  modules: readonly CourseModule[],
  concepts: readonly KnowledgeConcept[],
): void {
  const moduleIds = new Set(modules.map((m) => m.id));
  const seen = new Set<string>();
  const byId = new Map<string, KnowledgeConcept>();

  for (const concept of concepts) {
    if (!TAXONOMY_ID_PATTERN.test(concept.id)) {
      throw new KnowledgeTaxonomyValidationError(
        `Invalid concept id: ${concept.id}`,
      );
    }
    if (seen.has(concept.id)) {
      throw new KnowledgeTaxonomyValidationError(
        `Duplicate concept id: ${concept.id}`,
      );
    }
    if (!moduleIds.has(concept.moduleId)) {
      throw new KnowledgeTaxonomyValidationError(
        `Unknown module id: ${concept.moduleId}`,
      );
    }
    seen.add(concept.id);
    byId.set(concept.id, concept);
  }

  for (const concept of concepts) {
    for (const prerequisite of concept.prerequisites) {
      if (prerequisite === concept.id) {
        throw new KnowledgeTaxonomyValidationError(
          `Concept cannot depend on itself: ${concept.id}`,
        );
      }
      if (!byId.has(prerequisite)) {
        throw new KnowledgeTaxonomyValidationError(
          `Unknown prerequisite "${prerequisite}" for ${concept.id}`,
        );
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string, stack: string[]) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new KnowledgeTaxonomyValidationError(
        `Prerequisite cycle detected: ${[...stack, id].join(" -> ")}`,
      );
    }
    visiting.add(id);
    const concept = byId.get(id);
    if (concept) {
      for (const prerequisite of concept.prerequisites)
        visit(prerequisite, [...stack, id]);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const concept of concepts) visit(concept.id, []);
}

export function validateAssessmentTags(
  tags: readonly AssessmentTag[],
): { success: true } | { success: false; error: string } {
  if (tags.length === 0) return { success: true };
  const conceptIds = new Set<string>();
  let total = 0;
  for (const tag of tags) {
    if (!TAXONOMY_ID_PATTERN.test(tag.conceptId)) {
      return { success: false, error: `Invalid concept id: ${tag.conceptId}` };
    }
    if (conceptIds.has(tag.conceptId)) {
      return {
        success: false,
        error: `Duplicate assessment tag: ${tag.conceptId}`,
      };
    }
    if (!Number.isFinite(tag.weight) || tag.weight <= 0) {
      return {
        success: false,
        error: "Assessment tag weights must be greater than 0",
      };
    }
    if (!EVIDENCE_TYPES.includes(tag.evidenceType)) {
      return {
        success: false,
        error: `Invalid evidence type: ${tag.evidenceType}`,
      };
    }
    if (![1, 2, 3, 4, 5].includes(tag.expectedDifficulty)) {
      return { success: false, error: "Expected difficulty must be 1..5" };
    }
    conceptIds.add(tag.conceptId);
    total += tag.weight;
  }
  if (Math.abs(total - 1) > WEIGHT_EPSILON) {
    return {
      success: false,
      error: `Assessment tag weights must sum to 1, got ${total}`,
    };
  }
  return { success: true };
}

export function assessKnowledgePointTaxonomy(kp: KnowledgePoint): {
  isFullyMapped: boolean;
  missing: string[];
} {
  const missing: string[] = [];
  if ((kp.conceptIds ?? []).length === 0) missing.push("conceptIds");
  for (const question of kp.conceptCheck) {
    if ((question.assessmentTags ?? []).length === 0) {
      missing.push(`conceptCheck.${question.id}.assessmentTags`);
    }
  }
  if ((kp.exercise.assessmentTags ?? []).length === 0)
    missing.push("exercise.assessmentTags");
  return { isFullyMapped: missing.length === 0, missing };
}

export function normalizeTaxonomyText(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}_]+/gu, "");
}

function normalizedNames(concept: KnowledgeConcept): string[] {
  return [concept.id, concept.title, ...concept.aliases]
    .map(normalizeTaxonomyText)
    .filter(Boolean);
}

export function suggestKnowledgePointMappings(
  kp: KnowledgePoint,
  concepts: readonly KnowledgeConcept[],
): MappingSuggestion {
  const moduleKey = normalizeTaxonomyText(kp.module);
  const titleKey = normalizeTaxonomyText(kp.title);
  const moduleMatched = concepts.filter((concept) => {
    const names = normalizedNames(concept);
    return (
      names.includes(moduleKey) ||
      normalizeTaxonomyText(concept.moduleId) === moduleKey
    );
  });
  const candidates = concepts.filter((concept) =>
    normalizedNames(concept).some((name) => titleKey === name),
  );
  const exact =
    candidates.length > 0
      ? candidates
      : concepts.filter((concept) =>
          normalizedNames(concept).some(
            (name) => titleKey.includes(name) || name.includes(titleKey),
          ),
        );
  const scoped = exact.filter((concept) => {
    if (moduleMatched.length === 0) return true;
    return (
      concept.moduleId === moduleMatched[0]?.moduleId ||
      normalizeTaxonomyText(concept.moduleId) === moduleKey
    );
  });
  const uniqueIds = Array.from(new Set(scoped.map((concept) => concept.id)));
  if (uniqueIds.length === 1) {
    const concept = concepts.find((c) => c.id === uniqueIds[0])!;
    return {
      status: "mapped",
      conceptIds: uniqueIds,
      candidates: [
        {
          conceptId: concept.id,
          title: concept.title,
          reason: "title-or-alias-match",
        },
      ],
    };
  }
  if (uniqueIds.length > 1) {
    return {
      status: "ambiguous",
      conceptIds: [],
      candidates: scoped.map((concept) => ({
        conceptId: concept.id,
        title: concept.title,
        reason: "multiple-title-or-alias-matches",
      })),
    };
  }
  return { status: "unmapped", conceptIds: [], candidates: [] };
}
