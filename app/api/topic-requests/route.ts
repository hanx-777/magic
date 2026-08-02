import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { getSessionFromRequest, requireRole } from '@/lib/auth/server';
import { authDisabled } from '@/lib/auth/session';
import { isStudentActive } from '@/lib/students/store';
import { KP_ID_PATTERN } from '@/lib/kp/schema';
import { validateTopic } from '@/lib/topics/normalize';
import {
  TopicRequestConflictError,
  countOpenVotes,
  getTopicRequest,
  listOpenTopics,
  listStudentTopicRequests,
  listTopicRequests,
  mergeTopicRequest,
  submitTopicRequest,
  suggestTopics,
  transitionTopicRequest,
  withdrawVote,
} from '@/lib/topics/store';

const log = createLogger('TopicRequests');

/** Queue hygiene, not an LLM quota — rows cost nothing, attention does. */
const MAX_OPEN_PER_STUDENT = 5;

/**
 * 知识点点播。学生提交「我想学 X」，教师在队列里看到需求并一键生成发布。
 *
 * Deliberately NOT under /api/kp/* — that prefix is teacher-only in
 * middleware.ts, and students must be able to POST here.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  let body: { topic?: string; note?: string };
  try {
    body = await req.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, '请求格式错误');
  }

  const invalid = validateTopic(body.topic ?? '');
  if (invalid) return apiError('INVALID_REQUEST', 400, invalid);
  if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 200)) {
    return apiError('INVALID_REQUEST', 400, '补充说明太长了');
  }

  if (authDisabled()) {
    return apiSuccess({ recorded: false, reason: 'auth-disabled' });
  }
  if (session.role !== 'student') {
    return apiSuccess({ recorded: false, reason: 'not-a-student' });
  }
  if (!isStudentActive(session.sub)) {
    return apiError('INVALID_REQUEST', 403, '该学号已停用，请联系老师');
  }

  if (countOpenVotes(session.sub) >= MAX_OPEN_PER_STUDENT) {
    return apiError(
      'INVALID_REQUEST',
      400,
      `你已经有 ${MAX_OPEN_PER_STUDENT} 条点播在等老师处理了，先等等吧`,
    );
  }

  try {
    const request = submitTopicRequest(session.sub, body.topic!, body.note);
    return apiSuccess({ recorded: true, request });
  } catch (error) {
    log.error('Topic request submit failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}

/**
 * Role-aware read. Students get their own requests plus the open topics they
 * can add a vote to; teachers get the whole queue.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  const suggest = req.nextUrl.searchParams.get('suggest');
  if (suggest !== null) {
    // The real duplicate-prevention mechanism: show a student the existing
    // row before they create a near-identical one.
    return apiSuccess({ suggestions: suggest.trim() ? suggestTopics(suggest) : [] });
  }

  if (session.role === 'teacher') {
    return apiSuccess({ requests: listTopicRequests() });
  }
  return apiSuccess({
    mine: authDisabled() ? [] : listStudentTopicRequests(session.sub),
    open: listOpenTopics(),
  });
}

/** Teacher-only queue actions. */
export async function PATCH(req: NextRequest) {
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');

  let body: {
    id?: string;
    status?: string;
    kpId?: string;
    declineNote?: string;
    mergedInto?: string;
  };
  try {
    body = await req.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, '请求格式错误');
  }
  if (!body.id) return apiError('MISSING_REQUIRED_FIELD', 400, '缺少 id');
  if (body.kpId && !KP_ID_PATTERN.test(body.kpId)) {
    return apiError('INVALID_REQUEST', 400, 'kpId 不合法');
  }

  try {
    if (body.status === 'merged') {
      if (!body.mergedInto) return apiError('MISSING_REQUIRED_FIELD', 400, '缺少合并目标');
      if (!getTopicRequest(body.mergedInto)) {
        return apiError('INVALID_REQUEST', 404, '合并目标不存在');
      }
      mergeTopicRequest(body.id, body.mergedInto);
      return apiSuccess({ request: getTopicRequest(body.id) });
    }

    // Each transition declares the states it believed it was moving from, so
    // two teachers acting on one row cannot both proceed.
    const allowedFrom: Record<string, string[]> = {
      planned: ['open'],
      generating: ['open', 'planned'],
      published: ['generating', 'planned', 'open'],
      declined: ['open', 'planned', 'generating'],
      // Recovering a row whose teacher closed their tab mid-generation.
      open: ['generating', 'planned', 'declined'],
    };
    const from = body.status ? allowedFrom[body.status] : undefined;
    if (!from) return apiError('INVALID_REQUEST', 400, '未知的目标状态');

    const request = transitionTopicRequest(
      body.id,
      body.status as Parameters<typeof transitionTopicRequest>[1],
      from as Parameters<typeof transitionTopicRequest>[2],
      { kpId: body.kpId, declineNote: body.declineNote },
    );
    return apiSuccess({ request });
  } catch (error) {
    if (error instanceof TopicRequestConflictError) {
      return apiError('INVALID_REQUEST', 409, '这条点播已被处理，请刷新后再看');
    }
    log.error('Topic request transition failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}

/** A student taking their own vote back. */
export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return apiError('MISSING_REQUIRED_FIELD', 400, '缺少 id');
  if (authDisabled() || session.role !== 'student') return apiSuccess({ withdrawn: false });

  withdrawVote(id, session.sub);
  return apiSuccess({ withdrawn: true });
}
