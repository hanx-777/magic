import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getAuthReadiness } from "@/lib/auth/readiness";
import { SESSION_COOKIE, sessionSecret } from "@/lib/auth/session";
import { createAuthSession, registerAccount } from "@/lib/auth/accounts";
import { isSameOriginRequest } from "@/lib/auth/request";

const REMEMBER_TTL_SECONDS = 30 * 24 * 60 * 60;

export async function POST(req: NextRequest) {
  const readiness = getAuthReadiness();
  if (!readiness.ready || !sessionSecret()) {
    return apiError(
      "AUTH_NOT_READY",
      503,
      readiness.message ?? "认证服务未就绪，请联系管理员",
    );
  }
  if (!isSameOriginRequest(req)) {
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");
  }

  let body: {
    username?: unknown;
    password?: unknown;
    passwordConfirmation?: unknown;
    role?: unknown;
    displayName?: unknown;
    inviteCode?: unknown;
    remember?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }

  if (
    typeof body.passwordConfirmation === "string" &&
    body.password !== body.passwordConfirmation
  ) {
    return apiError("INVALID_REQUEST", 400, "两次输入的密码不一致");
  }
  if (body.role !== "student" && body.role !== "teacher") {
    return apiError("INVALID_REQUEST", 400, "请选择账号角色");
  }

  try {
    const account = registerAccount({
      username: typeof body.username === "string" ? body.username : "",
      password: typeof body.password === "string" ? body.password : "",
      role: body.role,
      displayName:
        typeof body.displayName === "string" ? body.displayName : undefined,
      inviteCode:
        typeof body.inviteCode === "string" ? body.inviteCode : undefined,
    });
    const remember = body.remember !== false;
    const session = createAuthSession(account.id, remember, {
      userAgent: req.headers.get("user-agent") ?? undefined,
      ipAddress:
        req.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim() ||
        req.headers.get("x-real-ip")?.trim() ||
        "unknown",
    });
    const res = apiSuccess(
      {
        role: account.role,
        name: account.displayName,
        migratedStudent: Boolean(account.studentId && body.inviteCode),
      },
      201,
    );
    const parts = [
      `${SESSION_COOKIE}=${session.token}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
    ];
    if (remember) parts.push(`Max-Age=${REMEMBER_TTL_SECONDS}`);
    if (process.env.NODE_ENV === "production") parts.push("Secure");
    res.headers.append("Set-Cookie", parts.join("; "));
    return res;
  } catch (error) {
    return apiError(
      "INVALID_REQUEST",
      400,
      error instanceof Error ? error.message : "注册失败",
    );
  }
}
