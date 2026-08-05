import type Database from "better-sqlite3";
import {
  COURSE_MODULE_SEED,
  ERROR_CONCEPT_MAPPING_SEED,
  ERROR_TAXONOMY_SEED,
  KNOWLEDGE_CONCEPT_SEED,
} from "./seed";
import { validateConceptGraph } from "./validation";

export function importKnowledgeTaxonomySeed(db: Database.Database): void {
  validateConceptGraph(COURSE_MODULE_SEED, KNOWLEDGE_CONCEPT_SEED);

  db.transaction(() => {
    const insertModule = db.prepare(
      `INSERT OR IGNORE INTO course_modules
        (id, title, description, aliases, sort_order, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const courseModule of COURSE_MODULE_SEED) {
      insertModule.run(
        courseModule.id,
        courseModule.title,
        courseModule.description,
        JSON.stringify(courseModule.aliases),
        courseModule.sortOrder,
        courseModule.status,
      );
    }

    const insertConcept = db.prepare(
      `INSERT OR IGNORE INTO knowledge_concepts
        (id, title, description, module_id, difficulty, learning_objectives, aliases,
         status, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertPrereq = db.prepare(
      `INSERT OR IGNORE INTO concept_prerequisites (concept_id, prerequisite_id) VALUES (?, ?)`,
    );
    for (const concept of KNOWLEDGE_CONCEPT_SEED) {
      insertConcept.run(
        concept.id,
        concept.title,
        concept.description,
        concept.moduleId,
        concept.difficulty,
        JSON.stringify(concept.learningObjectives),
        JSON.stringify(concept.aliases),
        concept.status,
        concept.version,
        concept.createdAt,
        concept.updatedAt,
      );
      for (const prerequisite of concept.prerequisites) {
        insertPrereq.run(concept.id, prerequisite);
      }
    }

    const insertError = db.prepare(
      `INSERT OR IGNORE INTO error_taxonomy
        (id, title, description, status, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const error of ERROR_TAXONOMY_SEED) {
      insertError.run(
        error.id,
        error.title,
        error.description,
        error.status,
        error.version,
        error.createdAt,
        error.updatedAt,
      );
    }

    const insertErrorMapping = db.prepare(
      `INSERT OR IGNORE INTO error_concept_mappings (error_id, concept_id) VALUES (?, ?)`,
    );
    for (const mapping of ERROR_CONCEPT_MAPPING_SEED) {
      insertErrorMapping.run(mapping.errorId, mapping.conceptId);
    }
  })();
}
