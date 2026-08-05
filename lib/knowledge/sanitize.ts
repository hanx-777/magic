import type { KnowledgePoint } from "@/lib/kp/types";
import type { AssessmentTag } from "./types";

function cleanAssessmentTags(
  tags: readonly AssessmentTag[] | undefined,
  publishedConceptIds: ReadonlySet<string>,
): AssessmentTag[] {
  const original = tags ?? [];
  if (original.length === 0) return [];
  const known = original.filter((tag) =>
    publishedConceptIds.has(tag.conceptId),
  );
  return known.length === original.length ? known : [];
}

export function removeUnknownTaxonomyCandidates(
  kp: KnowledgePoint,
  publishedConceptIds: ReadonlySet<string>,
): KnowledgePoint {
  const conceptIds = (kp.conceptIds ?? []).filter((id) =>
    publishedConceptIds.has(id),
  );
  return {
    ...kp,
    conceptIds,
    conceptCheck: kp.conceptCheck.map((question) => ({
      ...question,
      assessmentTags: cleanAssessmentTags(
        question.assessmentTags,
        publishedConceptIds,
      ),
    })),
    exercise: {
      ...kp.exercise,
      assessmentTags: cleanAssessmentTags(
        kp.exercise.assessmentTags,
        publishedConceptIds,
      ),
    },
  };
}
