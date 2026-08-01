import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { getSessionFromRequest } from '@/lib/auth/server';
import { KP_ID_PATTERN } from '@/lib/kp/schema';
import {
  getStudentKpState,
  recordCodeSubmission,
  recordConceptAttempt,
  recordLectureView,
  type ConceptAnswerInput,
} from '@/lib/progress/store';

const log = createLogger('Progress');

/**
 * One endpoint for all three record kinds, discriminated by `kind`. They
 * share the same auth, the same "must be a student" rule and the same
 * client-side retry buffer, so three near-identical routes would only mean
 * three places to keep in sync.
 *
 * Teachers are silently accepted and ignored rather than rejected: a teacher
 * previewing a knowledge point should not see error toasts, and there is no
 * student row to attribute their run to.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  let body: {
    kind?: 'concept' | 'code' | 'lecture';
    kpId?: string;
    answers?: ConceptAnswerInput[];
    code?: string;
    verdict?: string;
    passedCases?: number;
    totalCases?: number;
    totalMs?: number;
    report?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, '请求格式错误');
  }

  const { kind, kpId } = body;
  if (!kpId || !KP_ID_PATTERN.test(kpId)) {
    return apiError('INVALID_REQUEST', 400, 'kpId 不合法');
  }

  if (session.role !== 'student') return apiSuccess({ recorded: false, reason: 'not-a-student' });

  try {
    if (kind === 'lecture') {
      recordLectureView(session.sub, kpId);
      return apiSuccess({ recorded: true });
    }

    if (kind === 'concept') {
      if (!Array.isArray(body.answers)) return apiError('INVALID_REQUEST', 400, 'answers 缺失');
      const attempt = recordConceptAttempt(session.sub, kpId, body.answers);
      return apiSuccess({ recorded: true, attemptId: attempt.id });
    }

    if (kind === 'code') {
      if (typeof body.code !== 'string' || typeof body.verdict !== 'string') {
        return apiError('INVALID_REQUEST', 400, 'code/verdict 缺失');
      }
      const { id } = recordCodeSubmission(session.sub, kpId, {
        code: body.code,
        verdict: body.verdict,
        passedCases: body.passedCases ?? 0,
        totalCases: body.totalCases ?? 0,
        totalMs: body.totalMs,
        report: body.report,
      });
      return apiSuccess({ recorded: true, submissionId: id });
    }

    return apiError('INVALID_REQUEST', 400, '未知的 kind');
  } catch (error) {
    log.error('Failed to record progress:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}

/** The caller's own prior state for one knowledge point, for page restore. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  const kpId = req.nextUrl.searchParams.get('kpId');
  if (!kpId || !KP_ID_PATTERN.test(kpId)) return apiError('INVALID_REQUEST', 400, 'kpId 不合法');

  if (session.role !== 'student') {
    return apiSuccess({ lastAttempt: null, lastCode: null });
  }
  return apiSuccess(getStudentKpState(session.sub, kpId));
}
