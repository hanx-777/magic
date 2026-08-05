import { getDb } from '@/lib/db';
import { ensureKnowledgePointsSeeded } from '@/lib/kp/store';
import { DEFAULT_CLASS_ID } from '@/lib/students/store';
import {
  listAttributionsForSubmission,
  toPublicErrorAttribution,
} from '@/lib/personalization/store';
import type { PublicErrorAttribution } from '@/lib/personalization/types';

/** Class-level rollups behind /teach/class. */

export interface KpClassSummary {
  kpId: string;
  title: string;
  startedCount: number;
  lectureCount: number;
  conceptAvg: number | null;
  conceptTotal: number | null;
  hasConceptCheck: boolean;
  hasExercise: boolean;
  solvedCount: number;
  lastActiveAt: number | null;
}

/**
 * Seeding lives in the knowledge-point store and every read there triggers
 * it — but these queries go straight to the database, so on a fresh
 * deployment whose first page was /teach/class the teacher saw "还没有已发布
 * 的知识点" while three published files sat in content/.
 */
export async function listKpClassSummaries(): Promise<KpClassSummary[]> {
  await ensureKnowledgePointsSeeded();
  return getDb()
    .prepare(
      `SELECT kp.id                                    AS kpId,
              kp.title                                 AS title,
              COUNT(p.student_id)                      AS startedCount,
              COALESCE(SUM(p.lecture_finished), 0)     AS lectureCount,
              AVG(p.concept_best)                      AS conceptAvg,
              MAX(p.concept_total)                     AS conceptTotal,
              (json_array_length(json_extract(kp.doc, '$.conceptCheck')) > 0) AS hasConceptCheck,
              (json_array_length(json_extract(kp.doc, '$.exercise.testCases')) > 0) AS hasExercise,
              COALESCE(SUM(p.code_solved), 0)          AS solvedCount,
              MAX(p.last_active_at)                    AS lastActiveAt
         FROM knowledge_points kp
         LEFT JOIN kp_progress p ON p.kp_id = kp.id
        WHERE kp.status = 'published'
        GROUP BY kp.id
        ORDER BY kp.id`,
    )
    .all()
    .map((row) => ({
      ...(row as Omit<KpClassSummary, 'hasConceptCheck' | 'hasExercise'> & {
        hasConceptCheck: number;
        hasExercise: number;
      }),
      hasConceptCheck: !!(row as { hasConceptCheck: number }).hasConceptCheck,
      hasExercise: !!(row as { hasExercise: number }).hasExercise,
    })) as KpClassSummary[];
}

export interface StudentKpRow {
  studentId: string;
  studentNo: string;
  displayName: string;
  lectureFinished: boolean;
  conceptBest: number | null;
  conceptTotal: number | null;
  codeSolved: boolean;
  submissionCount: number;
  lastActiveAt: number | null;
}

/**
 * Every enrolled student, including those with no activity at all — a LEFT
 * JOIN from `students`, not from `kp_progress`. The students who have not
 * started are precisely the ones a teacher needs to see, and a progress-first
 * query would silently omit them.
 */
export async function listStudentRowsForKp(
  kpId: string,
  classId = DEFAULT_CLASS_ID,
): Promise<StudentKpRow[]> {
  await ensureKnowledgePointsSeeded();
  const rows = getDb()
    .prepare(
      `SELECT s.id AS studentId, s.student_no AS studentNo, s.display_name AS displayName,
              COALESCE(p.lecture_finished, 0) AS lectureFinished,
              p.concept_best  AS conceptBest,
              p.concept_total AS conceptTotal,
              COALESCE(p.code_solved, 0)       AS codeSolved,
              COALESCE(p.submission_count, 0)  AS submissionCount,
              p.last_active_at                 AS lastActiveAt
         FROM students s
         LEFT JOIN kp_progress p ON p.student_id = s.id AND p.kp_id = ?
        WHERE s.class_id = ?
        ORDER BY s.student_no`,
    )
    .all(kpId, classId) as Array<
    Omit<StudentKpRow, 'lectureFinished' | 'codeSolved'> & {
      lectureFinished: number;
      codeSolved: number;
    }
  >;
  return rows.map((r) => ({
    ...r,
    lectureFinished: !!r.lectureFinished,
    codeSolved: !!r.codeSolved,
  }));
}

export interface QuestionBreakdown {
  questionId: string;
  answeredBy: number;
  correctCount: number;
  /** How many students picked each option value — the "70% chose B" number. */
  optionCounts: Record<string, number>;
}

/**
 * Per-question accuracy over each student's LATEST attempt. Counting every
 * attempt would let one student who retried five times dominate the class
 * picture; the latest attempt is what they currently believe.
 */
export function questionBreakdownForKp(kpId: string): QuestionBreakdown[] {
  const rows = getDb()
    .prepare(
      `WITH latest AS (
         SELECT id, student_id,
                ROW_NUMBER() OVER (PARTITION BY student_id ORDER BY created_at DESC, rowid DESC) AS rn
           FROM concept_attempts WHERE kp_id = ?
       )
       SELECT a.question_id AS questionId, a.selected AS selected, a.is_correct AS isCorrect
         FROM concept_answers a
         JOIN latest l ON l.id = a.attempt_id AND l.rn = 1`,
    )
    .all(kpId) as Array<{ questionId: string; selected: string; isCorrect: number }>;

  const byQuestion = new Map<string, QuestionBreakdown>();
  for (const r of rows) {
    let entry = byQuestion.get(r.questionId);
    if (!entry) {
      entry = { questionId: r.questionId, answeredBy: 0, correctCount: 0, optionCounts: {} };
      byQuestion.set(r.questionId, entry);
    }
    entry.answeredBy++;
    if (r.isCorrect) entry.correctCount++;
    try {
      for (const v of JSON.parse(r.selected) as string[]) {
        entry.optionCounts[v] = (entry.optionCounts[v] ?? 0) + 1;
      }
    } catch {
      /* a malformed row should not sink the whole breakdown */
    }
  }
  return [...byQuestion.values()];
}

export interface SubmissionRow {
  id: string;
  studentId: string;
  studentNo: string;
  displayName: string;
  verdict: string;
  passedCases: number;
  totalCases: number;
  code: string;
  createdAt: number;
  attribution: PublicErrorAttribution | null;
  attributionHistory: PublicErrorAttribution[];
  feedbackCount: number;
}

export function listSubmissionsForKp(kpId: string, limit = 200): SubmissionRow[] {
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.student_id AS studentId, s.student_no AS studentNo,
              s.display_name AS displayName, c.verdict,
              c.passed_cases AS passedCases, c.total_cases AS totalCases,
              c.code, c.created_at AS createdAt,
              ea.id AS attributionId, ea.error_code AS attributionErrorCode,
              ea.concept_id AS attributionConceptId, ea.confidence AS attributionConfidence,
              ea.source AS attributionSource, ea.explanation AS attributionExplanation,
              ea.status AS attributionStatus, ea.created_at AS attributionCreatedAt,
              ea.reviewed_at AS attributionReviewedAt, ea.version AS attributionVersion,
              COALESCE(feedback.feedbackCount, 0) AS feedbackCount
         FROM code_submissions c
         JOIN students s ON s.id = c.student_id
         LEFT JOIN error_attributions ea ON ea.id = (
           SELECT latest.id FROM error_attributions latest
            WHERE latest.submission_id = c.id AND latest.status != 'superseded'
            ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
         )
         LEFT JOIN (
           SELECT attribution_id, COUNT(*) AS feedbackCount
             FROM error_attribution_feedback GROUP BY attribution_id
         ) feedback ON feedback.attribution_id = ea.id
        WHERE c.kp_id = ?
        ORDER BY c.created_at DESC, c.rowid DESC
        LIMIT ?`,
    )
    .all(kpId, limit) as Array<SubmissionRow & {
      attributionId: string | null;
      attributionErrorCode: string | null;
      attributionConceptId: string | null;
      attributionConfidence: number | null;
      attributionSource: PublicErrorAttribution['source'] | null;
      attributionExplanation: string | null;
      attributionStatus: PublicErrorAttribution['status'] | null;
      attributionCreatedAt: number | null;
      attributionReviewedAt: number | null;
      attributionVersion: number | null;
      feedbackCount: number;
    }>;
  return rows.map((row) => ({
      id: row.id,
      studentId: row.studentId,
      studentNo: row.studentNo,
      displayName: row.displayName,
      verdict: row.verdict,
      passedCases: row.passedCases,
      totalCases: row.totalCases,
      code: row.code,
    createdAt: row.createdAt,
    feedbackCount: row.feedbackCount,
    attributionHistory: listAttributionsForSubmission(row.id)
      .map(toPublicErrorAttribution)
      .filter((item): item is PublicErrorAttribution => item !== null),
    attribution: row.attributionId
        ? {
            id: row.attributionId,
            submissionId: row.id,
            errorCode: row.attributionErrorCode ?? '',
            conceptId: row.attributionConceptId ?? '',
            secondaryConceptIds: [],
            confidence: row.attributionConfidence ?? 0,
            evidenceReferences: [],
            source: row.attributionSource ?? 'rule',
            explanation: row.attributionExplanation ?? '',
            status: row.attributionStatus ?? 'proposed',
            createdAt: row.attributionCreatedAt ?? row.createdAt,
            reviewedAt: row.attributionReviewedAt,
            version: row.attributionVersion ?? 1,
          }
        : null,
    }));
}
