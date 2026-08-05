import { randomUUID } from "crypto";
import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";
import {
  getConceptMasteryState,
  recomputeConceptMastery,
  recordLearningEvidence,
} from "@/lib/knowledge-tracing/store";
import { knowledgePointSchema } from "@/lib/kp/schema";
import { buildNextLearningActions } from "./recommendations";
import type {
  PublicErrorAttribution,
  ErrorAttribution,
  ErrorAttributionSource,
  ErrorAttributionStatus,
  NextLearningAction,
  NextLearningActionSet,
  RecommendationActivity,
} from "./types";

interface AttributionInput {
  id?: string;
  studentId: string;
  submissionId: string;
  errorCode: string;
  conceptId: string;
  confidence: number;
  secondaryConceptIds?: string[];
  evidence: Record<string, unknown>;
  evidenceBundleId?: string | null;
  evidenceReferences: string[];
  source: ErrorAttributionSource;
  explanation: string;
  status: ErrorAttributionStatus;
  supersedesId?: string | null;
  db?: Database.Database;
}

interface AttributionRow {
  id: string;
  submission_id: string;
  student_id: string;
  error_code: string;
  concept_id: string;
  confidence: number;
  evidence: string;
  evidence_bundle_id: string | null;
  evidence_references: string;
  source: ErrorAttributionSource;
  explanation: string;
  status: ErrorAttributionStatus;
  supersedes_id: string | null;
  created_at: number;
  reviewed_at: number | null;
  reviewer: string | null;
  version: number;
}

export class AttributionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttributionValidationError";
  }
}

function fromRow(row: AttributionRow, db: Database.Database): ErrorAttribution {
  const secondaryConceptIds = (
    db
      .prepare(
        "SELECT concept_id FROM error_attribution_secondary_concepts WHERE attribution_id = ? ORDER BY sort_order, concept_id",
      )
      .all(row.id) as Array<{ concept_id: string }>
  ).map((item) => item.concept_id);
  return {
    id: row.id,
    submissionId: row.submission_id,
    studentId: row.student_id,
    errorCode: row.error_code,
    conceptId: row.concept_id,
    confidence: row.confidence,
    secondaryConceptIds,
    evidence: JSON.parse(row.evidence) as Record<string, unknown>,
    evidenceBundleId: row.evidence_bundle_id,
    evidenceReferences: JSON.parse(row.evidence_references) as
      | `S${number}`[]
      | `E${number}`[],
    source: row.source,
    explanation: row.explanation,
    status: row.status,
    supersedesId: row.supersedes_id,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewer: row.reviewer,
    version: row.version,
  };
}

function validateInput(input: AttributionInput, db: Database.Database): void {
  if (
    !input.studentId ||
    !input.submissionId ||
    !input.errorCode ||
    !input.conceptId
  )
    throw new AttributionValidationError("归因标识不能为空");
  if (
    !Number.isFinite(input.confidence) ||
    input.confidence < 0 ||
    input.confidence > 1
  )
    throw new AttributionValidationError("归因置信度必须在 0 到 1 之间");
  if (!input.explanation.trim() || input.explanation.length > 2000)
    throw new AttributionValidationError("归因说明不合法");
  if (input.evidenceReferences.some((label) => !/^[SE]\d+$/.test(label)))
    throw new AttributionValidationError("归因证据引用不合法");
  if (input.evidenceBundleId) {
    const bundle = db
      .prepare("SELECT id FROM evidence_bundles WHERE id = ?")
      .get(input.evidenceBundleId);
    if (!bundle) throw new AttributionValidationError("证据包不存在");
    for (const label of input.evidenceReferences) {
      const found = db
        .prepare(
          `SELECT 1 FROM evidence_source_items WHERE bundle_id = ? AND label = ?
           UNION ALL
           SELECT 1 FROM evidence_execution_items WHERE bundle_id = ? AND label = ?
           LIMIT 1`,
        )
        .get(input.evidenceBundleId, label, input.evidenceBundleId, label);
      if (!found)
        throw new AttributionValidationError("归因引用不属于当前证据包");
    }
  }
  if (!db.prepare("SELECT id FROM students WHERE id = ?").get(input.studentId))
    throw new AttributionValidationError("学生不存在");
  if (input.supersedesId) {
    const superseded = db
      .prepare(
        "SELECT student_id, submission_id FROM error_attributions WHERE id = ?",
      )
      .get(input.supersedesId) as
      | { student_id: string; submission_id: string }
      | undefined;
    if (
      !superseded ||
      superseded.student_id !== input.studentId ||
      superseded.submission_id !== input.submissionId
    )
      throw new AttributionValidationError("替换归因不属于当前提交");
  }
  const submission = db
    .prepare("SELECT student_id FROM code_submissions WHERE id = ?")
    .get(input.submissionId) as { student_id: string } | undefined;
  if (!submission || submission.student_id !== input.studentId)
    throw new AttributionValidationError("提交不存在或不属于该学生");
  const concept = db
    .prepare("SELECT status FROM knowledge_concepts WHERE id = ?")
    .get(input.conceptId) as { status: string } | undefined;
  if (!concept || concept.status !== "published")
    throw new AttributionValidationError("只能归因到已发布知识概念");
  if (
    !db
      .prepare("SELECT id FROM error_taxonomy WHERE id = ?")
      .get(input.errorCode)
  )
    throw new AttributionValidationError("错误类型不存在");
  const secondary = [...new Set(input.secondaryConceptIds ?? [])];
  if (secondary.includes(input.conceptId))
    throw new AttributionValidationError("次要知识点不能与主知识点重复");
  for (const conceptId of secondary) {
    const concept = db
      .prepare("SELECT status FROM knowledge_concepts WHERE id = ?")
      .get(conceptId) as { status: string } | undefined;
    if (!concept || concept.status !== "published")
      throw new AttributionValidationError("次要知识点不存在或未发布");
  }
}

function insertAttribution(
  input: AttributionInput,
  db: Database.Database,
  now: number,
): ErrorAttribution {
  const id = input.id ?? randomUUID();
  db.prepare(
    `INSERT INTO error_attributions
      (id, submission_id, student_id, error_code, concept_id, confidence,
       evidence, evidence_bundle_id, evidence_references, source, explanation,
       status, supersedes_id, created_at, reviewed_at, reviewer, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.submissionId,
    input.studentId,
    input.errorCode,
    input.conceptId,
    input.confidence,
    JSON.stringify(input.evidence),
    input.evidenceBundleId ?? null,
    JSON.stringify(input.evidenceReferences),
    input.source,
    input.explanation,
    input.status,
    input.supersedesId ?? null,
    now,
    null,
    null,
    1,
  );
  const secondary = [...new Set(input.secondaryConceptIds ?? [])];
  const insertSecondary = db.prepare(
    "INSERT INTO error_attribution_secondary_concepts (attribution_id, concept_id, sort_order) VALUES (?, ?, ?)",
  );
  secondary.forEach((conceptId, sortOrder) =>
    insertSecondary.run(id, conceptId, sortOrder),
  );
  return fromRow(
    db
      .prepare("SELECT * FROM error_attributions WHERE id = ?")
      .get(id) as AttributionRow,
    db,
  );
}

function projectErrorEvidence(
  attribution: ErrorAttribution,
  db: Database.Database,
): void {
  if (attribution.status !== "active") return;
  recordLearningEvidence(
    {
      id: `evidence-${attribution.id}`,
      studentId: attribution.studentId,
      conceptId: attribution.conceptId,
      sourceType: "code_submission",
      sourceId: attribution.submissionId,
      eventType: "error_attributed",
      correctness: false,
      score: 0,
      difficulty: null,
      independenceLevel: "unknown",
      occurredAt: attribution.createdAt,
      metadata: {
        errorId: attribution.errorCode,
        attributionId: attribution.id,
        source: attribution.source,
        confidence: attribution.confidence,
        evidenceReferences: attribution.evidenceReferences,
      },
      idempotencyKey: `attribution:${attribution.id}`,
      errorAttributionId: attribution.id,
      allowHistorical: true,
    },
    db,
  );
}

export function createErrorAttribution(
  input: AttributionInput,
): ErrorAttribution {
  const db = input.db ?? getDb();
  validateInput(input, db);
  return db.transaction(() => {
    const current = db
      .prepare(
        "SELECT id, concept_id, status FROM error_attributions WHERE submission_id = ? AND status IN ('active', 'proposed') ORDER BY created_at DESC, id DESC LIMIT 1",
      )
      .get(input.submissionId) as
      | { id: string; concept_id: string; status: ErrorAttributionStatus }
      | undefined;
    const idsToSupersede = new Set<string>();
    if (current) idsToSupersede.add(current.id);
    if (input.supersedesId) idsToSupersede.add(input.supersedesId);
    for (const attributionId of idsToSupersede) {
      if (attributionId === input.id) continue;
      const old = db
        .prepare(
          "SELECT id, student_id, concept_id, status FROM error_attributions WHERE id = ? AND submission_id = ?",
        )
        .get(attributionId, input.submissionId) as
        | {
            id: string;
            student_id: string;
            concept_id: string;
            status: ErrorAttributionStatus;
          }
        | undefined;
      if (!old || old.student_id !== input.studentId) continue;
      if (old.status === "active" || old.status === "proposed") {
        db.prepare(
          "UPDATE error_attributions SET status = 'superseded', version = version + 1 WHERE id = ?",
        ).run(old.id);
        if (old.status === "active")
          recomputeConceptMastery(input.studentId, old.concept_id, db);
      }
    }
    const attribution = insertAttribution(input, db, Date.now());
    projectErrorEvidence(attribution, db);
    return attribution;
  })();
}

export function getEffectiveAttribution(
  submissionId: string,
  db: Database.Database = getDb(),
): ErrorAttribution | null {
  const row = db
    .prepare(
      "SELECT * FROM error_attributions WHERE submission_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
    )
    .get(submissionId) as AttributionRow | undefined;
  return row ? fromRow(row, db) : null;
}

export function getLatestAttributionForSubmission(
  submissionId: string,
  db: Database.Database = getDb(),
): ErrorAttribution | null {
  const row = db
    .prepare(
      "SELECT * FROM error_attributions WHERE submission_id = ? AND status != 'superseded' ORDER BY created_at DESC LIMIT 1",
    )
    .get(submissionId) as AttributionRow | undefined;
  return row ? fromRow(row, db) : null;
}

export function listAttributionsForSubmission(
  submissionId: string,
  db: Database.Database = getDb(),
): ErrorAttribution[] {
  return (
    db
      .prepare(
        "SELECT * FROM error_attributions WHERE submission_id = ? ORDER BY created_at, id",
      )
      .all(submissionId) as AttributionRow[]
  ).map((row) => fromRow(row, db));
}

export function toPublicErrorAttribution(
  attribution: ErrorAttribution | null,
): PublicErrorAttribution | null {
  if (!attribution) return null;
  return {
    id: attribution.id,
    submissionId: attribution.submissionId,
    errorCode: attribution.errorCode,
    conceptId: attribution.conceptId,
    confidence: attribution.confidence,
    secondaryConceptIds: attribution.secondaryConceptIds,
    evidenceReferences: attribution.evidenceReferences,
    source: attribution.source,
    explanation: attribution.explanation,
    status: attribution.status,
    createdAt: attribution.createdAt,
    reviewedAt: attribution.reviewedAt,
    version: attribution.version,
  };
}

export function correctAttribution(input: {
  attributionId: string;
  conceptId: string;
  errorCode?: string;
  explanation: string;
  reviewer: string;
  expectedVersion?: number;
  db?: Database.Database;
}): ErrorAttribution {
  const db = input.db ?? getDb();
  return db.transaction(() => {
    const old = db
      .prepare("SELECT * FROM error_attributions WHERE id = ?")
      .get(input.attributionId) as AttributionRow | undefined;
    if (!old || !["active", "proposed"].includes(old.status))
      throw new AttributionValidationError("归因已被处理或不存在");
    if (
      input.expectedVersion !== undefined &&
      old.version !== input.expectedVersion
    )
      throw new AttributionValidationError("归因版本已变化，请刷新后重试");
    const concept = db
      .prepare("SELECT status FROM knowledge_concepts WHERE id = ?")
      .get(input.conceptId) as { status: string } | undefined;
    if (!concept || concept.status !== "published")
      throw new AttributionValidationError("知识概念不存在或未发布");
    const errorCode = input.errorCode ?? old.error_code;
    if (
      !db.prepare("SELECT id FROM error_taxonomy WHERE id = ?").get(errorCode)
    )
      throw new AttributionValidationError("错误类型不存在");

    db.prepare(
      "UPDATE error_attributions SET status = 'superseded', reviewed_at = ?, reviewer = ?, version = version + 1 WHERE id = ?",
    ).run(Date.now(), input.reviewer, old.id);
    recomputeConceptMastery(old.student_id, old.concept_id, db);
    const corrected = insertAttribution(
      {
        studentId: old.student_id,
        submissionId: old.submission_id,
        errorCode,
        conceptId: input.conceptId,
        confidence: 1,
        secondaryConceptIds: fromRow(old, db).secondaryConceptIds,
        evidence: JSON.parse(old.evidence) as Record<string, unknown>,
        evidenceBundleId: old.evidence_bundle_id,
        evidenceReferences: JSON.parse(old.evidence_references) as string[],
        source: "teacher",
        explanation: input.explanation,
        status: "active",
        supersedesId: old.id,
      },
      db,
      Date.now(),
    );
    projectErrorEvidence(corrected, db);
    recomputeConceptMastery(old.student_id, input.conceptId, db);
    rebuildRecommendationsAfterCorrection(
      db,
      old.student_id,
      old.submission_id,
      input.conceptId,
    );
    return corrected;
  })();
}

function rebuildRecommendationsAfterCorrection(
  db: Database.Database,
  studentId: string,
  submissionId: string,
  conceptId: string,
): void {
  const submission = db
    .prepare("SELECT kp_id, verdict FROM code_submissions WHERE id = ?")
    .get(submissionId) as { kp_id: string; verdict: string } | undefined;
  if (!submission) return;

  const state = getConceptMasteryState(studentId, conceptId, db) ?? {
    mastery: 0,
    confidence: 0,
    status: "unstarted" as const,
    lastEvidenceAt: null,
  };
  const prerequisites = (
    db
      .prepare(
        `SELECT cp.prerequisite_id AS conceptId,
                COALESCE(ms.mastery, 0) AS mastery,
                COALESCE(ms.confidence, 0) AS confidence,
                COALESCE(ms.status, 'unstarted') AS status,
                ms.last_evidence_at AS lastEvidenceAt
           FROM concept_prerequisites cp
           LEFT JOIN concept_mastery_states ms
             ON ms.student_id = ? AND ms.concept_id = cp.prerequisite_id
          WHERE cp.concept_id = ?`,
      )
      .all(studentId, conceptId) as Array<{
      conceptId: string;
      mastery: number;
      confidence: number;
      status: "unstarted" | "learning" | "weak" | "proficient" | "mastered";
      lastEvidenceAt: number | null;
    }>
  ).map((item) => ({
    conceptId: item.conceptId,
    state: {
      mastery: item.mastery,
      confidence: item.confidence,
      status: item.status,
      lastEvidenceAt: item.lastEvidenceAt,
    },
  }));
  const recentErrors = db
    .prepare(
      `SELECT error_code AS errorCode, created_at AS occurredAt
         FROM error_attributions
        WHERE student_id = ? AND concept_id = ? AND status = 'active'
        ORDER BY created_at DESC LIMIT 20`,
    )
    .all(studentId, conceptId) as Array<{
    errorCode: string;
    occurredAt: number;
  }>;
  const activities: RecommendationActivity[] = [];
  const points = db
    .prepare("SELECT doc FROM knowledge_points WHERE status = 'published'")
    .all() as Array<{ doc: string }>;
  for (const row of points) {
    try {
      const parsed = knowledgePointSchema.safeParse(JSON.parse(row.doc));
      if (!parsed.success) continue;
      const point = parsed.data;
      const conceptIds = [
        ...(point.conceptIds ?? []),
        ...point.conceptCheck.flatMap((question) =>
          (question.assessmentTags ?? []).map((tag) => tag.conceptId),
        ),
        ...(point.exercise.assessmentTags ?? []).map((tag) => tag.conceptId),
      ];
      activities.push({
        kpId: point.id,
        title: point.title,
        conceptIds: [...new Set(conceptIds)],
        difficulty: point.difficulty,
        hasLecture:
          point.studentLecture.scenes.length > 0 ||
          point.explanation.length > 0,
        hasConceptCheck: point.conceptCheck.some(
          (question) => (question.assessmentTags ?? []).length > 0,
        ),
        hasExercise:
          (point.exercise.assessmentTags ?? []).length > 0 &&
          point.exercise.testCases.length > 0,
      });
    } catch {
      // Malformed legacy documents cannot become recommendation targets.
    }
  }
  const solutionExposed = Boolean(
    db
      .prepare(
        `SELECT 1 FROM learning_evidence_events
          WHERE student_id = ? AND concept_id = ? AND event_type = 'solution_viewed'
          LIMIT 1`,
      )
      .get(studentId, conceptId),
  );
  const currentDifficulty = db
    .prepare("SELECT difficulty FROM knowledge_points WHERE id = ?")
    .get(submission.kp_id) as { difficulty: number } | undefined;
  const recommendation = buildNextLearningActions({
    now: Date.now(),
    currentKpId: submission.kp_id,
    currentConceptId: conceptId,
    currentMastery: {
      mastery: state.mastery,
      confidence: state.confidence,
      status: state.status,
      lastEvidenceAt: state.lastEvidenceAt,
    },
    prerequisites,
    recentErrors,
    completedActivities: listCompletedActivities(studentId, db),
    activities,
    currentDifficulty: currentDifficulty?.difficulty,
    solutionExposed,
    recentCodeFailed: submission.verdict !== "AC",
  });
  createNextLearningActionSet({
    studentId,
    submissionId,
    attributionId: getEffectiveAttribution(submissionId, db)?.id ?? null,
    inputSnapshot: {
      conceptId,
      mastery: state.mastery,
      confidence: state.confidence,
      corrected: true,
    },
    recommendation,
    db,
  });
}

export function recordAttributionFeedback(input: {
  attributionId: string;
  studentId: string;
  note?: string;
  db?: Database.Database;
}): void {
  const db = input.db ?? getDb();
  const attribution = db
    .prepare("SELECT student_id FROM error_attributions WHERE id = ?")
    .get(input.attributionId) as { student_id: string } | undefined;
  if (!attribution || attribution.student_id !== input.studentId)
    throw new AttributionValidationError("只能反馈自己的错因归因");
  db.prepare(
    `INSERT INTO error_attribution_feedback
      (attribution_id, student_id, feedback_type, note, created_at)
     VALUES (?, ?, 'inaccurate', ?, ?)
     ON CONFLICT(attribution_id, student_id) DO UPDATE SET note = excluded.note`,
  ).run(
    input.attributionId,
    input.studentId,
    input.note?.slice(0, 500) ?? null,
    Date.now(),
  );
}

export function listCompletedActivities(
  studentId: string,
  db: Database.Database = getDb(),
): Set<string> {
  const completed = new Set<string>();
  const progress = db
    .prepare(
      `SELECT kp_id, lecture_finished, concept_best, code_solved
         FROM kp_progress WHERE student_id = ?`,
    )
    .all(studentId) as Array<{
    kp_id: string;
    lecture_finished: number;
    concept_best: number | null;
    code_solved: number;
  }>;
  for (const row of progress) {
    if (row.lecture_finished) completed.add(`${row.kp_id}:lecture`);
    if (row.concept_best !== null) completed.add(`${row.kp_id}:concept-check`);
    if (row.code_solved) completed.add(`${row.kp_id}:exercise`);
  }
  return completed;
}

export function createNextLearningActionSet(input: {
  studentId: string;
  submissionId: string;
  attributionId?: string | null;
  inputSnapshot: Record<string, unknown>;
  recommendation: NextLearningActionSet;
  db?: Database.Database;
}): string {
  const db = input.db ?? getDb();
  return db.transaction(() => {
    db.prepare(
      "UPDATE next_learning_action_sets SET status = 'superseded' WHERE student_id = ? AND status = 'active'",
    ).run(input.studentId);
    const setId = randomUUID();
    db.prepare(
      `INSERT INTO next_learning_action_sets
        (id, student_id, submission_id, attribution_id, input_snapshot, created_at, status)
       VALUES (?, ?, ?, ?, ?, ?, 'active')`,
    ).run(
      setId,
      input.studentId,
      input.submissionId,
      input.attributionId ?? null,
      JSON.stringify(input.inputSnapshot),
      Date.now(),
    );
    const actions = [
      ...(input.recommendation.primary ? [input.recommendation.primary] : []),
      ...input.recommendation.alternatives,
    ];
    const insert = db.prepare(
      `INSERT INTO next_learning_actions
        (set_id, rank, action_type, target_module, target_kp_id,
         target_concept_id, reason_code, why, href, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    );
    actions.slice(0, 3).forEach((item, rank) => {
      insert.run(
        setId,
        rank,
        item.type,
        item.targetModule,
        item.targetKpId,
        item.targetConceptId,
        item.reasonCode,
        item.why,
        item.href,
      );
    });
    return setId;
  })();
}

export function getActionSetForSubmission(
  submissionId: string,
  db: Database.Database = getDb(),
): NextLearningActionSet | null {
  const row = db
    .prepare(
      "SELECT id FROM next_learning_action_sets WHERE submission_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
    )
    .get(submissionId) as { id: string } | undefined;
  if (!row) return null;
  const actions = db
    .prepare(
      `SELECT action_type, target_module, target_kp_id, target_concept_id,
              reason_code, why, href
         FROM next_learning_actions
        WHERE set_id = ? AND status = 'active'
        ORDER BY rank`,
    )
    .all(row.id) as Array<{
    action_type: NextLearningAction["type"];
    target_module: NextLearningAction["targetModule"];
    target_kp_id: string | null;
    target_concept_id: string | null;
    reason_code: string;
    why: string;
    href: string | null;
  }>;
  const mapped = actions.map((item) => ({
    type: item.action_type as NonNullable<
      NextLearningActionSet["primary"]
    >["type"],
    targetModule: item.target_module,
    targetKpId: item.target_kp_id,
    targetConceptId: item.target_concept_id,
    reasonCode: item.reason_code,
    why: item.why,
    href: item.href,
  }));
  return { primary: mapped[0] ?? null, alternatives: mapped.slice(1, 3) };
}
