export type SourceFormat = "markdown" | "txt" | "json";

export type SourceType =
  | "textbook_excerpt"
  | "teacher_material"
  | "course_standard"
  | "organization_material"
  | "open_education_resource"
  | "demo";

export type CopyrightStatus =
  | "unknown"
  | "team_owned"
  | "licensed"
  | "open"
  | "public_domain"
  | "permission_granted";

export type SourceReviewStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "published"
  | "archived";

export type SourceRevisionStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "published"
  | "superseded";

export interface SourceMetadataInput {
  title: string;
  authorOrOrganization?: string;
  edition?: string;
  publisher?: string;
  year?: number;
  chapter?: string;
  section?: string;
  pageStart?: number | null;
  pageEnd?: number | null;
  sourceType: SourceType;
  copyrightStatus: CopyrightStatus;
}

export interface SourceRecord extends Required<SourceMetadataInput> {
  id: string;
  pageStart: number | null;
  pageEnd: number | null;
  reviewStatus: SourceReviewStatus;
  reviewer: string | null;
  importedAt: number;
  updatedAt: number;
  version: number;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  archivedAt: number | null;
  documentChecksum: string;
}

export interface SourceRevision {
  id: string;
  sourceId: string;
  version: number;
  content: string;
  contentChecksum: string;
  status: SourceRevisionStatus;
  createdAt: number;
  reviewedAt: number | null;
  publishedAt: number | null;
}

export interface KnowledgeChunk {
  id: string;
  sourceId: string;
  revisionId: string;
  text: string;
  headingPath: string[];
  tokenCount: number;
  checksum: string;
  embeddingStatus: "not_requested" | "pending" | "embedded" | "failed";
  version: number;
  isCurrent: boolean;
  createdAt: number;
  conceptIds: string[];
}

export interface SourceEvidenceMetadata {
  title: string;
  authorOrOrganization: string | null;
  edition: string | null;
  publisher: string | null;
  year: number | null;
  chapter: string | null;
  section: string | null;
  pageStart: number | null;
  pageEnd: number | null;
}

export interface SourceEvidence {
  chunkId: string;
  sourceId: string;
  score: number;
  excerpt: string;
  headingPath: string[];
  conceptIds: string[];
  source: SourceEvidenceMetadata;
}

export interface ExecutionEvidence {
  summary: string;
  payload: unknown;
}

export type EvidencePurpose =
  | "kp_generation"
  | "concept_analysis"
  | "teacher_advice"
  | "exercise_explain"
  | "exercise_solution"
  | "exercise_followup"
  | "code_diagnosis";

export type EvidenceLabel = `S${number}` | `E${number}`;

export interface EvidenceBundle {
  id: string;
  purpose: EvidencePurpose;
  query: string;
  sources: Array<SourceEvidence & { label: EvidenceLabel }>;
  executions: Array<ExecutionEvidence & { label: EvidenceLabel }>;
  status: "sufficient" | "insufficient";
  createdAt: number;
}

export interface RetrieveKnowledgeOptions {
  query: string;
  conceptIds?: string[];
  moduleIds?: string[];
  topK?: number;
  sourceWeights?: Partial<Record<SourceType, number>>;
}

export interface ImportSourceDocumentInput {
  format: SourceFormat;
  content: string;
  metadata: SourceMetadataInput;
  conceptIds: string[];
}

export interface ImportSourceDocumentResult {
  source: SourceRecord;
  revision: SourceRevision;
  chunkCount: number;
  duplicate: boolean;
}
