export type TaxonomyStatus = "draft" | "published" | "archived";

export type EvidenceType =
  | "recall"
  | "comprehension"
  | "application"
  | "analysis"
  | "debugging";

export interface CourseModule {
  id: string;
  title: string;
  description: string;
  aliases: string[];
  sortOrder: number;
  status: TaxonomyStatus;
}

export interface KnowledgeConcept {
  id: string;
  title: string;
  description: string;
  moduleId: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  prerequisites: string[];
  learningObjectives: string[];
  aliases: string[];
  status: TaxonomyStatus;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface AssessmentTag {
  conceptId: string;
  weight: number;
  evidenceType: EvidenceType;
  expectedDifficulty: 1 | 2 | 3 | 4 | 5;
}

export interface ErrorTaxonomy {
  id: string;
  title: string;
  description: string;
  status: TaxonomyStatus;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface ErrorConceptMapping {
  errorId: string;
  conceptId: string;
}

export type AssessmentType = "concept_question" | "code_exercise";

export interface StoredAssessmentTag extends AssessmentTag {
  kpId: string;
  assessmentType: AssessmentType;
  assessmentId: string;
}

export interface KnowledgePointConceptMappings {
  rootConceptIds: string[];
  assessmentTags: StoredAssessmentTag[];
}

export type MappingSuggestionStatus = "mapped" | "ambiguous" | "unmapped";

export interface MappingSuggestion {
  status: MappingSuggestionStatus;
  conceptIds: string[];
  candidates: Array<{ conceptId: string; title: string; reason: string }>;
}
