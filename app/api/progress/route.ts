import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { getSessionFromRequest } from '@/lib/auth/server';
import { authDisabled } from '@/lib/auth/session';
import { isStudentActive } from '@/lib/students/store';
import { KP_ID_PATTERN } from '@/lib/kp/schema';
import { getPublishedKnowledgePoint } from '@/lib/kp/store';
import {
  getStudentKpState,
  recordCodeSubmission,
  recordConceptAttempt,
  recordLectureView,
  type ConceptAnswerInput,
} from '@/lib/progress/store';

const log = createLogger('Progress');

interface ProgressBody {
  kind?: 'concept' | 'code' | 'lecture';
  kpId?: string;
  clientId?: string;
  answers?: ConceptAnswerInput[];
  code?: string;
  verdict?: string;
  passedCases?: number;
  totalCases?: number;
  totalMs?: number;
  report?: unknown;
}

/**
 * One endpoint for all three record kinds, discriminated by `kind`. They
 * share the same auth, the same "must be an active student" rule and the
 * same client-side retry buffer, so three near-identical routes would only
 * mean three places to keep in sync.
 *
 * Responses distinguish *retryable* from *terminal* outcomes, because the
 * client keeps anything unacknowledged queued forever: a 4xx tells it to
 * drop the record, a 5xx tells it to try again later.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  let body: ProgressBody;
  try {
    body = await req.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, '请求格式错误');
  }

  const { kind, kpId, clientId } = body;
  if (!kpId || !KP_ID_PATTERN.test(kpId)) {
    return apiError('INVALID_REQUEST', 400, 'kpId 不合法');
  }

  // Ungated deployment: nothing can be attributed, so say so plainly instead
  // of returning success for a write that never happened. The old silent
  // `success: true, recorded: false` meant the client discarded the record
  // believing it was saved — every answer and submission was lost with no
  // sign anywhere that it had been.
  if (authDisabled()) {
    return apiSuccess({ recorded: false, reason: 'auth-disabled' });
  }

  if (session.role !== 'student') return apiSuccess({ recorded: false, reason: 'not-a-student' });

  // A disabled student still holds a valid cookie until it expires. Their
  // writes would fail on the students foreign key, and a 500 would make the
  // client retry the same doomed record every 15 seconds forever.
  if (!isStudentActive(session.sub)) {
    return apiError('INVALID_REQUEST', 403, '该学号已停用，请联系老师');
  }

  try {
    if (kind === 'lecture') {
      recordLectureView(session.sub, kpId);
      return apiSuccess({ recorded: true });
    }

    if (kind === 'concept') {
      const answers = validateAnswers(body.answers);
      if (!answers) return apiError('INVALID_REQUEST', 400, 'answers 格式不正确');

      // Only questions that belong to this knowledge point count. Without
      // this a client could set the score denominator to anything.
      const kp = await getPublishedKnowledgePoint(kpId);
      if (!kp) return apiError('INVALID_REQUEST', 404, '知识点不存在或未发布');
      const known = new Set(kp.conceptCheck.map((q) => q.id));
      const scoped = answers.filter((a) => known.has(a.questionId));
      if (scoped.length === 0) return apiError('INVALID_REQUEST', 400, '没有匹配该知识点的题目');

      const attempt = recordConceptAttempt(session.sub, kpId, scoped, clientId);
      return apiSuccess({ recorded: true, attemptId: attempt.id, attemptNo: attempt.attemptNo });
    }

    if (kind === 'code') {
      if (typeof body.code !== 'string' || typeof body.verdict !== 'string') {
        return apiError('INVALID_REQUEST', 400, 'code/verdict 缺失');
      }
      const { id } = recordCodeSubmission(session.sub, kpId, {
        code: body.code,
        verdict: body.verdict,
        passedCases: toCount(body.passedCases),
        totalCases: toCount(body.totalCases),
        totalMs: typeof body.totalMs === 'number' ? body.totalMs : undefined,
        report: body.report,
        clientId,
      });
      return apiSuccess({ recorded: true, submissionId: id });
    }

    return apiError('INVALID_REQUEST', 400, '未知的 kind');
  } catch (error) {
    log.error('Failed to record progress:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}

/** Element-level validation: one malformed entry used to 500 and, worse, roll
 * back the student's whole submission. */
function validateAnswers(raw: unknown): ConceptAnswerInput[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: ConceptAnswerInput[] = [];
  for (const a of raw) {
    if (typeof a !== 'object' || a === null) return null;
    const { questionId, selected, isCorrect } = a as Record<string, unknown>;
    if (typeof questionId !== 'string' || !questionId) return null;
    if (!Array.isArray(selected) || selected.some((s) => typeof s !== 'string')) return null;
    // A duplicated questionId would violate the answers primary key and take
    // the entire attempt down with it; keep the first and move on.
    if (seen.has(questionId)) continue;
    seen.add(questionId);
    out.push({ questionId, selected: selected as string[], isCorrect: isCorrect === true });
  }
  return out;
}

function toCount(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
}

/** The caller's own prior state for one knowledge point, for page restore. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  const kpId = req.nextUrl.searchParams.get('kpId');
  if (!kpId || !KP_ID_PATTERN.test(kpId)) return apiError('INVALID_REQUEST', 400, 'kpId 不合法');

  if (authDisabled() || session.role !== 'student') {
    return apiSuccess({ lastAttempt: null, lastCode: null });
  }
  return apiSuccess(getStudentKpState(session.sub, kpId));
}
