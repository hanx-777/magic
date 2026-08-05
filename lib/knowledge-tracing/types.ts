export const LEARNING_EVIDENCE_EVENT_TYPES = [
  "lecture_started",
  "lecture_completed",
  "concept_attempt",
  "code_submission",
  "code_test_passed",
  "code_test_failed",
  "hint_viewed",
  "solution_viewed",
  "error_attributed",
  "review_completed",
] as const;

export type LearningEvidenceEventType =
  (typeof LEARNING_EVIDENCE_EVENT_TYPES)[number];

export const LEARNING_EVIDENCE_SOURCE_TYPES = [
  "knowledge_point",
  "concept_answer",
  "code_submission",
  "explain_event",
  "system_review",
] as const;

export type LearningEvidenceSourceType =
  (typeof LEARNING_EVIDENCE_SOURCE_TYPES)[number];

export const INDEPENDENCE_LEVELS = [
  "independent",
  "hint_1",
  "hint_2",
  "hint_3_plus",
  "solution_exposed",
  "unknown",
] as const;

export type IndependenceLevel = (typeof INDEPENDENCE_LEVELS)[number];

export const MASTERY_STATUSES = [
  "unstarted",
  "learning",
  "weak",
  "proficient",
  "mastered",
] as const;

export type MasteryStatus = (typeof MASTERY_STATUSES)[number];

export interface LearningEvidenceEvent {
  id: string;
  studentId: string;
  conceptId: string;
  sourceType: LearningEvidenceSourceType;
  sourceId: string;
  eventType: LearningEvidenceEventType;
  correctness: boolean | null;
  score: number | null;
  difficulty: number | null;
  independenceLevel: IndependenceLevel;
  occurredAt: number;
  metadata: Record<string, unknown>;
  idempotencyKey: string;
  errorAttributionId?: string;
}

export interface ConceptMasteryState {
  studentId: string;
  conceptId: string;
  mastery: number;
  confidence: number;
  evidenceCount: number;
  status: MasteryStatus;
  lastEvidenceAt: number | null;
  updatedAt: number;
  version: number;
  algorithmVersion: string;
  recentDelta: number;
}

export interface MasteryChangeLog {
  id: string;
  studentId: string;
  conceptId: string;
  evidenceEventId: string;
  beforeMastery: number;
  afterMastery: number;
  beforeConfidence: number;
  afterConfidence: number;
  beforeStatus: MasteryStatus;
  afterStatus: MasteryStatus;
  reasonCode: string;
  algorithmVersion: string;
  occurredAt: number;
  createdAt: number;
}
