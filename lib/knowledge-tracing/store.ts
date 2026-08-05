import { randomUUID } from "crypto";
import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";
import { listPublishedKnowledgeConcepts } from "@/lib/knowledge/store";
import { CURRENT_ALGORITHM_VERSION, replayMasteryEvents } from "./algorithm";
import type {
  ConceptMasteryState,
  IndependenceLevel,
  LearningEvidenceEvent,
  LearningEvidenceEventType,
  LearningEvidenceSourceType,
  MasteryChangeLog,
  MasteryStatus,
} from "./types";
import {
  INDEPENDENCE_LEVELS,
  LEARNING_EVIDENCE_EVENT_TYPES,
  LEARNING_EVIDENCE_SOURCE_TYPES,
} from "./types";

export interface LearningEvidenceInput {
  id?: string;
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
  allowHistorical?: boolean;
  errorAttributionId?: string;
}

export interface RecordedEvidence {
  event: LearningEvidenceEvent;
  inserted: boolean;
  state: ConceptMasteryState | null;
}

interface EvidenceRow {
  id: string;
  student_id: string;
  concept_id: string;
  source_type: LearningEvidenceSourceType;
  source_id: string;
  event_type: LearningEvidenceEventType;
  correctness: number | null;
  score: number | null;
  difficulty: number | null;
  independence_level: IndependenceLevel;
  occurred_at: number;
  metadata: string;
  idempotency_key: string;
  error_attribution_id: string | null;
}

interface StateRow {
  student_id: string;
  concept_id: string;
  mastery: number;
  confidence: number;
  evidence_count: number;
  status: MasteryStatus;
  last_evidence_at: number | null;
  updated_at: number;
  version: number;
  algorithm_version: string;
}

interface ChangeLogRow {
  id: string;
  student_id: string;
  concept_id: string;
  evidence_event_id: string;
  before_mastery: number;
  after_mastery: number;
  before_confidence: number;
  after_confidence: number;
  before_status: MasteryStatus;
  after_status: MasteryStatus;
  reason_code: string;
  algorithm_version: string;
  occurred_at: number;
  created_at: number;
}

export class LearningEvidenceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LearningEvidenceValidationError";
  }
}

export class LearningEvidenceIdempotencyConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LearningEvidenceIdempotencyConflictError";
  }
}

function toEvent(row: EvidenceRow): LearningEvidenceEvent {
  const metadata = JSON.parse(row.metadata) as Record<string, unknown>;
  return {
    id: row.id,
    studentId: row.student_id,
    conceptId: row.concept_id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    eventType: row.event_type,
    correctness: row.correctness === null ? null : row.correctness === 1,
    score: row.score,
    difficulty: row.difficulty,
    independenceLevel: row.independence_level,
    occurredAt: row.occurred_at,
    metadata,
    idempotencyKey: row.idempotency_key,
    ...(row.error_attribution_id
      ? { errorAttributionId: row.error_attribution_id }
      : {}),
  };
}

function stateFromRow(row: StateRow, recentDelta: number): ConceptMasteryState {
  return {
    studentId: row.student_id,
    conceptId: row.concept_id,
    mastery: row.mastery,
    confidence: row.confidence,
    evidenceCount: row.evidence_count,
    status: row.status,
    lastEvidenceAt: row.last_evidence_at,
    updatedAt: row.updated_at,
    version: row.version,
    algorithmVersion: row.algorithm_version,
    recentDelta,
  };
}

function validateInput(
  input: LearningEvidenceInput,
  db: Database.Database,
): void {
  if (!input.studentId || !input.conceptId || !input.sourceId)
    throw new LearningEvidenceValidationError(
      "Evidence identifiers are required",
    );
  if (!LEARNING_EVIDENCE_SOURCE_TYPES.includes(input.sourceType))
    throw new LearningEvidenceValidationError("Unknown evidence source type");
  if (!LEARNING_EVIDENCE_EVENT_TYPES.includes(input.eventType))
    throw new LearningEvidenceValidationError("Unknown evidence event type");
  if (!INDEPENDENCE_LEVELS.includes(input.independenceLevel))
    throw new LearningEvidenceValidationError("Unknown independence level");
  if (!Number.isInteger(input.occurredAt) || input.occurredAt <= 0)
    throw new LearningEvidenceValidationError(
      "occurredAt must be a positive integer",
    );
  if (!input.allowHistorical && input.occurredAt > Date.now() + 5 * 60 * 1000)
    throw new LearningEvidenceValidationError(
      "occurredAt is too far in the future",
    );
  if (
    input.score !== null &&
    (!Number.isFinite(input.score) || input.score < 0 || input.score > 1)
  )
    throw new LearningEvidenceValidationError("score must be between 0 and 1");
  if (
    input.difficulty !== null &&
    (!Number.isInteger(input.difficulty) ||
      input.difficulty < 1 ||
      input.difficulty > 5)
  )
    throw new LearningEvidenceValidationError(
      "difficulty must be between 1 and 5",
    );
  if (!input.idempotencyKey || input.idempotencyKey.length > 200)
    throw new LearningEvidenceValidationError("idempotencyKey is invalid");
  const metadataJson = JSON.stringify(input.metadata);
  if (!metadataJson || metadataJson.length > 16000)
    throw new LearningEvidenceValidationError(
      "metadata is invalid or too large",
    );
  const student = db
    .prepare("SELECT id FROM students WHERE id = ?")
    .get(input.studentId);
  if (!student)
    throw new LearningEvidenceValidationError("Student does not exist");
  const concept = db
    .prepare("SELECT status FROM knowledge_concepts WHERE id = ?")
    .get(input.conceptId) as { status: string } | undefined;
  if (!concept)
    throw new LearningEvidenceValidationError("Concept does not exist");
  if (!input.allowHistorical && concept.status !== "published")
    throw new LearningEvidenceValidationError("Concept is not published");
  if (input.errorAttributionId) {
    const attribution = db
      .prepare(
        "SELECT status, concept_id, student_id FROM error_attributions WHERE id = ?",
      )
      .get(input.errorAttributionId) as
      | { status: string; concept_id: string; student_id: string }
      | undefined;
    if (
      !attribution ||
      attribution.status !== "active" ||
      attribution.concept_id !== input.conceptId ||
      attribution.student_id !== input.studentId
    ) {
      throw new LearningEvidenceValidationError(
        "Error attribution is not active for this evidence",
      );
    }
  }
}

function recentDeltaFor(
  db: Database.Database,
  studentId: string,
  conceptId: string,
): number {
  const row = db
    .prepare(
      `SELECT after_mastery - before_mastery AS delta
         FROM mastery_change_logs
        WHERE student_id = ? AND concept_id = ? AND algorithm_version = ?
        ORDER BY occurred_at DESC, id DESC LIMIT 1`,
    )
    .get(studentId, conceptId, CURRENT_ALGORITHM_VERSION) as
    | { delta: number }
    | undefined;
  return row?.delta ?? 0;
}

function markMatchingLearningActionsCompleted(
  db: Database.Database,
  input: LearningEvidenceInput,
): void {
  const targetModule =
    input.eventType === "lecture_completed"
      ? "lecture"
      : input.eventType === "concept_attempt"
        ? "concept-check"
        : input.eventType === "code_test_passed"
          ? "exercise"
          : null;
  if (!targetModule) return;
  const sourceRow =
    input.sourceType === "code_submission"
      ? (db
          .prepare("SELECT kp_id FROM code_submissions WHERE id = ?")
          .get(input.sourceId) as { kp_id: string } | undefined)
      : input.sourceType === "concept_answer"
        ? (db
            .prepare("SELECT kp_id FROM concept_attempts WHERE id = ?")
            .get(input.sourceId.split(":", 1)[0]) as
            | { kp_id: string }
            | undefined)
        : null;
  const metadataKpId =
    typeof input.metadata.kpId === "string" ? input.metadata.kpId : null;
  const kpId =
    sourceRow?.kp_id ??
    metadataKpId ??
    (input.sourceType === "knowledge_point" ? input.sourceId : null);
  if (!kpId) return;
  db.prepare(
    `UPDATE next_learning_actions
        SET status = 'completed', completed_at = ?
      WHERE status = 'active'
        AND target_kp_id = ?
        AND target_module = ?
        AND set_id IN (
          SELECT id FROM next_learning_action_sets
           WHERE student_id = ? AND status = 'active'
        )`,
  ).run(Date.now(), kpId, targetModule, input.studentId);
  db.prepare(
    `UPDATE next_learning_action_sets
        SET status = 'completed'
      WHERE status = 'active'
        AND student_id = ?
        AND id IN (
          SELECT set_id FROM next_learning_actions
           GROUP BY set_id
          HAVING SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) = 0
        )`,
  ).run(input.studentId);
}

function getStateInTransaction(
  db: Database.Database,
  studentId: string,
  conceptId: string,
): ConceptMasteryState | null {
  const row = db
    .prepare(
      `SELECT student_id, concept_id, mastery, confidence, evidence_count,
              status, last_evidence_at, updated_at, version, algorithm_version
         FROM concept_mastery_states
        WHERE student_id = ? AND concept_id = ?`,
    )
    .get(studentId, conceptId) as StateRow | undefined;
  return row
    ? stateFromRow(row, recentDeltaFor(db, studentId, conceptId))
    : null;
}

function recomputeConceptInTransaction(
  db: Database.Database,
  studentId: string,
  conceptId: string,
): ConceptMasteryState | null {
  const rows = db
    .prepare(
      `SELECT id, student_id, concept_id, source_type, source_id, event_type,
              correctness, score, difficulty, independence_level, occurred_at,
              metadata, idempotency_key, error_attribution_id
         FROM learning_evidence_events
        WHERE student_id = ? AND concept_id = ?
          AND (error_attribution_id IS NULL OR EXISTS (
            SELECT 1 FROM error_attributions ea
             WHERE ea.id = learning_evidence_events.error_attribution_id
               AND ea.status = 'active'
          ))
        ORDER BY occurred_at, id`,
    )
    .all(studentId, conceptId) as EvidenceRow[];
  if (rows.length === 0) {
    db.prepare(
      "DELETE FROM concept_mastery_states WHERE student_id = ? AND concept_id = ?",
    ).run(studentId, conceptId);
    db.prepare(
      "DELETE FROM mastery_change_logs WHERE student_id = ? AND concept_id = ? AND algorithm_version = ?",
    ).run(studentId, conceptId, CURRENT_ALGORITHM_VERSION);
    return null;
  }

  const replay = replayMasteryEvents(rows.map(toEvent));
  const previous = db
    .prepare(
      "SELECT version FROM concept_mastery_states WHERE student_id = ? AND concept_id = ?",
    )
    .get(studentId, conceptId) as { version: number } | undefined;
  const version = (previous?.version ?? 0) + 1;
  const now = Date.now();
  db.prepare(
    "DELETE FROM mastery_change_logs WHERE student_id = ? AND concept_id = ? AND algorithm_version = ?",
  ).run(studentId, conceptId, CURRENT_ALGORITHM_VERSION);

  db.prepare(
    `INSERT INTO concept_mastery_states
      (student_id, concept_id, mastery, confidence, evidence_count, status,
       last_evidence_at, updated_at, version, algorithm_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, concept_id) DO UPDATE SET
       mastery = excluded.mastery,
       confidence = excluded.confidence,
       evidence_count = excluded.evidence_count,
       status = excluded.status,
       last_evidence_at = excluded.last_evidence_at,
       updated_at = excluded.updated_at,
       version = excluded.version,
       algorithm_version = excluded.algorithm_version`,
  ).run(
    studentId,
    conceptId,
    replay.mastery,
    replay.confidence,
    replay.evidenceCount,
    replay.status,
    replay.lastEvidenceAt,
    now,
    version,
    replay.algorithmVersion,
  );

  const insertLog = db.prepare(
    `INSERT OR REPLACE INTO mastery_change_logs
      (id, student_id, concept_id, evidence_event_id, before_mastery,
       after_mastery, before_confidence, after_confidence, before_status,
       after_status, reason_code, algorithm_version, occurred_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const log of replay.changeLogs) {
    insertLog.run(
      log.id,
      log.studentId,
      log.conceptId,
      log.evidenceEventId,
      log.beforeMastery,
      log.afterMastery,
      log.beforeConfidence,
      log.afterConfidence,
      log.beforeStatus,
      log.afterStatus,
      log.reasonCode,
      log.algorithmVersion,
      log.occurredAt,
      now,
    );
  }
  return getStateInTransaction(db, studentId, conceptId);
}

export function recordLearningEvidence(
  input: LearningEvidenceInput,
  db: Database.Database = getDb(),
): RecordedEvidence {
  validateInput(input, db);
  const run = db.transaction(() => {
    const existing = db
      .prepare(
        `SELECT id, student_id, concept_id, source_type, source_id, event_type,
                correctness, score, difficulty, independence_level, occurred_at,
                metadata, idempotency_key, error_attribution_id
           FROM learning_evidence_events
          WHERE student_id = ? AND idempotency_key = ?`,
      )
      .get(input.studentId, input.idempotencyKey) as EvidenceRow | undefined;
    if (existing) {
      const same =
        existing.concept_id === input.conceptId &&
        existing.event_type === input.eventType &&
        existing.source_id === input.sourceId;
      if (!same)
        throw new LearningEvidenceIdempotencyConflictError(
          "The idempotency key belongs to a different evidence event",
        );
      return {
        event: toEvent(existing),
        inserted: false,
        state: getStateInTransaction(db, input.studentId, input.conceptId),
      };
    }

    const id = input.id ?? randomUUID();
    const createdAt = Date.now();
    db.prepare(
      `INSERT INTO learning_evidence_events
        (id, student_id, concept_id, source_type, source_id, event_type,
         correctness, score, difficulty, independence_level, occurred_at,
         metadata, idempotency_key, created_at, error_attribution_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.studentId,
      input.conceptId,
      input.sourceType,
      input.sourceId,
      input.eventType,
      input.correctness === null ? null : input.correctness ? 1 : 0,
      input.score,
      input.difficulty,
      input.independenceLevel,
      input.occurredAt,
      JSON.stringify(input.metadata),
      input.idempotencyKey,
      createdAt,
      input.errorAttributionId ?? null,
    );
    markMatchingLearningActionsCompleted(db, input);
    const state = recomputeConceptInTransaction(
      db,
      input.studentId,
      input.conceptId,
    );
    const event = db
      .prepare("SELECT * FROM learning_evidence_events WHERE id = ?")
      .get(id) as EvidenceRow;
    return { event: toEvent(event), inserted: true, state };
  });
  return run();
}

export function getConceptMasteryState(
  studentId: string,
  conceptId: string,
  db: Database.Database = getDb(),
): ConceptMasteryState | null {
  return getStateInTransaction(db, studentId, conceptId);
}

export function listStudentMastery(
  studentId: string,
  db: Database.Database = getDb(),
): ConceptMasteryState[] {
  const stored = new Map(
    (
      db
        .prepare(
          `SELECT student_id, concept_id, mastery, confidence, evidence_count,
                  status, last_evidence_at, updated_at, version, algorithm_version
             FROM concept_mastery_states WHERE student_id = ?`,
        )
        .all(studentId) as StateRow[]
    ).map(
      (row) =>
        [
          row.concept_id,
          stateFromRow(row, recentDeltaFor(db, studentId, row.concept_id)),
        ] as const,
    ),
  );
  return listPublishedKnowledgeConcepts().map(
    (concept) =>
      stored.get(concept.id) ?? {
        studentId,
        conceptId: concept.id,
        mastery: 0,
        confidence: 0,
        evidenceCount: 0,
        status: "unstarted",
        lastEvidenceAt: null,
        updatedAt: 0,
        version: 0,
        algorithmVersion: CURRENT_ALGORITHM_VERSION,
        recentDelta: 0,
      },
  );
}

export function listLearningEvidence(
  studentId: string,
  conceptId?: string,
  db: Database.Database = getDb(),
): LearningEvidenceEvent[] {
  const rows = conceptId
    ? db
        .prepare(
          `SELECT id, student_id, concept_id, source_type, source_id, event_type,
                  correctness, score, difficulty, independence_level, occurred_at,
                  metadata, idempotency_key
             FROM learning_evidence_events
            WHERE student_id = ? AND concept_id = ?
            ORDER BY occurred_at, id`,
        )
        .all(studentId, conceptId)
    : db
        .prepare(
          `SELECT id, student_id, concept_id, source_type, source_id, event_type,
                  correctness, score, difficulty, independence_level, occurred_at,
                  metadata, idempotency_key
             FROM learning_evidence_events
            WHERE student_id = ? ORDER BY occurred_at, id`,
        )
        .all(studentId);
  return (rows as EvidenceRow[]).map(toEvent);
}

export function listMasteryChangeLogs(
  studentId: string,
  conceptId: string,
  db: Database.Database = getDb(),
): MasteryChangeLog[] {
  const rows = db
    .prepare(
      `SELECT id, student_id, concept_id, evidence_event_id, before_mastery,
              after_mastery, before_confidence, after_confidence, before_status,
              after_status, reason_code, algorithm_version, occurred_at, created_at
         FROM mastery_change_logs
        WHERE student_id = ? AND concept_id = ?
        ORDER BY occurred_at, id`,
    )
    .all(studentId, conceptId) as ChangeLogRow[];
  return rows.map((row) => ({
    id: row.id,
    studentId: row.student_id,
    conceptId: row.concept_id,
    evidenceEventId: row.evidence_event_id,
    beforeMastery: row.before_mastery,
    afterMastery: row.after_mastery,
    beforeConfidence: row.before_confidence,
    afterConfidence: row.after_confidence,
    beforeStatus: row.before_status,
    afterStatus: row.after_status,
    reasonCode: row.reason_code,
    algorithmVersion: row.algorithm_version,
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
  }));
}

export function recomputeConceptMastery(
  studentId: string,
  conceptId: string,
  db: Database.Database = getDb(),
): ConceptMasteryState | null {
  const run = db.transaction(() =>
    recomputeConceptInTransaction(db, studentId, conceptId),
  );
  return run();
}

export function recomputeStudentMastery(
  studentId: string,
  db: Database.Database = getDb(),
): ConceptMasteryState[] {
  const conceptIds = db
    .prepare(
      `SELECT DISTINCT concept_id FROM learning_evidence_events WHERE student_id = ? ORDER BY concept_id`,
    )
    .all(studentId) as Array<{ concept_id: string }>;
  const run = db.transaction(() =>
    conceptIds
      .map((row) =>
        recomputeConceptInTransaction(db, studentId, row.concept_id),
      )
      .filter((state): state is ConceptMasteryState => state !== null),
  );
  return run();
}

export function recomputeAllStudents(
  db: Database.Database = getDb(),
  includeDisabled = false,
): number {
  const students = db
    .prepare(
      includeDisabled
        ? "SELECT id FROM students ORDER BY id"
        : "SELECT id FROM students WHERE disabled_at IS NULL ORDER BY id",
    )
    .all() as Array<{ id: string }>;
  let count = 0;
  for (const student of students)
    count += recomputeStudentMastery(student.id, db).length;
  return count;
}

export function recordUnmappedRecord(input: {
  studentId?: string;
  sourceType: string;
  sourceId: string;
  reasonCode: string;
  details: Record<string, unknown>;
  idempotencyKey: string;
  db?: Database.Database;
}): void {
  const db = input.db ?? getDb();
  db.prepare(
    `INSERT INTO knowledge_tracking_unmapped_records
      (id, student_id, source_type, source_id, reason_code, details,
       idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(idempotency_key) DO UPDATE SET resolved_at = NULL`,
  ).run(
    randomUUID(),
    input.studentId ?? null,
    input.sourceType,
    input.sourceId,
    input.reasonCode,
    JSON.stringify(input.details),
    input.idempotencyKey,
    Date.now(),
  );
}
