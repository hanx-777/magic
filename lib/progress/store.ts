import { randomUUID } from 'crypto';
import { getDb } from '@/lib/db';

/**
 * Student learning records. Before this existed, everything a student did
 * lived in React state and was gone on refresh — the teacher had no way to
 * know whether anyone had studied at all, which is what made a real
 * classroom trial impossible.
 */

export interface ConceptAnswerInput {
  questionId: string;
  selected: string[];
  isCorrect: boolean;
}

export interface ConceptAttemptRecord {
  id: string;
  attemptNo: number;
  correctCount: number;
  total: number;
  createdAt: number;
  answers: ConceptAnswerInput[];
}

export interface CodeSubmissionRecord {
  id: string;
  code: string;
  verdict: string;
  passedCases: number;
  totalCases: number;
  totalMs: number | null;
  createdAt: number;
}

export interface KpProgress {
  kpId: string;
  lectureFinished: boolean;
  conceptBest: number | null;
  conceptTotal: number | null;
  codeSolved: boolean;
  submissionCount: number;
  lastActiveAt: number;
}

function touchProgress(
  studentId: string,
  kpId: string,
  db = getDb(),
): void {
  const now = Date.now();
  db
    .prepare(
      `INSERT INTO kp_progress (student_id, kp_id, first_seen_at, last_active_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(student_id, kp_id) DO UPDATE SET last_active_at = excluded.last_active_at`,
    )
    .run(studentId, kpId, now, now);
}

/** Marks the lecture module as reached. Idempotent. */
export function recordLectureView(studentId: string, kpId: string): void {
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO kp_progress (student_id, kp_id, lecture_finished, first_seen_at, last_active_at)
       VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(student_id, kp_id) DO UPDATE SET lecture_finished = 1, last_active_at = excluded.last_active_at`,
    )
    .run(studentId, kpId, now, now);
}

/**
 * Records one graded concept-check run.
 *
 * `concept_best` keeps the highest score rather than the latest: a student
 * who reviews and re-answers should not be able to lower their own record,
 * and the per-attempt rows preserve the full history either way.
 */
export function recordConceptAttempt(
  studentId: string,
  kpId: string,
  answers: ConceptAnswerInput[],
  clientId?: string,
): ConceptAttemptRecord {
  const db = getDb();
  const id = randomUUID();
  const now = Date.now();
  const correctCount = answers.filter((a) => a.isCorrect).length;
  const total = answers.length;
  let attemptNo = 1;

  const existing = clientId ? findByClientId('concept_attempts', clientId) : null;
  if (existing) return { ...existing, answers } as ConceptAttemptRecord;

  db.transaction(() => {
    const prior = db
      .prepare('SELECT COUNT(*) AS n FROM concept_attempts WHERE student_id = ? AND kp_id = ?')
      .get(studentId, kpId) as { n: number };
    attemptNo = prior.n + 1;

    db.prepare(
      `INSERT INTO concept_attempts (id, student_id, kp_id, attempt_no, correct_count, total, created_at, client_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, studentId, kpId, attemptNo, correctCount, total, now, clientId ?? null);

    const insertAnswer = db.prepare(
      `INSERT INTO concept_answers (attempt_id, question_id, selected, is_correct)
       VALUES (?, ?, ?, ?)`,
    );
    for (const a of answers) {
      insertAnswer.run(id, a.questionId, JSON.stringify(a.selected), a.isCorrect ? 1 : 0);
    }

    touchProgress(studentId, kpId, db);
    // `concept_total` is only refreshed when this attempt actually raised
    // `concept_best`, so the numerator and denominator always come from the
    // same attempt. Overwriting it unconditionally meant a later, shorter
    // attempt left the dashboard and CSV reading "5 / 2".
    db.prepare(
      `UPDATE kp_progress
          SET concept_total = CASE WHEN ? >= COALESCE(concept_best, -1) THEN ? ELSE concept_total END,
              concept_best  = MAX(COALESCE(concept_best, -1), ?),
              last_active_at = ?
        WHERE student_id = ? AND kp_id = ?`,
    ).run(correctCount, total, correctCount, now, studentId, kpId);
  })();

  return { id, attemptNo, correctCount, total, createdAt: now, answers };
}

/**
 * Returns an already-recorded row for this clientId, if any.
 *
 * The client generates a clientId per record and keeps it queued until the
 * server acknowledges. When a response is lost in transit the retry arrives
 * as a second, identical write — without this, that inserted a duplicate row
 * and incremented `submission_count`, so the "attempts" number a teacher
 * reads was inflated by every flaky network moment.
 */
function findByClientId(
  table: 'concept_attempts' | 'code_submissions',
  clientId: string,
  db = getDb(),
): { id: string; attemptNo: number; correctCount: number; total: number; createdAt: number } | null {
  const row = db
    .prepare(`SELECT * FROM ${table} WHERE client_id = ?`)
    .get(clientId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: row.id as string,
    attemptNo: (row.attempt_no as number) ?? 0,
    correctCount: (row.correct_count as number) ?? 0,
    total: (row.total as number) ?? 0,
    createdAt: row.created_at as number,
  };
}

/** Records one judged run. Every run is kept, not just the last. */
export function recordCodeSubmission(
  studentId: string,
  kpId: string,
  input: {
    code: string;
    verdict: string;
    passedCases: number;
    totalCases: number;
    totalMs?: number;
    report?: unknown;
    clientId?: string;
    db?: ReturnType<typeof getDb>;
  },
): { id: string; existing: boolean } {
  const db = input.db ?? getDb();
  const id = randomUUID();
  const now = Date.now();

  // Idempotent on retry — see findByClientId.
  const existing = input.clientId ? findByClientId('code_submissions', input.clientId, db) : null;
  if (existing) return { id: existing.id, existing: true };

  db.transaction(() => {
    db.prepare(
      `INSERT INTO code_submissions
         (id, student_id, kp_id, code, verdict, passed_cases, total_cases, total_ms, report, created_at, client_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      studentId,
      kpId,
      input.code,
      input.verdict,
      input.passedCases,
      input.totalCases,
      input.totalMs ?? null,
      input.report ? JSON.stringify(input.report) : null,
      now,
      input.clientId ?? null,
    );

    touchProgress(studentId, kpId, db);
    db.prepare(
      `UPDATE kp_progress
          SET submission_count = submission_count + 1,
              code_solved = MAX(code_solved, ?),
              last_active_at = ?
        WHERE student_id = ? AND kp_id = ?`,
    ).run(input.verdict === 'AC' ? 1 : 0, now, studentId, kpId);
  })();

  return { id, existing: false };
}

export function attachCodeSubmissionEvidenceBundle(
  submissionId: string,
  evidenceBundleId: string,
  db = getDb(),
): void {
  const result = db
    .prepare(
      "UPDATE code_submissions SET evidence_bundle_id = ? WHERE id = ?",
    )
    .run(evidenceBundleId, submissionId);
  if (result.changes !== 1)
    throw new Error("代码提交不存在，无法关联执行证据");
}

/** The student's own state for one knowledge point, for restoring the page. */
export function getStudentKpState(
  studentId: string,
  kpId: string,
): {
  lastAttempt: { answers: Record<string, string[]>; correctCount: number; total: number } | null;
  lastCode: string | null;
} {
  const db = getDb();

  const attempt = db
    .prepare(
      // rowid breaks ties: Date.now() has millisecond resolution, so two
      // records written in the same millisecond would otherwise come back in
      // an arbitrary order and "latest" would be a coin flip.
      `SELECT id, correct_count, total FROM concept_attempts
        WHERE student_id = ? AND kp_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(studentId, kpId) as { id: string; correct_count: number; total: number } | undefined;

  let lastAttempt = null as {
    answers: Record<string, string[]>;
    correctCount: number;
    total: number;
  } | null;

  if (attempt) {
    const rows = db
      .prepare('SELECT question_id, selected FROM concept_answers WHERE attempt_id = ?')
      .all(attempt.id) as Array<{ question_id: string; selected: string }>;
    const answers: Record<string, string[]> = {};
    for (const r of rows) {
      try {
        answers[r.question_id] = JSON.parse(r.selected);
      } catch {
        answers[r.question_id] = [];
      }
    }
    lastAttempt = { answers, correctCount: attempt.correct_count, total: attempt.total };
  }

  const submission = db
    .prepare(
      `SELECT code FROM code_submissions
        WHERE student_id = ? AND kp_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(studentId, kpId) as { code: string } | undefined;

  return { lastAttempt, lastCode: submission?.code ?? null };
}

/** All of one student's progress rows, for the /learn badges. */
export function listStudentProgress(studentId: string): KpProgress[] {
  const rows = getDb()
    .prepare('SELECT * FROM kp_progress WHERE student_id = ?')
    .all(studentId) as Array<{
    kp_id: string;
    lecture_finished: number;
    concept_best: number | null;
    concept_total: number | null;
    code_solved: number;
    submission_count: number;
    last_active_at: number;
  }>;
  return rows.map((r) => ({
    kpId: r.kp_id,
    lectureFinished: !!r.lecture_finished,
    conceptBest: r.concept_best,
    conceptTotal: r.concept_total,
    codeSolved: !!r.code_solved,
    submissionCount: r.submission_count,
    lastActiveAt: r.last_active_at,
  }));
}
