import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { requireRole } from "@/lib/auth/server";
import {
  createRegistrationInvite,
  revokeRegistrationInvites,
} from "@/lib/auth/accounts";
import { isSameOriginRequest } from "@/lib/auth/request";

export async function POST(req: NextRequest) {
  const teacher = await requireRole(req, "teacher");
  if (!teacher) return apiError("INVALID_REQUEST", 403, "需要教师权限");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");

  let body: { studentId?: unknown };
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }
  if (typeof body.studentId !== "string" || !body.studentId.trim())
    return apiError("MISSING_REQUIRED_FIELD", 400, "缺少 studentId");
  try {
    const invite = createRegistrationInvite(body.studentId, teacher.sub);
    return apiSuccess({ code: invite.code, expiresAt: invite.expiresAt });
  } catch (error) {
    return apiError(
      "INVALID_REQUEST",
      400,
      error instanceof Error ? error.message : "邀请码生成失败",
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");
  const studentId = req.nextUrl.searchParams.get("studentId");
  if (!studentId)
    return apiError("MISSING_REQUIRED_FIELD", 400, "缺少 studentId");
  revokeRegistrationInvites(studentId);
  return apiSuccess({ revoked: true });
}
