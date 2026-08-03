import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { authDisabled } from "@/lib/auth/session";
import { isStudentActive } from "@/lib/students/store";
import { studioPlanSchema } from "@/lib/explain/studio-schema";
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

function hintLevelFromEvent(event: { payload: unknown }): number | null {
  const level = payloadObject(event.payload).level;
  return Number.isInteger(level) && (level as number) >= 1 && (level as number) <= 3
    ? (level as number)
    : null;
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
    body = JSON.parse(await req.text());
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }
  const clientId =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).clientId
      : null;
  if (typeof clientId !== "string" || !clientId.trim()) {
    return apiError("MISSING_REQUIRED_FIELD", 400, "缺少 clientId");
  }
  if (clientId.length > 120) {
    return apiError("INVALID_REQUEST", 400, "clientId 过长");
  }

  const parsedPlan = studioPlanSchema.safeParse(studio.artifacts.plan);
  if (!parsedPlan.success) {
    return apiError("INVALID_REQUEST", 409, "学习路径尚未准备完成");
  }

  const prior = listLearningEvents(askId).filter(
    (event) => event.type === "hint_revealed",
  );
  const duplicate = prior.find((event) => event.clientId === clientId);
  if (duplicate) {
    const level = hintLevelFromEvent(duplicate);
    if (!level) return apiError("INVALID_REQUEST", 409, "提示记录异常");
    return apiSuccess({
      level,
      hint: parsedPlan.data.hints[level - 1],
      event: duplicate,
    });
  }

  const highest = prior.reduce((max, event) => {
    const level = hintLevelFromEvent(event);
    return level ? Math.max(max, level) : max;
  }, 0);
  if (highest >= parsedPlan.data.hints.length) {
    return apiError("INVALID_REQUEST", 409, "提示已全部解锁");
  }

  const level = highest + 1;
  const event = recordLearningEvent({
    requestId: askId,
    studentId: session.sub,
    type: "hint_revealed",
    payload: { level },
    clientId,
  });
  return apiSuccess({ level, hint: parsedPlan.data.hints[level - 1], event });
}
