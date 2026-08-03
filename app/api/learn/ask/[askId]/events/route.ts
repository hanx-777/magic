import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { authDisabled } from "@/lib/auth/session";
import { isStudentActive } from "@/lib/students/store";
import {
  learningEventTypeSchema,
  studioPlanSchema,
  type StudioStep,
} from "@/lib/explain/studio-schema";
import {
  getStudioSession,
  listLearningEvents,
  recordLearningEvent,
} from "@/lib/explain/studio-store";

function payloadObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function allowedStepTypes(type: string): StudioStep["type"][] {
  if (type === "checkpoint_completed")
    return ["explanation", "checkpoint", "calculation", "review"];
  if (type === "trace_completed") return ["algorithmTrace", "codeTrace"];
  if (type === "code_run") return ["codeRunner"];
  return [];
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ askId: string }> },
) {
  const session = await getSessionFromRequest(req);
  if (!session || authDisabled() || session.role !== "student") {
    return apiError("INVALID_REQUEST", 401, "请先使用学生身份登录");
  }
  if (!isStudentActive(session.sub)) {
    return apiError("INVALID_REQUEST", 403, "该学号已停用，请联系老师");
  }

  const { askId } = await params;
  const studio = getStudioSession(askId);
  if (!studio || studio.studentId !== session.sub) {
    return apiError("INVALID_REQUEST", 404, "提问不存在");
  }

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 64000) {
      return apiError("INVALID_REQUEST", 400, "学习记录内容过长");
    }
    body = JSON.parse(raw);
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }
  const record = body as Record<string, unknown>;
  const parsedType = learningEventTypeSchema.safeParse(record.type);
  if (!parsedType.success) {
    return apiError("INVALID_REQUEST", 400, "未知的学习事件");
  }
  if (
    parsedType.data === "solution_revealed" ||
    parsedType.data === "validation_passed" ||
    parsedType.data === "hint_revealed"
  ) {
    return apiError("INVALID_REQUEST", 400, "该事件只能由服务端记录");
  }
  const clientId =
    typeof record.clientId === "string" ? record.clientId : undefined;
  if (clientId && clientId.length > 120) {
    return apiError("INVALID_REQUEST", 400, "clientId 过长");
  }

  const payload = payloadObject(record.payload);
  const parsedPlan = studioPlanSchema.safeParse(studio.artifacts.plan);
  if (!parsedPlan.success) {
    return apiError("INVALID_REQUEST", 409, "学习路径尚未准备完成");
  }
  const plan = parsedPlan.data;
  const stepId = typeof payload.stepId === "string" ? payload.stepId : null;
  const step = stepId ? plan.steps.find((item) => item.id === stepId) : null;
  const stepTypes = allowedStepTypes(parsedType.data);
  if (stepTypes.length > 0 && (!step || !stepTypes.includes(step.type))) {
    return apiError("INVALID_REQUEST", 400, "学习步骤与事件不匹配");
  }
  if (parsedType.data === "code_run") {
    if (
      typeof payload.code !== "string" ||
      !["AC", "WA", "RE", "TLE"].includes(String(payload.verdict)) ||
      !Number.isInteger(payload.passedCases) ||
      !Number.isInteger(payload.totalCases)
    ) {
      return apiError("INVALID_REQUEST", 400, "代码运行结果格式错误");
    }
  }
  if (
    step?.type === "checkpoint" &&
    parsedType.data === "checkpoint_completed"
  ) {
    const answer = payload.answer;
    if (typeof answer !== "string" || !answer.trim() || answer.length > 2000) {
      return apiError("INVALID_REQUEST", 400, "请提交检查点答案");
    }
    if (step.options && !step.options.includes(answer)) {
      return apiError("INVALID_REQUEST", 400, "检查点选项不合法");
    }
  }
  if (step?.type === "review") {
    const prior = listLearningEvents(askId);
    const completed = new Set(
      prior
        .filter((event) => event.type === "checkpoint_completed")
        .map((event) => payloadObject(event.payload).stepId)
        .filter((id): id is string => typeof id === "string"),
    );
    const required = plan.steps.filter((item) => item.type === "checkpoint");
    if (!required.every((item) => completed.has(item.id))) {
      return apiError("INVALID_REQUEST", 409, "请先完成学习路径中的检查点");
    }
  }

  const eventPayload = { ...payload };
  if (step?.type === "codeRunner" && parsedType.data === "code_run") {
    const total = step.testCases.filter(
      (testCase) => testCase.isHidden !== true,
    ).length;
    eventPayload.allPublicTestsPassed =
      payload.verdict === "AC" &&
      payload.totalCases === total &&
      payload.passedCases === total;
  }
  const event = recordLearningEvent({
    requestId: askId,
    studentId: session.sub,
    type: parsedType.data,
    payload: eventPayload,
    clientId,
  });
  const validationEvent = null;
  return apiSuccess({ event, validationEvent });
}
