import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { llmApiError } from '@/lib/server/llm-error-response';
import { getSessionFromRequest } from '@/lib/auth/server';
import { authDisabled } from '@/lib/auth/session';
import { isStudentActive } from '@/lib/students/store';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { buildPrompt } from '@/lib/prompts';
import { callLLM } from '@/lib/ai/llm';
import { extractJson } from '@/lib/ai/extract-json';
import { listPublishedKnowledgePoints } from '@/lib/kp/store';
import { KP_ID_PATTERN } from '@/lib/kp/schema';
import {
  MAX_TURNS,
  addTurn,
  countTurns,
  createExplainRequest,
  getExplainRequest,
  hasSolutionTurn,
  listStudentRequests,
  listTurns,
  markAnswered,
  markFailed,
} from '@/lib/explain/store';

const log = createLogger('LearnAsk');

/**
 * 习题讲解：学生自带一道题，拿到讲解。
 *
 * Two server-enforced tiers. The first explains how to think about the problem
 * and deliberately withholds the final answer; the second hands over the full
 * worked solution and is only reachable by a separate, recorded click.
 *
 * The restraint is enforced HERE, not in the UI: returning everything and
 * hiding half of it behind an accordion would put the answer in the network
 * response, which is not restraint at all.
 *
 * Deliberately NOT under /api/kp/* — that prefix is teacher-only.
 */

export const MAX_QUESTION = 4000;
export const MAX_ATTEMPT = 2000;
export const MAX_FOLLOWUP = 300;
/** Total request body, as a blunt guard against a paste that blows the context window. */
const MAX_BODY = 8000;

interface AskBody {
  action?: 'new' | 'solution' | 'followup';
  question?: string;
  myAttempt?: string;
  subject?: string;
  kpId?: string;
  askId?: string;
  followUp?: string;
  clientId?: string;
}

function solutionAllowed(): boolean {
  // A real lever for a teacher who doesn't want full answers handed out,
  // without building a policy UI.
  return process.env.EXPLAIN_ALLOW_SOLUTION !== 'false';
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');

  const raw = await req.text();
  if (raw.length > MAX_BODY) {
    return apiError('INVALID_REQUEST', 400, '内容太长了，请精简后再问');
  }
  let body: AskBody;
  try {
    body = JSON.parse(raw);
  } catch {
    return apiError('INVALID_REQUEST', 400, '请求格式错误');
  }

  // Identity checks run BEFORE any model call, so a disabled student or a
  // malformed request never costs anything.
  const isStudent = !authDisabled() && session.role === 'student';
  if (isStudent && !isStudentActive(session.sub)) {
    return apiError('INVALID_REQUEST', 403, '该学号已停用，请联系老师');
  }

  try {
    if (body.action === 'solution' || body.action === 'followup') {
      return await handleFollowOn(req, body, session.sub, isStudent);
    }
    return await handleNew(req, body, session.sub, isStudent);
  } catch (error) {
    log.error('Ask failed:', error);
    return llmApiError(error);
  }
}

async function handleNew(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  const question = (body.question ?? '').trim();
  if (!question) return apiError('MISSING_REQUIRED_FIELD', 400, '请把题目贴进来');
  if (question.length > MAX_QUESTION) {
    return apiError('INVALID_REQUEST', 400, `题目太长了，请控制在 ${MAX_QUESTION} 字以内`);
  }
  const myAttempt = (body.myAttempt ?? '').trim() || undefined;
  if (myAttempt && myAttempt.length > MAX_ATTEMPT) {
    return apiError('INVALID_REQUEST', 400, `你的思路太长了，请控制在 ${MAX_ATTEMPT} 字以内`);
  }
  if (body.kpId && !KP_ID_PATTERN.test(body.kpId)) {
    return apiError('INVALID_REQUEST', 400, 'kpId 不合法');
  }

  const published = await listPublishedKnowledgePoints();
  const knownIds = new Set(published.map((k) => k.id));
  const publishedList =
    published
      .slice(0, 60)
      .map((k) => `- ${k.id}: ${k.title}`)
      .join('\n') || '（暂无）';

  // Written before the model is called: the question itself is the artifact,
  // and a model failure must not erase the fact that a student asked.
  const record = isStudent
    ? createExplainRequest({
        studentId,
        question,
        myAttempt,
        subject: body.subject?.slice(0, 40),
        kpId: body.kpId,
        clientId: body.clientId,
      })
    : null;

  const prompt = buildPrompt('exercise-explain', {
    question,
    myAttempt: myAttempt ?? '',
    subject: body.subject ?? '',
    publishedList,
  });
  if (!prompt) return apiError('INTERNAL_ERROR', 500, '讲解提示词加载失败');

  const { model } = await resolveModelFromRequest(req, body, 'exercise-explain');

  let payload: Record<string, unknown>;
  try {
    const { text } = await callLLM(
      { model, system: prompt.system, prompt: prompt.user, maxOutputTokens: 3000 },
      'exercise-explain',
      { retries: 1, validate: explainRetryValidate(knownIds) },
      { mode: 'disabled', enabled: false },
    );
    payload = validateExplain(extractJson(text), knownIds);
  } catch (error) {
    if (record) markFailed(record.id);
    throw error;
  }

  if (record) {
    addTurn({ requestId: record.id, kind: 'explain', payload });
    markAnswered(record.id, {
      topics: payload.topics as string[],
      relatedKpIds: payload.relatedKpIds as string[],
      offTopic: payload.offTopic === true,
    });
  }

  return apiSuccess({
    askId: record?.id ?? null,
    persisted: !!record,
    turn: { kind: 'explain', payload },
  });
}

async function handleFollowOn(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  if (!isStudent) {
    return apiError('INVALID_REQUEST', 400, '当前身份无法继续这次提问');
  }
  if (!body.askId) return apiError('MISSING_REQUIRED_FIELD', 400, '缺少 askId');

  const record = getExplainRequest(body.askId);
  // 404 rather than 403 when it belongs to someone else — never leak that an
  // id exists.
  if (!record || record.studentId !== studentId) {
    return apiError('INVALID_REQUEST', 404, '提问不存在');
  }
  if (countTurns(record.id) >= MAX_TURNS) {
    return apiError('INVALID_REQUEST', 400, '这道题的追问次数用完了，可以另起一个提问');
  }

  if (body.action === 'solution') {
    if (!solutionAllowed()) {
      return apiError('INVALID_REQUEST', 409, '老师关闭了「看完整解答」');
    }
    if (hasSolutionTurn(record.id)) {
      const existing = listTurns(record.id).find((t) => t.kind === 'solution')!;
      return apiSuccess({ askId: record.id, persisted: true, turn: existing });
    }
    return runFollowOn(req, body, record.id, 'solution', {
      question: record.question,
      myAttempt: record.myAttempt ?? '',
    });
  }

  const followUp = (body.followUp ?? '').trim();
  if (!followUp) return apiError('MISSING_REQUIRED_FIELD', 400, '请写下你的追问');
  if (followUp.length > MAX_FOLLOWUP) {
    return apiError('INVALID_REQUEST', 400, `追问请控制在 ${MAX_FOLLOWUP} 字以内`);
  }
  return runFollowOn(
    req,
    body,
    record.id,
    'followup',
    { question: record.question, myAttempt: record.myAttempt ?? '', followUp },
    followUp,
  );
}

async function runFollowOn(
  req: NextRequest,
  body: AskBody,
  requestId: string,
  kind: 'solution' | 'followup',
  vars: Record<string, string>,
  ask?: string,
) {
  const prompt = buildPrompt('exercise-solution', vars);
  if (!prompt) return apiError('INTERNAL_ERROR', 500, '解答提示词加载失败');

  const { model } = await resolveModelFromRequest(req, body, 'exercise-solution');
  const { text } = await callLLM(
    { model, system: prompt.system, prompt: prompt.user, maxOutputTokens: 6000 },
    'exercise-solution',
    { retries: 1, validate: solutionRetryValidate },
    { mode: 'disabled', enabled: false },
  );

  const payload = validateSolution(extractJson(text));
  const turn = addTurn({ requestId, kind, payload, ask });
  return apiSuccess({ askId: requestId, persisted: true, turn });
}

/** Field-by-field, following app/api/code-diagnose/route.ts. */
function validateExplain(raw: unknown, knownIds: Set<string>): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) throw new ParseError();
  const o = raw as Record<string, unknown>;
  const strArr = (v: unknown, cap: number) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, cap) : [];

  if (typeof o.restate !== 'string' || !o.restate) throw new ParseError();
  const steps = Array.isArray(o.steps)
    ? o.steps
        .filter(
          (s): s is { title: string; detail: string } =>
            typeof s === 'object' &&
            s !== null &&
            typeof (s as { title?: unknown }).title === 'string' &&
            typeof (s as { detail?: unknown }).detail === 'string',
        )
        .slice(0, 6)
    : [];

  return {
    restate: o.restate,
    topics: strArr(o.topics, 3),
    approach: typeof o.approach === 'string' ? o.approach : '',
    steps,
    checkYourself: strArr(o.checkYourself, 3),
    // The model may name a knowledge point that doesn't exist; drop anything
    // that isn't in the class's real library so the links can't 404.
    relatedKpIds: strArr(o.relatedKpIds, 3).filter((id) => knownIds.has(id)),
    confidence:
      o.confidence === 'high' || o.confidence === 'low' ? o.confidence : ('medium' as const),
    offTopic: o.offTopic === true,
  };
}

function validateSolution(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) throw new ParseError();
  const o = raw as Record<string, unknown>;
  if (typeof o.solution !== 'string' || !o.solution) throw new ParseError();
  return {
    solution: o.solution,
    answer: typeof o.answer === 'string' ? o.answer : '',
    commonMistakes: Array.isArray(o.commonMistakes)
      ? o.commonMistakes.filter((x): x is string => typeof x === 'string').slice(0, 3)
      : [],
  };
}

class ParseError extends Error {
  constructor() {
    super('模型返回的内容无法解析');
    this.name = 'ParseError';
  }
}

/**
 * These two wrap the hand-rolled (non-zod) validators above into callLLM's
 * validate() shape, so a parse failure gets one retry with feedback instead
 * of failing the whole request on the first bad response. `extractJson`
 * itself throwing (not just a schema mismatch) is caught the same way — both
 * are "the model didn't return what was asked for".
 */
function explainRetryValidate(knownIds: Set<string>): (text: string) => true | string {
  return (text: string) => {
    try {
      validateExplain(extractJson(text), knownIds);
      return true;
    } catch {
      return '你上一次的输出没有通过校验：必须是严格 JSON 对象，且 restate 字段必须是非空字符串。请重新输出完整的严格 JSON，不要包含代码围栏或其他说明文字。';
    }
  };
}

function solutionRetryValidate(text: string): true | string {
  try {
    validateSolution(extractJson(text));
    return true;
  } catch {
    return '你上一次的输出没有通过校验：必须是严格 JSON 对象，且 solution 字段必须是非空字符串。请重新输出完整的严格 JSON，不要包含代码围栏或其他说明文字。';
  }
}

/** The caller's own questions. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError('INVALID_REQUEST', 401, '请先登录');
  if (authDisabled() || session.role !== 'student') {
    return apiSuccess({ requests: [], request: null, turns: [] });
  }

  const askId = req.nextUrl.searchParams.get('askId');
  if (!askId) return apiSuccess({ requests: listStudentRequests(session.sub) });

  const record = getExplainRequest(askId);
  if (!record || record.studentId !== session.sub) {
    return apiError('INVALID_REQUEST', 404, '提问不存在');
  }
  return apiSuccess({ request: record, turns: listTurns(record.id) });
}
