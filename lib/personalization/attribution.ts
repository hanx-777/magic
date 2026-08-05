import type { EvidenceLabel } from "@/lib/knowledge-base/types";
import {
  ATTRIBUTION_CONFIDENCE_THRESHOLD,
  type ErrorAttribution,
  type ExecutionFact,
} from "./types";

export function chooseAttributionProposal(input: {
  studentId: string;
  submissionId: string;
  facts: ExecutionFact[];
  errorConceptMappings: Record<string, string[]>;
  allowedConceptIds: string[];
  evidenceBundleId: string | null;
  createdAt?: number;
}): Omit<ErrorAttribution, "id"> | null {
  const fact = input.facts[0];
  if (!fact) return null;
  const allowed = new Set(input.allowedConceptIds);
  const mapped = (input.errorConceptMappings[fact.errorCode] ?? []).filter(
    (id) => allowed.has(id),
  );
  if (mapped.length !== 1) return null;
  const conceptId = mapped[0];

  const evidenceReferences = [...new Set(fact.evidenceRefs)] as EvidenceLabel[];
  const now = input.createdAt ?? Date.now();
  return {
    submissionId: input.submissionId,
    studentId: input.studentId,
    errorCode: fact.errorCode,
    conceptId,
    confidence: fact.confidence,
    secondaryConceptIds: [],
    evidence: {
      caseIds: fact.caseIds,
      source: fact.source,
      explanation: fact.explanation,
    },
    evidenceBundleId: input.evidenceBundleId,
    evidenceReferences,
    source: fact.source === "deterministic" ? "deterministic" : "rule",
    explanation: fact.explanation,
    status:
      fact.confidence >= ATTRIBUTION_CONFIDENCE_THRESHOLD
        ? "active"
        : "proposed",
    supersedesId: null,
    createdAt: now,
    reviewedAt: null,
    reviewer: null,
    version: 1,
  };
}
