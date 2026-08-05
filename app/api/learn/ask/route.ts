import { after, NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { createLogger } from "@/lib/logger";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { llmApiError } from "@/lib/server/llm-error-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { isStudentActive } from "@/lib/students/store";
import { resolveModelFromRequest } from "@/lib/server/resolve-model";
import { runStudioAnalysis } from "@/lib/explain/studio-analysis";
import { getOwnedExplainAttachment } from "@/lib/explain/attachments";
import {
  appendStudioSupplement,
  beginStudioAnalysis,
  canRevealStudioSolution,
  createStudioSession,
  getStudioSession,
  getStudioSessionByClientId,
  listLearningEvents,
  markStudioSolutionRevealed,
  saveStudioArtifact,
  saveStudioWorkspaceState,
  toPublicStudioSession,
} from "@/lib/explain/studio-store";
import {
  studioPlanSchema,
  studioWorkspaceStateSchema,
} from "@/lib/explain/studio-schema";
import { buildPrompt } from "@/lib/prompts";
import { callLLM } from "@/lib/ai/llm";
import { extractJson } from "@/lib/ai/extract-json";
import {
  evidenceBundleToPromptJson,
  sanitizeInvalidEvidenceCitations,
} from "@/lib/knowledge-base/evidence";
import {
  createEvidenceBundle,
  retrieveKnowledge,
} from "@/lib/knowledge-base/store";
import { listPublishedKnowledgePoints } from "@/lib/kp/store";
import { KP_ID_PATTERN } from "@/lib/kp/schema";
import {
  MAX_TURNS,
  addTurn,
  claimExplainTurn,
  completeExplainTurn,
  createExplainRequest,
  getExplainRequest,
  listStudentRequests,
  listTurns,
  markAnswered,
  markFailed,
  releaseExplainTurnClaim,
} from "@/lib/explain/store";

const log = createLogger("LearnAsk");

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
const MAX_BODY = 64000;
const MAX_INITIAL_CODE = 50000;
const ANALYSIS_STALE_MS = 2 * 60 * 1000;

interface AskBody {
  action?:
    | "new"
    | "retry"
    | "supplement"
    | "progress"
    | "solution"
    | "followup";
  mode?: "studio";
  question?: string;
  myAttempt?: string;
  initialCode?: string;
  attachmentId?: string;
  subject?: string;
  kpId?: string;
  askId?: string;
  followUp?: string;
  supplement?: string;
  workspaceState?: unknown;
  workspaceRevision?: number;
  analysisGeneration?: number;
  clientId?: string;
}

function solutionAllowed(): boolean {
  // A real lever for a teacher who doesn't want full answers handed out,
  // without building a policy UI.
  return process.env.EXPLAIN_ALLOW_SOLUTION !== "false";
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");

  const raw = await req.text();
  if (raw.length > MAX_BODY) {
    return apiError("INVALID_REQUEST", 400, "内容太长了，请精简后再问");
  }
  let body: AskBody;
  try {
    body = JSON.parse(raw);
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }

  // Identity checks run BEFORE any model call, so a disabled student or a
  // malformed request never costs anything.
  const isStudent = session.role === "student";
  if (isStudent && !isStudentActive(session.sub)) {
    return apiError("INVALID_REQUEST", 403, "该学号已停用，请联系老师");
  }

  try {
    if (body.action === "retry") {
      return handleStudioRetry(req, body, session.sub, isStudent);
    }
    if (body.action === "supplement") {
      return handleStudioSupplement(req, body, session.sub, isStudent);
    }
    if (body.action === "progress") {
      return handleStudioProgress(body, session.sub, isStudent);
    }
    if (body.action === "solution" || body.action === "followup") {
      return await handleFollowOn(req, body, session.sub, isStudent);
    }
    if (body.mode === "studio") {
      return handleStudioNew(req, body, session.sub, isStudent);
    }
    return await handleNew(req, body, session.sub, isStudent);
  } catch (error) {
    log.error("Ask failed:", error);
    return llmApiError(error);
  }
}

function studioModelParams(req: NextRequest) {
  return {
    modelString: req.headers.get("x-model") || undefined,
    apiKey: req.headers.get("x-api-key") || undefined,
    baseUrl: req.headers.get("x-base-url") || undefined,
    providerType: req.headers.get("x-provider-type") || undefined,
  };
}

function scheduleStudioAnalysis(requestId: string, req: NextRequest): void {
  const modelParams = studioModelParams(req);
  const generation = beginStudioAnalysis(requestId);
  after(async () => {
    try {
      await runStudioAnalysis({ requestId, generation, modelParams });
    } catch (error) {
      log.error(`Studio analysis ${requestId} failed:`, error);
    }
  });
}

function handleStudioRetry(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  if (!isStudent) return apiError("INVALID_REQUEST", 403, "请使用学生身份登录");
  const session = body.askId ? getStudioSession(body.askId) : null;
  if (!session || session.studentId !== studentId) {
    return apiError("INVALID_REQUEST", 404, "提问不存在");
  }
  const startedAt = session.analysisStartedAt ?? session.updatedAt;
  const stale =
    (session.studioStatus === "pending" ||
      session.studioStatus === "analyzing") &&
    Date.now() - startedAt > ANALYSIS_STALE_MS;
  if (session.studioStatus !== "failed" && !stale) {
    return apiError("INVALID_REQUEST", 409, "当前会话不需要重新分析");
  }
  scheduleStudioAnalysis(session.id, req);
  return apiSuccess(
    { askId: session.id, mode: "studio", status: "pending" },
    202,
  );
}

function handleStudioSupplement(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  if (!isStudent) return apiError("INVALID_REQUEST", 403, "请使用学生身份登录");
  const session = body.askId ? getStudioSession(body.askId) : null;
  if (!session || session.studentId !== studentId) {
    return apiError("INVALID_REQUEST", 404, "提问不存在");
  }
  const startedAt = session.analysisStartedAt ?? session.updatedAt;
  const active =
    session.studioStatus === "pending" || session.studioStatus === "analyzing";
  if (active && Date.now() - startedAt <= ANALYSIS_STALE_MS) {
    return apiError("INVALID_REQUEST", 409, "题目正在分析，请稍候");
  }
  if (session.studioStatus === "completed") {
    return apiError("INVALID_REQUEST", 409, "已完成的会话不能重新编排");
  }
  if (session.studioStatus === "ready") {
    const plan = studioPlanSchema.safeParse(session.artifacts.plan);
    if (!plan.success || plan.data.missingInformation.length === 0) {
      return apiError("INVALID_REQUEST", 409, "当前题目没有待补充条件");
    }
  }
  const supplement = (body.supplement ?? "").trim();
  if (!supplement)
    return apiError("MISSING_REQUIRED_FIELD", 400, "请补充缺少的题目信息");
  if (supplement.length > MAX_ATTEMPT) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `补充内容请控制在 ${MAX_ATTEMPT} 字以内`,
    );
  }
  appendStudioSupplement(session.id, supplement);
  scheduleStudioAnalysis(session.id, req);
  return apiSuccess(
    { askId: session.id, mode: "studio", status: "pending" },
    202,
  );
}

function handleStudioProgress(
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  if (!isStudent) return apiError("INVALID_REQUEST", 403, "请使用学生身份登录");
  const session = body.askId ? getStudioSession(body.askId) : null;
  if (!session || session.studentId !== studentId) {
    return apiError("INVALID_REQUEST", 404, "提问不存在");
  }
  const parsed = studioWorkspaceStateSchema.safeParse(body.workspaceState);
  if (!parsed.success)
    return apiError("INVALID_REQUEST", 400, "学习进度格式错误");
  if (
    !Number.isInteger(body.workspaceRevision) ||
    (body.workspaceRevision ?? -1) < 0 ||
    !Number.isInteger(body.analysisGeneration) ||
    (body.analysisGeneration ?? -1) < 0
  ) {
    return apiError("INVALID_REQUEST", 400, "学习进度版本错误");
  }
  const workspaceRevision = saveStudioWorkspaceState(
    session.id,
    studentId,
    parsed.data,
    {
      analysisGeneration: body.analysisGeneration!,
      workspaceRevision: body.workspaceRevision!,
    },
  );
  if (workspaceRevision === null) {
    const current = getStudioSession(session.id)!;
    return NextResponse.json(
      {
        success: false,
        errorCode: "INVALID_REQUEST",
        error: `学习进度已更新，请刷新后继续（当前版本 ${current.workspaceRevision}）`,
        currentWorkspaceRevision: current.workspaceRevision,
      },
      { status: 409 },
    );
  }
  return apiSuccess({ askId: session.id, persisted: true, workspaceRevision });
}

function handleStudioNew(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  if (!isStudent) return apiError("INVALID_REQUEST", 403, "请使用学生身份登录");
  if (body.clientId && body.clientId.length > 120) {
    return apiError("INVALID_REQUEST", 400, "clientId 过长");
  }
  const existing = body.clientId
    ? getStudioSessionByClientId(body.clientId, studentId)
    : null;
  if (existing) {
    const startedAt = existing.analysisStartedAt ?? existing.updatedAt;
    if (
      (existing.studioStatus === "pending" ||
        existing.studioStatus === "analyzing") &&
      Date.now() - startedAt > ANALYSIS_STALE_MS
    ) {
      scheduleStudioAnalysis(existing.id, req);
    }
    return apiSuccess(
      {
        askId: existing.id,
        persisted: true,
        mode: "studio",
        status: existing.studioStatus,
      },
      202,
    );
  }
  const question = (body.question ?? "").trim();
  if (!question && !body.attachmentId) {
    return apiError("MISSING_REQUIRED_FIELD", 400, "请填写题目或上传题目截图");
  }
  if (question.length > MAX_QUESTION) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `题目太长了，请控制在 ${MAX_QUESTION} 字以内`,
    );
  }
  const myAttempt = (body.myAttempt ?? "").trim();
  if (myAttempt.length > MAX_ATTEMPT) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `你的思路太长了，请控制在 ${MAX_ATTEMPT} 字以内`,
    );
  }
  const initialCode = body.initialCode ?? "";
  if (initialCode.length > MAX_INITIAL_CODE) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `代码太长了，请控制在 ${MAX_INITIAL_CODE} 字以内`,
    );
  }
  if (body.kpId && !KP_ID_PATTERN.test(body.kpId)) {
    return apiError("INVALID_REQUEST", 400, "kpId 不合法");
  }
  if (
    body.attachmentId &&
    !getOwnedExplainAttachment(body.attachmentId, studentId)
  ) {
    return apiError("INVALID_REQUEST", 404, "题目截图不存在");
  }

  const session = createStudioSession({
    studentId,
    question,
    myAttempt: myAttempt || undefined,
    initialCode,
    kpId: body.kpId,
    attachmentId: body.attachmentId,
    clientId: body.clientId,
  });
  scheduleStudioAnalysis(session.id, req);

  return apiSuccess(
    {
      askId: session.id,
      persisted: true,
      mode: "studio",
      status: session.studioStatus,
    },
    202,
  );
}

async function handleNew(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  const question = (body.question ?? "").trim();
  if (!question)
    return apiError("MISSING_REQUIRED_FIELD", 400, "请把题目贴进来");
  if (question.length > MAX_QUESTION) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `题目太长了，请控制在 ${MAX_QUESTION} 字以内`,
    );
  }
  const myAttempt = (body.myAttempt ?? "").trim() || undefined;
  if (myAttempt && myAttempt.length > MAX_ATTEMPT) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `你的思路太长了，请控制在 ${MAX_ATTEMPT} 字以内`,
    );
  }
  if (body.kpId && !KP_ID_PATTERN.test(body.kpId)) {
    return apiError("INVALID_REQUEST", 400, "kpId 不合法");
  }

  const published = await listPublishedKnowledgePoints();
  const knownIds = new Set(published.map((k) => k.id));
  const publishedList =
    published
      .slice(0, 60)
      .map((k) => `- ${k.id}: ${k.title}`)
      .join("\n") || "（暂无）";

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

  const evidenceQuery = [question, myAttempt ?? "", body.subject ?? ""]
    .filter(Boolean)
    .join("\n");
  const evidence = createEvidenceBundle(undefined, {
    purpose: "exercise_explain",
    query: evidenceQuery,
    sources: retrieveKnowledge(undefined, {
      query: evidenceQuery,
      topK: 5,
    }),
  });
  const prompt = buildPrompt("exercise-explain", {
    question,
    myAttempt: myAttempt ?? "",
    subject: body.subject ?? "",
    publishedList,
    evidenceBundle: evidenceBundleToPromptJson(evidence),
  });
  if (!prompt) return apiError("INTERNAL_ERROR", 500, "讲解提示词加载失败");

  const { model } = await resolveModelFromRequest(
    req,
    body,
    "exercise-explain",
  );

  let payload: Record<string, unknown>;
  try {
    const { text } = await callLLM(
      {
        model,
        system: prompt.system,
        prompt: prompt.user,
        maxOutputTokens: 3000,
      },
      "exercise-explain",
      { retries: 1, validate: explainRetryValidate(knownIds) },
      { mode: "disabled", enabled: false },
    );
    const cleaned = sanitizeInvalidEvidenceCitations(
      evidence,
      validateExplain(extractJson(text), knownIds),
    );
    payload = cleaned.value as Record<string, unknown>;
  } catch (error) {
    if (record) markFailed(record.id);
    throw error;
  }

  if (record) {
    addTurn({
      requestId: record.id,
      kind: "explain",
      payload,
      evidenceBundleId: evidence.id,
    });
    markAnswered(record.id, {
      topics: payload.topics as string[],
      relatedKpIds: payload.relatedKpIds as string[],
      offTopic: payload.offTopic === true,
    });
  }

  return apiSuccess({
    askId: record?.id ?? null,
    persisted: !!record,
    turn: { kind: "explain", payload },
    evidence,
  });
}

async function handleFollowOn(
  req: NextRequest,
  body: AskBody,
  studentId: string,
  isStudent: boolean,
) {
  if (!isStudent) {
    return apiError("INVALID_REQUEST", 400, "当前身份无法继续这次提问");
  }
  if (!body.askId) return apiError("MISSING_REQUIRED_FIELD", 400, "缺少 askId");

  const record = getExplainRequest(body.askId);
  // 404 rather than 403 when it belongs to someone else — never leak that an
  // id exists.
  if (!record || record.studentId !== studentId) {
    return apiError("INVALID_REQUEST", 404, "提问不存在");
  }
  if (body.action === "solution") {
    const studio = getStudioSession(record.id);
    if (studio && !canRevealStudioSolution(record.id, studentId)) {
      return apiError(
        "INVALID_REQUEST",
        409,
        "请先完成一个检查点或运行一次代码",
      );
    }
    if (!solutionAllowed()) {
      return apiError("INVALID_REQUEST", 409, "老师关闭了「看完整解答」");
    }
    return runClaimedFollowOn({
      req,
      body,
      requestId: record.id,
      studentId,
      kind: "solution",
      clientId: `solution:${record.id}`,
      vars: {
        question: record.question,
        myAttempt: record.myAttempt ?? "",
        currentCode: studio?.initialCode ?? "",
      },
    });
  }

  const followUp = (body.followUp ?? "").trim();
  if (!followUp)
    return apiError("MISSING_REQUIRED_FIELD", 400, "请写下你的追问");
  if (followUp.length > MAX_FOLLOWUP) {
    return apiError(
      "INVALID_REQUEST",
      400,
      `追问请控制在 ${MAX_FOLLOWUP} 字以内`,
    );
  }
  const clientId = body.clientId?.trim() || randomUUID();
  if (clientId.length > 120) {
    return apiError("INVALID_REQUEST", 400, "clientId 过长");
  }
  return runClaimedFollowOn({
    req,
    body,
    requestId: record.id,
    studentId,
    kind: "followup",
    clientId,
    vars: {
      question: record.question,
      myAttempt: record.myAttempt ?? "",
      currentCode: getStudioSession(record.id)?.initialCode ?? "",
      followUp,
    },
    ask: followUp,
  });
}

async function runClaimedFollowOn(input: {
  req: NextRequest;
  body: AskBody;
  requestId: string;
  studentId: string;
  kind: "solution" | "followup";
  clientId: string;
  vars: Record<string, string>;
  ask?: string;
}) {
  const claim = claimExplainTurn({
    requestId: input.requestId,
    kind: input.kind,
    clientId: input.clientId,
    maxTurns: MAX_TURNS,
  });
  if (claim.status === "existing") {
    if (input.kind === "solution" && getStudioSession(input.requestId)) {
      markStudioSolutionRevealed(input.requestId, input.studentId);
    }
    return apiSuccess({
      askId: input.requestId,
      persisted: true,
      turn: claim.turn,
    });
  }
  if (claim.status === "in_progress") {
    return apiError("INVALID_REQUEST", 409, "这一步正在生成，请稍后重试");
  }
  if (claim.status === "limit") {
    return apiError(
      "INVALID_REQUEST",
      400,
      "这道题的追问次数用完了，可以另起一个提问",
    );
  }

  try {
    const response = await runFollowOn({ ...input, claimId: claim.claimId });
    if (input.kind === "solution" && getStudioSession(input.requestId)) {
      markStudioSolutionRevealed(input.requestId, input.studentId);
    }
    return response;
  } catch (error) {
    releaseExplainTurnClaim(claim.claimId);
    throw error;
  }
}

async function runFollowOn(input: {
  req: NextRequest;
  body: AskBody;
  requestId: string;
  kind: "solution" | "followup";
  clientId: string;
  claimId: string;
  vars: Record<string, string>;
  ask?: string;
}) {
  const evidenceQuery = Object.values(input.vars).filter(Boolean).join("\n");
  const evidence = createEvidenceBundle(undefined, {
    purpose:
      input.kind === "solution" ? "exercise_solution" : "exercise_followup",
    query: evidenceQuery,
    sources: retrieveKnowledge(undefined, {
      query: evidenceQuery,
      topK: 5,
    }),
  });
  const prompt = buildPrompt("exercise-solution", {
    ...input.vars,
    evidenceBundle: evidenceBundleToPromptJson(evidence),
  });
  if (!prompt) throw new Error("解答提示词加载失败");

  const { model } = await resolveModelFromRequest(
    input.req,
    input.body,
    "exercise-solution",
  );
  const { text } = await callLLM(
    {
      model,
      system: prompt.system,
      prompt: prompt.user,
      maxOutputTokens: 6000,
    },
    "exercise-solution",
    { retries: 1, validate: solutionRetryValidate },
    { mode: "disabled", enabled: false },
  );

  const cleaned = sanitizeInvalidEvidenceCitations(
    evidence,
    validateSolution(extractJson(text)),
  );
  const payload = cleaned.value as Record<string, unknown>;
  const turn = completeExplainTurn({
    claimId: input.claimId,
    requestId: input.requestId,
    kind: input.kind,
    clientId: input.clientId,
    payload,
    ask: input.ask,
    evidenceBundleId: evidence.id,
  });
  if (input.kind === "solution" && getStudioSession(input.requestId)) {
    saveStudioArtifact(input.requestId, "solution", payload);
  }
  return apiSuccess({
    askId: input.requestId,
    persisted: true,
    turn,
    evidence,
    evidenceWarning: cleaned.warning,
  });
}

/** Field-by-field, following app/api/code-diagnose/route.ts. */
function validateExplain(
  raw: unknown,
  knownIds: Set<string>,
): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null) throw new ParseError();
  const o = raw as Record<string, unknown>;
  const strArr = (v: unknown, cap: number) =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string").slice(0, cap)
      : [];

  if (typeof o.restate !== "string" || !o.restate) throw new ParseError();
  const steps = Array.isArray(o.steps)
    ? o.steps
        .filter(
          (s): s is { title: string; detail: string } =>
            typeof s === "object" &&
            s !== null &&
            typeof (s as { title?: unknown }).title === "string" &&
            typeof (s as { detail?: unknown }).detail === "string",
        )
        .slice(0, 6)
    : [];

  return {
    restate: o.restate,
    topics: strArr(o.topics, 3),
    approach: typeof o.approach === "string" ? o.approach : "",
    steps,
    checkYourself: strArr(o.checkYourself, 3),
    // The model may name a knowledge point that doesn't exist; drop anything
    // that isn't in the class's real library so the links can't 404.
    relatedKpIds: strArr(o.relatedKpIds, 3).filter((id) => knownIds.has(id)),
    confidence:
      o.confidence === "high" || o.confidence === "low"
        ? o.confidence
        : ("medium" as const),
    offTopic: o.offTopic === true,
  };
}

function validateSolution(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null) throw new ParseError();
  const o = raw as Record<string, unknown>;
  if (typeof o.solution !== "string" || !o.solution) throw new ParseError();
  return {
    solution: o.solution,
    answer: typeof o.answer === "string" ? o.answer : "",
    commonMistakes: Array.isArray(o.commonMistakes)
      ? o.commonMistakes
          .filter((x): x is string => typeof x === "string")
          .slice(0, 3)
      : [],
  };
}

class ParseError extends Error {
  constructor() {
    super("模型返回的内容无法解析");
    this.name = "ParseError";
  }
}

/**
 * These two wrap the hand-rolled (non-zod) validators above into callLLM's
 * validate() shape, so a parse failure gets one retry with feedback instead
 * of failing the whole request on the first bad response. `extractJson`
 * itself throwing (not just a schema mismatch) is caught the same way — both
 * are "the model didn't return what was asked for".
 */
function explainRetryValidate(
  knownIds: Set<string>,
): (text: string) => true | string {
  return (text: string) => {
    try {
      validateExplain(extractJson(text), knownIds);
      return true;
    } catch {
      return "你上一次的输出没有通过校验：必须是严格 JSON 对象，且 restate 字段必须是非空字符串。请重新输出完整的严格 JSON，不要包含代码围栏或其他说明文字。";
    }
  };
}

function solutionRetryValidate(text: string): true | string {
  try {
    validateSolution(extractJson(text));
    return true;
  } catch {
    return "你上一次的输出没有通过校验：必须是严格 JSON 对象，且 solution 字段必须是非空字符串。请重新输出完整的严格 JSON，不要包含代码围栏或其他说明文字。";
  }
}

/** The caller's own questions. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");
  if (session.role !== "student") {
    return apiSuccess({ requests: [], request: null, turns: [] });
  }

  const askId = req.nextUrl.searchParams.get("askId");
  if (!askId) return apiSuccess({ requests: listStudentRequests(session.sub) });

  const studio = getStudioSession(askId);
  if (studio) {
    if (studio.studentId !== session.sub) {
      return apiError("INVALID_REQUEST", 404, "提问不存在");
    }
    const events = listLearningEvents(studio.id);
    return apiSuccess({
      request: toPublicStudioSession(studio, events),
      events,
      turns: listTurns(studio.id),
    });
  }

  const record = getExplainRequest(askId);
  if (!record || record.studentId !== session.sub) {
    return apiError("INVALID_REQUEST", 404, "提问不存在");
  }
  return apiSuccess({ request: record, turns: listTurns(record.id) });
}
