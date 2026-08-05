import type Database from "better-sqlite3";
import { recordLearningEvidence, recordUnmappedRecord } from "./store";

interface AssessmentTagRow {
  concept_id: string;
  weight: number;
  expected_difficulty: number;
}

interface AdapterBase {
  studentId: string;
  kpId: string;
  occurredAt?: number;
  db?: Database.Database;
  allowHistorical?: boolean;
}

interface ExplainAdapterBase {
  studentId: string;
  kpId: string | null;
  occurredAt?: number;
  db?: Database.Database;
  allowHistorical?: boolean;
}

function tags(
  db: Database.Database,
  kpId: string,
  assessmentType: "concept_question" | "code_exercise",
  assessmentId: string,
): AssessmentTagRow[] {
  return db
    .prepare(
      `SELECT concept_id, weight, expected_difficulty
         FROM assessment_concept_tags
        WHERE kp_id = ? AND assessment_type = ? AND assessment_id = ?
        ORDER BY concept_id`,
    )
    .all(kpId, assessmentType, assessmentId) as AssessmentTagRow[];
}

function conceptIdsForKnowledgePoint(
  db: Database.Database,
  kpId: string,
): string[] {
  return (
    db
      .prepare(
        `SELECT concept_id FROM knowledge_point_concepts WHERE kp_id = ? ORDER BY concept_id`,
      )
      .all(kpId) as Array<{ concept_id: string }>
  ).map((row) => row.concept_id);
}

function occurredAt(value?: number): number {
  return value ?? Date.now();
}

function independenceFromHintLevel(
  hintLevel: number | undefined,
  solutionViewed = false,
): "independent" | "hint_1" | "hint_2" | "hint_3_plus" | "solution_exposed" {
  if (solutionViewed) return "solution_exposed";
  if (!hintLevel || hintLevel <= 0) return "independent";
  if (hintLevel === 1) return "hint_1";
  if (hintLevel === 2) return "hint_2";
  return "hint_3_plus";
}

export function recordLectureStarted(
  input: AdapterBase & { sessionId?: string },
): number {
  const db = input.db;
  if (!db)
    throw new Error("A database handle is required for lecture evidence");
  const concepts = conceptIdsForKnowledgePoint(db, input.kpId);
  if (concepts.length === 0) {
    recordUnmappedRecord({
      studentId: input.studentId,
      sourceType: "knowledge_point",
      sourceId: input.kpId,
      reasonCode: "missing_knowledge_point_concepts",
      details: { eventType: "lecture_started" },
      idempotencyKey: `live:lecture:${input.studentId}:${input.kpId}:unmapped`,
      db,
    });
    return 0;
  }
  let created = 0;
  for (const conceptId of concepts) {
    const result = recordLearningEvidence(
      {
        studentId: input.studentId,
        conceptId,
        sourceType: "knowledge_point",
        sourceId: input.sessionId ?? input.kpId,
        eventType: "lecture_started",
        correctness: null,
        score: null,
        difficulty: null,
        independenceLevel: "unknown",
        occurredAt: occurredAt(input.occurredAt),
        metadata: {
          mappingBasis: "knowledge_point_concepts",
          kpId: input.kpId,
        },
        idempotencyKey: `live:lecture:${input.sessionId ?? input.kpId}:${conceptId}`,
        allowHistorical: input.allowHistorical,
      },
      db,
    );
    if (result.inserted) created++;
  }
  return created;
}

export function recordLectureCompleted(
  input: AdapterBase & { sessionId: string },
): number {
  const db = input.db;
  if (!db)
    throw new Error("A database handle is required for lecture evidence");
  let created = 0;
  for (const conceptId of conceptIdsForKnowledgePoint(db, input.kpId)) {
    const result = recordLearningEvidence(
      {
        studentId: input.studentId,
        conceptId,
        sourceType: "knowledge_point",
        sourceId: input.sessionId,
        eventType: "lecture_completed",
        correctness: null,
        score: null,
        difficulty: null,
        independenceLevel: "unknown",
        occurredAt: occurredAt(input.occurredAt),
        metadata: {
          mappingBasis: "knowledge_point_concepts",
          kpId: input.kpId,
        },
        idempotencyKey: `live:lecture-completed:${input.sessionId}:${conceptId}`,
        allowHistorical: input.allowHistorical,
      },
      db,
    );
    if (result.inserted) created++;
  }
  return created;
}

export function recordConceptAttemptEvidence(
  input: AdapterBase & {
    attemptId: string;
    answers: Array<{ questionId: string; isCorrect: boolean }>;
  },
): number {
  const db = input.db;
  if (!db)
    throw new Error("A database handle is required for concept evidence");
  let created = 0;
  for (const answer of input.answers) {
    const assessmentTags = tags(
      db,
      input.kpId,
      "concept_question",
      answer.questionId,
    );
    if (assessmentTags.length === 0) {
      recordUnmappedRecord({
        studentId: input.studentId,
        sourceType: "concept_answer",
        sourceId: `${input.attemptId}:${answer.questionId}`,
        reasonCode: "missing_assessment_tags",
        details: { kpId: input.kpId, questionId: answer.questionId },
        idempotencyKey: `live:concept-unmapped:${input.attemptId}:${answer.questionId}`,
        db,
      });
      continue;
    }
    for (const tag of assessmentTags) {
      const result = recordLearningEvidence(
        {
          studentId: input.studentId,
          conceptId: tag.concept_id,
          sourceType: "concept_answer",
          sourceId: `${input.attemptId}:${answer.questionId}`,
          eventType: "concept_attempt",
          correctness: answer.isCorrect,
          score: answer.isCorrect ? 1 : 0,
          difficulty: tag.expected_difficulty,
          independenceLevel: "independent",
          occurredAt: occurredAt(input.occurredAt),
          metadata: {
            assessmentWeight: tag.weight,
            questionId: answer.questionId,
            correctnessBasis: "server_regraded_current_document",
          },
          idempotencyKey: `live:concept:${input.attemptId}:${answer.questionId}:${tag.concept_id}`,
          allowHistorical: input.allowHistorical,
        },
        db,
      );
      if (result.inserted) created++;
    }
  }
  return created;
}

function errorIdForCode(verdict: string, report?: unknown): string | null {
  if (verdict === "WA") return "wrong-output";
  if (verdict !== "RE") return null;
  if (report && typeof report === "object" && !Array.isArray(report)) {
    const cases = (report as { cases?: unknown }).cases;
    if (Array.isArray(cases)) {
      const hasSyntax = cases.some(
        (item) =>
          item &&
          typeof item === "object" &&
          typeof (item as { errorType?: unknown }).errorType === "string" &&
          /syntax|indentation/i.test((item as { errorType: string }).errorType),
      );
      if (hasSyntax) return "syntax-error";
    }
    return "runtime-error";
  }
  return "runtime-error";
}

export function recordCodeSubmissionEvidence(
  input: AdapterBase & {
    submissionId: string;
    verdict: string;
    passedCases: number;
    totalCases: number;
    hintLevel?: number;
    solutionViewed?: boolean;
    report?: unknown;
  },
): number {
  const db = input.db;
  if (!db) throw new Error("A database handle is required for code evidence");
  const assessmentTags = tags(db, input.kpId, "code_exercise", "exercise");
  if (assessmentTags.length === 0) {
    recordUnmappedRecord({
      studentId: input.studentId,
      sourceType: "code_submission",
      sourceId: input.submissionId,
      reasonCode: "missing_assessment_tags",
      details: { kpId: input.kpId },
      idempotencyKey: `live:code-unmapped:${input.submissionId}`,
      db,
    });
    return 0;
  }

  let created = 0;
  const passed = input.verdict === "AC";
  const score =
    input.totalCases > 0
      ? Math.max(0, Math.min(1, input.passedCases / input.totalCases))
      : 0;
  const independence = independenceFromHintLevel(
    input.hintLevel,
    input.solutionViewed,
  );
  for (const tag of assessmentTags) {
    const common = {
      studentId: input.studentId,
      conceptId: tag.concept_id,
      sourceType: "code_submission" as const,
      sourceId: input.submissionId,
      correctness: passed,
      score,
      difficulty: tag.expected_difficulty,
      independenceLevel: independence,
      occurredAt: occurredAt(input.occurredAt),
      metadata: {
        trustLevel: "client_local",
        assessmentWeight: tag.weight,
        verdict: input.verdict,
        passedCases: input.passedCases,
        totalCases: input.totalCases,
      },
      allowHistorical: input.allowHistorical,
    };
    const submission = recordLearningEvidence(
      {
        ...common,
        eventType: "code_submission",
        correctness: null,
        idempotencyKey: `live:code:${input.submissionId}:${tag.concept_id}:submission`,
      },
      db,
    );
    if (submission.inserted) created++;
    const result = recordLearningEvidence(
      {
        ...common,
        eventType: passed ? "code_test_passed" : "code_test_failed",
        idempotencyKey: `live:code:${input.submissionId}:${tag.concept_id}:result`,
      },
      db,
    );
    if (result.inserted) created++;
  }
  return created;
}

export function recordHintViewed(
  input: AdapterBase & { level: number; sourceId: string },
): number {
  const db = input.db;
  if (!db) throw new Error("A database handle is required for hint evidence");
  let created = 0;
  for (const conceptId of conceptIdsForKnowledgePoint(db, input.kpId)) {
    const result = recordLearningEvidence(
      {
        studentId: input.studentId,
        conceptId,
        sourceType: "knowledge_point",
        sourceId: input.sourceId,
        eventType: "hint_viewed",
        correctness: null,
        score: null,
        difficulty: null,
        independenceLevel: "unknown",
        occurredAt: occurredAt(input.occurredAt),
        metadata: { level: input.level },
        idempotencyKey: `live:hint:${input.sourceId}:${input.level}:${conceptId}`,
        allowHistorical: input.allowHistorical,
      },
      db,
    );
    if (result.inserted) created++;
  }
  return created;
}

export function recordExplainLearningEvidence(
  input: ExplainAdapterBase & {
    requestId: string;
    eventId: string;
    eventType:
      | "checkpoint_completed"
      | "code_run"
      | "trace_completed"
      | "hint_revealed"
      | "solution_revealed";
    payload: Record<string, unknown>;
    stepType?: string;
    allowHistorical?: boolean;
  },
): number {
  const db = input.db;
  if (!db)
    throw new Error("A database handle is required for explain evidence");
  const concepts = input.kpId
    ? conceptIdsForKnowledgePoint(db, input.kpId)
    : [];
  if (concepts.length !== 1) {
    recordUnmappedRecord({
      studentId: input.studentId,
      sourceType: "explain_event",
      sourceId: input.eventId,
      reasonCode:
        concepts.length === 0
          ? "missing_knowledge_point_concepts"
          : "ambiguous_knowledge_point_concepts",
      details: {
        requestId: input.requestId,
        kpId: input.kpId,
        eventType: input.eventType,
      },
      idempotencyKey: `live:explain-unmapped:${input.eventId}`,
      db,
    });
    return 0;
  }

  const conceptId = concepts[0];
  const common = {
    studentId: input.studentId,
    conceptId,
    sourceType: "explain_event" as const,
    sourceId: input.eventId,
    difficulty: null,
    occurredAt: occurredAt(input.occurredAt),
    metadata: { requestId: input.requestId, studio: true },
    allowHistorical: input.allowHistorical,
  };
  if (input.eventType === "hint_revealed") {
    const result = recordLearningEvidence(
      {
        ...common,
        eventType: "hint_viewed",
        correctness: null,
        score: null,
        independenceLevel: "unknown",
        metadata: { ...common.metadata, level: input.payload.level },
        idempotencyKey: `live:explain:${input.eventId}:hint`,
      },
      db,
    );
    return result.inserted ? 1 : 0;
  }
  if (input.eventType === "solution_revealed") {
    const result = recordLearningEvidence(
      {
        ...common,
        eventType: "solution_viewed",
        correctness: null,
        score: null,
        independenceLevel: "solution_exposed",
        idempotencyKey: `live:explain:${input.eventId}:solution`,
      },
      db,
    );
    return result.inserted ? 1 : 0;
  }
  if (input.eventType === "trace_completed") {
    const result = recordLearningEvidence(
      {
        ...common,
        eventType: "review_completed",
        correctness: null,
        score: null,
        independenceLevel: "unknown",
        idempotencyKey: `live:explain:${input.eventId}:trace`,
      },
      db,
    );
    return result.inserted ? 1 : 0;
  }
  if (input.eventType === "checkpoint_completed") {
    const result = recordLearningEvidence(
      {
        ...common,
        eventType:
          input.stepType === "review" ? "review_completed" : "concept_attempt",
        correctness: null,
        score: null,
        independenceLevel: "unknown",
        idempotencyKey: `live:explain:${input.eventId}:checkpoint`,
      },
      db,
    );
    return result.inserted ? 1 : 0;
  }

  const verdict = String(input.payload.verdict ?? "WA");
  const passedCases =
    typeof input.payload.passedCases === "number"
      ? input.payload.passedCases
      : 0;
  const totalCases =
    typeof input.payload.totalCases === "number" ? input.payload.totalCases : 0;
  const allPublicTestsPassed =
    input.payload.allPublicTestsPassed === true && verdict === "AC";
  const priorHints = db
    .prepare(
      "SELECT payload FROM explain_events WHERE request_id = ? AND type = 'hint_revealed'",
    )
    .all(input.requestId) as Array<{ payload: string }>;
  const hintLevel = priorHints.reduce((max, row) => {
    try {
      const level = (JSON.parse(row.payload) as { level?: unknown }).level;
      return typeof level === "number" && Number.isInteger(level)
        ? Math.max(max, level)
        : max;
    } catch {
      return max;
    }
  }, 0);
  const independence = independenceFromHintLevel(hintLevel);
  const score =
    totalCases > 0 ? Math.max(0, Math.min(1, passedCases / totalCases)) : 0;
  const submission = recordLearningEvidence(
    {
      ...common,
      eventType: "code_submission",
      correctness: null,
      score,
      independenceLevel: independence,
      metadata: { ...common.metadata, trustLevel: "client_local", verdict },
      idempotencyKey: `live:explain:${input.eventId}:submission`,
    },
    db,
  );
  const result = recordLearningEvidence(
    {
      ...common,
      eventType: allPublicTestsPassed ? "code_test_passed" : "code_test_failed",
      correctness: allPublicTestsPassed,
      score,
      independenceLevel: independence,
      metadata: { ...common.metadata, trustLevel: "client_local", verdict },
      idempotencyKey: `live:explain:${input.eventId}:result`,
    },
    db,
  );
  let created = Number(submission.inserted) + Number(result.inserted);
  const errorId = errorIdForCode(verdict, input.payload.report);
  if (errorId) {
    const error = recordLearningEvidence(
      {
        ...common,
        eventType: "error_attributed",
        correctness: false,
        score: 0,
        independenceLevel: "unknown",
        metadata: { ...common.metadata, errorId, verdict },
        idempotencyKey: `live:explain:${input.eventId}:error:${errorId}`,
        allowHistorical: input.allowHistorical,
      },
      db,
    );
    if (error.inserted) created++;
  }
  return created;
}
