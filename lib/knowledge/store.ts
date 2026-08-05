import { getDb } from "@/lib/db";
import type Database from "better-sqlite3";
import type {
  CourseModule,
  ErrorTaxonomy,
  KnowledgeConcept,
  KnowledgePointConceptMappings,
  StoredAssessmentTag,
} from "./types";
import { importKnowledgeTaxonomySeed } from "./seed-import";

export { importKnowledgeTaxonomySeed } from "./seed-import";

function parseJsonArray(value: string): string[] {
  const parsed = JSON.parse(value) as unknown;
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === "string")
    : [];
}

function conceptFromRow(row: {
  id: string;
  title: string;
  description: string;
  module_id: string;
  difficulty: number;
  learning_objectives: string;
  aliases: string;
  status: KnowledgeConcept["status"];
  version: number;
  created_at: number;
  updated_at: number;
  prerequisites?: string;
}): KnowledgeConcept {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    moduleId: row.module_id,
    difficulty: row.difficulty as KnowledgeConcept["difficulty"],
    prerequisites: row.prerequisites ? parseJsonArray(row.prerequisites) : [],
    learningObjectives: parseJsonArray(row.learning_objectives),
    aliases: parseJsonArray(row.aliases),
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function ensureKnowledgeTaxonomySeeded(
  db: Database.Database = getDb(),
): void {
  importKnowledgeTaxonomySeed(db);
}

export function listCourseModules(): CourseModule[] {
  return getDb()
    .prepare(
      `SELECT id, title, description, aliases, sort_order AS sortOrder, status
         FROM course_modules
        ORDER BY sort_order, id`,
    )
    .all()
    .map((row) => {
      const r = row as {
        id: string;
        title: string;
        description: string;
        aliases: string;
        sortOrder: number;
        status: CourseModule["status"];
      };
      return { ...r, aliases: parseJsonArray(r.aliases) };
    });
}

export function listPublishedKnowledgeConcepts(): KnowledgeConcept[] {
  return listKnowledgeConcepts("WHERE c.status = 'published'");
}

export function listKnowledgeConcepts(where = ""): KnowledgeConcept[] {
  const rows = getDb()
    .prepare(
      `SELECT c.*,
              COALESCE(json_group_array(cp.prerequisite_id) FILTER (WHERE cp.prerequisite_id IS NOT NULL), '[]') AS prerequisites
         FROM knowledge_concepts c
         LEFT JOIN concept_prerequisites cp ON cp.concept_id = c.id
         ${where}
        GROUP BY c.id
        ORDER BY c.module_id, c.difficulty, c.id`,
    )
    .all() as Parameters<typeof conceptFromRow>[0][];
  return rows.map(conceptFromRow);
}

export function getKnowledgeConcept(id: string): KnowledgeConcept | null {
  const row = getDb()
    .prepare(
      `SELECT c.*,
              COALESCE(json_group_array(cp.prerequisite_id) FILTER (WHERE cp.prerequisite_id IS NOT NULL), '[]') AS prerequisites
         FROM knowledge_concepts c
         LEFT JOIN concept_prerequisites cp ON cp.concept_id = c.id
        WHERE c.id = ?
        GROUP BY c.id`,
    )
    .get(id) as Parameters<typeof conceptFromRow>[0] | undefined;
  return row ? conceptFromRow(row) : null;
}

export function getConceptPrerequisites(id: string): KnowledgeConcept[] {
  return getDb()
    .prepare(
      `SELECT c.*,
              COALESCE(json_group_array(cp2.prerequisite_id) FILTER (WHERE cp2.prerequisite_id IS NOT NULL), '[]') AS prerequisites
         FROM concept_prerequisites cp
         JOIN knowledge_concepts c ON c.id = cp.prerequisite_id
         LEFT JOIN concept_prerequisites cp2 ON cp2.concept_id = c.id
        WHERE cp.concept_id = ?
        GROUP BY c.id
        ORDER BY c.module_id, c.id`,
    )
    .all(id)
    .map((row) => conceptFromRow(row as Parameters<typeof conceptFromRow>[0]));
}

export function listErrorTaxonomy(): ErrorTaxonomy[] {
  return getDb()
    .prepare(
      `SELECT id, title, description, status, version, created_at AS createdAt, updated_at AS updatedAt
         FROM error_taxonomy
        ORDER BY id`,
    )
    .all() as ErrorTaxonomy[];
}

export function getConceptsForError(errorId: string): KnowledgeConcept[] {
  return getDb()
    .prepare(
      `SELECT c.*,
              COALESCE(json_group_array(cp.prerequisite_id) FILTER (WHERE cp.prerequisite_id IS NOT NULL), '[]') AS prerequisites
         FROM error_concept_mappings ecm
         JOIN knowledge_concepts c ON c.id = ecm.concept_id
         LEFT JOIN concept_prerequisites cp ON cp.concept_id = c.id
        WHERE ecm.error_id = ?
        GROUP BY c.id
        ORDER BY c.id`,
    )
    .all(errorId)
    .map((row) => conceptFromRow(row as Parameters<typeof conceptFromRow>[0]));
}

export function getKnowledgePointConceptMappings(
  kpId: string,
): KnowledgePointConceptMappings {
  const rootConceptIds = (
    getDb()
      .prepare(
        "SELECT concept_id FROM knowledge_point_concepts WHERE kp_id = ? ORDER BY sort_order, concept_id",
      )
      .all(kpId) as Array<{ concept_id: string }>
  ).map((row) => row.concept_id);
  const assessmentTags = getDb()
    .prepare(
      `SELECT kp_id AS kpId,
              assessment_type AS assessmentType,
              assessment_id AS assessmentId,
              concept_id AS conceptId,
              weight,
              evidence_type AS evidenceType,
              expected_difficulty AS expectedDifficulty
         FROM assessment_concept_tags
        WHERE kp_id = ?
        ORDER BY assessment_type, assessment_id, concept_id`,
    )
    .all(kpId) as StoredAssessmentTag[];
  return { rootConceptIds, assessmentTags };
}
