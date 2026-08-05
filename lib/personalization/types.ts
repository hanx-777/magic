import type { EvidenceBundle, EvidenceLabel } from "@/lib/knowledge-base/types";

export const ATTRIBUTION_CONFIDENCE_THRESHOLD = 0.75;

export const ERROR_ATTRIBUTION_SOURCES = [
  "deterministic",
  "rule",
  "llm",
  "teacher",
] as const;
export type ErrorAttributionSource = (typeof ERROR_ATTRIBUTION_SOURCES)[number];

export const ERROR_ATTRIBUTION_STATUSES = [
  "proposed",
  "active",
  "superseded",
  "rejected",
] as const;
export type ErrorAttributionStatus =
  (typeof ERROR_ATTRIBUTION_STATUSES)[number];

export const NEXT_LEARNING_ACTION_TYPES = [
  "review-lecture",
  "concept-check",
  "guided-example",
  "easier-code-task",
  "similar-code-task",
  "prerequisite-review",
  "spaced-review",
  "ask-teacher",
] as const;
export type NextLearningActionType =
  (typeof NEXT_LEARNING_ACTION_TYPES)[number];

export interface ExecutionCaseFactInput {
  caseId: string;
  description?: string;
  input?: string;
  verdict: "AC" | "WA" | "RE" | "TLE";
  expectedOutput: string;
  actualOutput?: string;
  errorType?: string;
  errorMessage?: string;
}

export interface ExecutionSnapshot {
  verdict: "AC" | "WA" | "RE" | "TLE";
  cases: ExecutionCaseFactInput[];
}

export type ExecutionFactSource = "deterministic" | "diff" | "rule";

export interface ExecutionFact {
  errorCode: string;
  source: ExecutionFactSource;
  confidence: number;
  evidenceRefs: EvidenceLabel[];
  caseIds: string[];
  explanation: string;
}

export interface ErrorAttribution {
  id: string;
  submissionId: string;
  studentId: string;
  errorCode: string;
  conceptId: string;
  confidence: number;
  secondaryConceptIds: string[];
  evidence: Record<string, unknown>;
  evidenceBundleId: string | null;
  evidenceReferences: EvidenceLabel[];
  source: ErrorAttributionSource;
  explanation: string;
  status: ErrorAttributionStatus;
  supersedesId: string | null;
  createdAt: number;
  reviewedAt: number | null;
  reviewer: string | null;
  version: number;
}

export type PublicErrorAttribution = Pick<
  ErrorAttribution,
  | "id"
  | "submissionId"
  | "errorCode"
  | "conceptId"
  | "secondaryConceptIds"
  | "confidence"
  | "evidenceReferences"
  | "source"
  | "explanation"
  | "status"
  | "createdAt"
  | "reviewedAt"
  | "version"
>;

export interface MasterySnapshot {
  mastery: number;
  confidence: number;
  status: "unstarted" | "learning" | "weak" | "proficient" | "mastered";
  lastEvidenceAt: number | null;
}

export interface RecommendationActivity {
  kpId: string;
  title: string;
  conceptIds: string[];
  difficulty: number;
  hasLecture: boolean;
  hasConceptCheck: boolean;
  hasExercise: boolean;
}

export interface RecommendationInput {
  now: number;
  currentKpId?: string;
  currentConceptId: string | null;
  currentMastery: MasterySnapshot;
  prerequisites: Array<{ conceptId: string; state: MasterySnapshot }>;
  successors?: Array<{ conceptId: string; state: MasterySnapshot }>;
  recentErrors: Array<{ errorCode: string; occurredAt: number }>;
  completedActivities: Set<string>;
  activities: RecommendationActivity[];
  currentDifficulty?: number;
  solutionExposed?: boolean;
  recentCodeFailed?: boolean;
}

export interface NextLearningAction {
  type: NextLearningActionType;
  targetModule: "lecture" | "concept-check" | "exercise";
  targetKpId: string | null;
  targetConceptId: string | null;
  reasonCode: string;
  why: string;
  href: string | null;
}

export interface NextLearningActionSet {
  primary: NextLearningAction | null;
  alternatives: NextLearningAction[];
}

export interface PublicCodeInsight {
  attribution: PublicErrorAttribution | null;
  affectedConceptIds: string[];
  recommendation: NextLearningActionSet;
  warning: string | null;
  evidence?: EvidenceBundle | null;
}
