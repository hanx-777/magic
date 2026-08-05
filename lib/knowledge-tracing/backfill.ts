import type Database from "better-sqlite3";
import { randomUUID } from "crypto";
import { getDb } from "@/lib/db";
import { CURRENT_ALGORITHM_VERSION } from "./algorithm";
import { recordLearningEvidence, recordUnmappedRecord } from "./store";
import {
  recordCodeSubmissionEvidence,
  recordExplainLearningEvidence,
} from "./progress-events";

const BACKFILL_VERSION = "legacy-backfill-v1";

export interface BackfillResult {
  runId: string;
  eventsCreated: number;
  unmappedCount: number;
}

interface AssessmentTagRow {
  assessment_id: string;
  concept_id: string;
  weight: number;
  expected_difficulty: number;
}

interface KnowledgePointDoc {
  conceptCheck?: Array<{
    id?: string;
    answer?: string[];
  }>;
  difficulty?: number;
}

function parseDocument(raw: string): KnowledgePointDoc | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    return value as KnowledgePointDoc;
  } catch {
    return null;
  }
}

function parseStringArray(raw: string): string[] | null {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) &&
      value.every((item) => typeof item === "string")
      ? value
      : null;
  } catch {
    return null;
  }
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((value, i) => value === sortedB[i]);
}

function assessmentTags(
  db: Database.Database,
  kpId: string,
  type: "concept_question" | "code_exercise",
  assessmentId: string,
): AssessmentTagRow[] {
  return db
    .prepare(
      `SELECT assessment_id, concept_id, weight, expected_difficulty
         FROM assessment_concept_tags
        WHERE kp_id = ? AND assessment_type = ? AND assessment_id = ?
        ORDER BY concept_id`,
    )
    .all(kpId, type, assessmentId) as AssessmentTagRow[];
}

function unmapped(
  db: Database.Database,
  input: {
    studentId: string;
    sourceType: string;
    sourceId: string;
    reasonCode: string;
    details: Record<string, unknown>;
  },
): number {
  recordUnmappedRecord({
    ...input,
    idempotencyKey: `${BACKFILL_VERSION}:${input.sourceType}:${input.sourceId}:${input.reasonCode}`,
    db,
  });
  return 1;
}

function processLectureProgress(db: Database.Database): {
  eventsCreated: number;
  unmappedCount: number;
} {
  let eventsCreated = 0;
  let unmappedCount = 0;
  const rows = db
    .prepare(
      `SELECT p.student_id, p.kp_id, p.first_seen_at, p.last_active_at
         FROM kp_progress p
        WHERE p.lecture_finished = 1
        ORDER BY p.student_id, p.kp_id`,
    )
    .all() as Array<{
    student_id: string;
    kp_id: string;
    first_seen_at: number;
    last_active_at: number;
  }>;
  for (const row of rows) {
    const concepts = db
      .prepare(
        `SELECT concept_id FROM knowledge_point_concepts WHERE kp_id = ? ORDER BY concept_id`,
      )
      .all(row.kp_id) as Array<{ concept_id: string }>;
    if (concepts.length === 0) {
      unmappedCount += unmapped(db, {
        studentId: row.student_id,
        sourceType: "knowledge_point",
        sourceId: row.kp_id,
        reasonCode: "missing_knowledge_point_concepts",
        details: { legacyTable: "kp_progress", field: "lecture_finished" },
      });
      continue;
    }
    for (const concept of concepts) {
      const result = recordLearningEvidence(
        {
          studentId: row.student_id,
          conceptId: concept.concept_id,
          sourceType: "knowledge_point",
          sourceId: row.kp_id,
          eventType: "lecture_started",
          correctness: null,
          score: null,
          difficulty: null,
          independenceLevel: "unknown",
          occurredAt: row.first_seen_at || row.last_active_at,
          metadata: { legacy: true, mappingBasis: "knowledge_point_concepts" },
          idempotencyKey: `${BACKFILL_VERSION}:lecture:${row.student_id}:${row.kp_id}:${concept.concept_id}`,
          allowHistorical: true,
        },
        db,
      );
      if (result.inserted) eventsCreated++;
    }
  }
  return { eventsCreated, unmappedCount };
}

function processConceptAttempts(db: Database.Database): {
  eventsCreated: number;
  unmappedCount: number;
} {
  let eventsCreated = 0;
  let unmappedCount = 0;
  const rows = db
    .prepare(
      `SELECT a.id, a.student_id, a.kp_id, a.created_at, a.correct_count, a.total,
              kp.doc
         FROM concept_attempts a
         JOIN knowledge_points kp ON kp.id = a.kp_id
        ORDER BY a.created_at, a.id`,
    )
    .all() as Array<{
    id: string;
    student_id: string;
    kp_id: string;
    created_at: number;
    correct_count: number;
    total: number;
    doc: string;
  }>;
  const answerRows = db.prepare(
    `SELECT question_id, selected FROM concept_answers WHERE attempt_id = ? ORDER BY question_id`,
  );
  for (const row of rows) {
    const document = parseDocument(row.doc);
    const answers = answerRows.all(row.id) as Array<{
      question_id: string;
      selected: string;
    }>;
    for (const answer of answers) {
      const tags = assessmentTags(
        db,
        row.kp_id,
        "concept_question",
        answer.question_id,
      );
      const question = document?.conceptCheck?.find(
        (candidate) => candidate.id === answer.question_id,
      );
      const selected = parseStringArray(answer.selected);
      if (
        tags.length === 0 ||
        !question ||
        !Array.isArray(question.answer) ||
        !selected
      ) {
        unmappedCount += unmapped(db, {
          studentId: row.student_id,
          sourceType: "concept_answer",
          sourceId: `${row.id}:${answer.question_id}`,
          reasonCode:
            tags.length === 0
              ? "missing_assessment_tags"
              : "question_cannot_be_regraded",
          details: { kpId: row.kp_id, questionId: answer.question_id },
        });
        continue;
      }
      const correct = arraysEqual(selected, question.answer);
      for (const tag of tags) {
        const result = recordLearningEvidence(
          {
            studentId: row.student_id,
            conceptId: tag.concept_id,
            sourceType: "concept_answer",
            sourceId: `${row.id}:${answer.question_id}`,
            eventType: "concept_attempt",
            correctness: correct,
            score: correct ? 1 : 0,
            difficulty: tag.expected_difficulty,
            independenceLevel: "unknown",
            occurredAt: row.created_at,
            metadata: {
              legacy: true,
              correctnessBasis: "server_regraded_current_document",
              assessmentWeight: tag.weight,
              questionId: answer.question_id,
            },
            idempotencyKey: `${BACKFILL_VERSION}:concept:${row.id}:${answer.question_id}:${tag.concept_id}`,
            allowHistorical: true,
          },
          db,
        );
        if (result.inserted) eventsCreated++;
      }
    }
  }
  return { eventsCreated, unmappedCount };
}

function processCodeSubmissions(db: Database.Database): {
  eventsCreated: number;
  unmappedCount: number;
} {
  let eventsCreated = 0;
  let unmappedCount = 0;
  const rows = db
    .prepare(
      `SELECT id, student_id, kp_id, verdict, passed_cases, total_cases, created_at
         FROM code_submissions ORDER BY created_at, id`,
    )
    .all() as Array<{
    id: string;
    student_id: string;
    kp_id: string;
    verdict: string;
    passed_cases: number;
    total_cases: number;
    created_at: number;
  }>;
  for (const row of rows) {
    const tags = assessmentTags(db, row.kp_id, "code_exercise", "exercise");
    if (tags.length === 0) {
      unmappedCount += unmapped(db, {
        studentId: row.student_id,
        sourceType: "code_submission",
        sourceId: row.id,
        reasonCode: "missing_assessment_tags",
        details: { kpId: row.kp_id },
      });
      continue;
    }
    eventsCreated += recordCodeSubmissionEvidence({
      studentId: row.student_id,
      kpId: row.kp_id,
      submissionId: row.id,
      verdict: row.verdict,
      passedCases: row.passed_cases,
      totalCases: row.total_cases,
      occurredAt: row.created_at,
      allowHistorical: true,
      db,
    });
  }
  return { eventsCreated, unmappedCount };
}

function processExplainEvents(db: Database.Database): {
  eventsCreated: number;
  unmappedCount: number;
} {
  let eventsCreated = 0;
  let unmappedCount = 0;
  const rows = db
    .prepare(
      `SELECT id, request_id, student_id, type, payload, created_at
         FROM explain_events
        ORDER BY created_at, id`,
    )
    .all() as Array<{
    id: string;
    request_id: string;
    student_id: string;
    type: string;
    payload: string;
    created_at: number;
  }>;
  const sessions = db.prepare(
    "SELECT kp_id FROM explain_requests WHERE id = ?",
  );

  for (const row of rows) {
    if (row.type === "validation_passed") continue;
    if (
      row.type !== "checkpoint_completed" &&
      row.type !== "code_run" &&
      row.type !== "trace_completed" &&
      row.type !== "hint_revealed" &&
      row.type !== "solution_revealed"
    ) {
      unmappedCount += unmapped(db, {
        studentId: row.student_id,
        sourceType: "explain_event",
        sourceId: row.id,
        reasonCode: "unsupported_explain_event",
        details: { eventType: row.type, requestId: row.request_id },
      });
      continue;
    }

    const session = sessions.get(row.request_id) as
      | { kp_id: string | null }
      | undefined;
    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(row.payload);
      payload =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch {
      unmappedCount += unmapped(db, {
        studentId: row.student_id,
        sourceType: "explain_event",
        sourceId: row.id,
        reasonCode: "invalid_event_payload",
        details: { requestId: row.request_id },
      });
      continue;
    }

    eventsCreated += recordExplainLearningEvidence({
      studentId: row.student_id,
      requestId: row.request_id,
      kpId: session?.kp_id ?? null,
      eventId: row.id,
      eventType: row.type,
      payload,
      occurredAt: row.created_at,
      allowHistorical: true,
      db,
    });
  }

  return { eventsCreated, unmappedCount };
}

export function backfillLegacyEvidence(
  db: Database.Database = getDb(),
): BackfillResult {
  const runId = randomUUID();
  const startedAt = Date.now();
  db.prepare(
    `INSERT INTO knowledge_tracking_backfill_runs
      (id, scope, source_version, algorithm_version, status, started_at)
     VALUES (?, ?, ?, ?, 'running', ?)`,
  ).run(
    runId,
    "legacy-progress-and-explain",
    BACKFILL_VERSION,
    CURRENT_ALGORITHM_VERSION,
    startedAt,
  );
  try {
    const run = db.transaction(() => {
      const lecture = processLectureProgress(db);
      const concepts = processConceptAttempts(db);
      const code = processCodeSubmissions(db);
      const explain = processExplainEvents(db);
      const eventsCreated =
        lecture.eventsCreated +
        concepts.eventsCreated +
        code.eventsCreated +
        explain.eventsCreated;
      const unmappedCount =
        lecture.unmappedCount +
        concepts.unmappedCount +
        code.unmappedCount +
        explain.unmappedCount;
      db.prepare(
        `UPDATE knowledge_tracking_backfill_runs
            SET status = 'completed', completed_at = ?, events_created = ?, unmapped_count = ?
          WHERE id = ?`,
      ).run(Date.now(), eventsCreated, unmappedCount, runId);
      return { runId, eventsCreated, unmappedCount };
    });
    return run();
  } catch (error) {
    db.prepare(
      `UPDATE knowledge_tracking_backfill_runs
          SET status = 'failed', completed_at = ?, error_message = ?
        WHERE id = ?`,
    ).run(
      Date.now(),
      error instanceof Error ? error.message : String(error),
      runId,
    );
    throw error;
  }
}

export function ensureLegacyEvidenceBackfilled(
  db: Database.Database = getDb(),
): void {
  const existing = db
    .prepare(
      `SELECT id FROM knowledge_tracking_backfill_runs
        WHERE source_version = ? AND status = 'completed'
        ORDER BY completed_at DESC LIMIT 1`,
    )
    .get(BACKFILL_VERSION);
  if (!existing) backfillLegacyEvidence(db);
}
