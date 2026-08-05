import type Database from "better-sqlite3";
import type { KnowledgePoint } from "@/lib/kp/types";
import type { AssessmentTag, AssessmentType } from "./types";
import {
  assessKnowledgePointTaxonomy,
  validateAssessmentTags,
  KnowledgeTaxonomyValidationError,
} from "./validation";

function allRootConceptIds(kp: KnowledgePoint): string[] {
  return kp.conceptIds ?? [];
}

function allAssessmentTags(kp: KnowledgePoint): Array<{
  assessmentType: AssessmentType;
  assessmentId: string;
  tags: AssessmentTag[];
}> {
  return [
    ...kp.conceptCheck.map((question) => ({
      assessmentType: "concept_question" as const,
      assessmentId: question.id,
      tags: question.assessmentTags ?? [],
    })),
    {
      assessmentType: "code_exercise" as const,
      assessmentId: "exercise",
      tags: kp.exercise.assessmentTags ?? [],
    },
  ];
}

function hasAnyTaxonomy(kp: KnowledgePoint): boolean {
  return (
    allRootConceptIds(kp).length > 0 ||
    allAssessmentTags(kp).some((assessment) => assessment.tags.length > 0)
  );
}

function conceptStatuses(
  db: Database.Database,
  conceptIds: readonly string[],
): Map<string, string> {
  const unique = Array.from(new Set(conceptIds));
  if (unique.length === 0) return new Map();
  const placeholders = unique.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT id, status FROM knowledge_concepts WHERE id IN (${placeholders})`,
    )
    .all(...unique) as Array<{ id: string; status: string }>;
  return new Map(rows.map((row) => [row.id, row.status]));
}

export function validateKnowledgePointTaxonomyForWrite({
  db,
  kp,
  status,
  previous,
  isContentSeed = false,
}: {
  db: Database.Database;
  kp: KnowledgePoint;
  status: "draft" | "published" | "archived";
  previous?: KnowledgePoint | null;
  isContentSeed?: boolean;
}): void {
  if (isContentSeed) return;

  const incoming = assessKnowledgePointTaxonomy(kp);
  const previousWasFullyMapped = previous
    ? assessKnowledgePointTaxonomy(previous).isFullyMapped
    : false;
  const isNewPublished = !previous && status === "published";
  const needsCompleteMapping =
    isNewPublished ||
    previousWasFullyMapped ||
    (status === "published" && hasAnyTaxonomy(kp));

  if (needsCompleteMapping && !incoming.isFullyMapped) {
    if (previousWasFullyMapped) {
      throw new KnowledgeTaxonomyValidationError(
        "Cannot remove taxonomy mappings from a fully mapped knowledge point",
      );
    }
    throw new KnowledgeTaxonomyValidationError(
      `Knowledge taxonomy mapping is incomplete: ${incoming.missing.join(", ")}`,
    );
  }

  const ids = [
    ...allRootConceptIds(kp),
    ...allAssessmentTags(kp).flatMap((assessment) =>
      assessment.tags.map((tag) => tag.conceptId),
    ),
  ];
  const statuses = conceptStatuses(db, ids);
  for (const id of new Set(ids)) {
    const conceptStatus = statuses.get(id);
    if (!conceptStatus)
      throw new KnowledgeTaxonomyValidationError(`Unknown concept id: ${id}`);
    if (conceptStatus !== "published") {
      throw new KnowledgeTaxonomyValidationError(
        `Only published concepts can be used for new mappings: ${id}`,
      );
    }
  }

  for (const assessment of allAssessmentTags(kp)) {
    const validation = validateAssessmentTags(assessment.tags);
    if (!validation.success) {
      throw new KnowledgeTaxonomyValidationError(
        `${assessment.assessmentType}:${assessment.assessmentId} ${validation.error}`,
      );
    }
  }
}

export function syncKnowledgePointTaxonomyMappings(
  db: Database.Database,
  kp: KnowledgePoint,
): void {
  db.prepare("DELETE FROM assessment_concept_tags WHERE kp_id = ?").run(kp.id);
  db.prepare("DELETE FROM knowledge_point_concepts WHERE kp_id = ?").run(kp.id);

  const insertRoot = db.prepare(
    "INSERT INTO knowledge_point_concepts (kp_id, concept_id, sort_order) VALUES (?, ?, ?)",
  );
  allRootConceptIds(kp).forEach((conceptId, index) =>
    insertRoot.run(kp.id, conceptId, index),
  );

  const insertTag = db.prepare(
    `INSERT INTO assessment_concept_tags
      (kp_id, assessment_type, assessment_id, concept_id, weight, evidence_type, expected_difficulty)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const assessment of allAssessmentTags(kp)) {
    for (const tag of assessment.tags) {
      insertTag.run(
        kp.id,
        assessment.assessmentType,
        assessment.assessmentId,
        tag.conceptId,
        tag.weight,
        tag.evidenceType,
        tag.expectedDifficulty,
      );
    }
  }
}
