import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { SESSION_COOKIE } from "@/lib/auth/session";
import {
  createAuthSession,
  getAccountPasswordHash,
  getAuthSession,
  setAccountPassword,
} from "@/lib/auth/accounts";
import { verifyPassword } from "@/lib/auth/password";
import { isSameOriginRequest } from "@/lib/auth/request";

export async function PATCH(req: NextRequest) {
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const current = token ? getAuthSession(token) : null;
  if (!current)
    return apiError("INVALID_REQUEST", 401, "会话已失效，请重新登录");

  let body: {
    currentPassword?: unknown;
    newPassword?: unknown;
    passwordConfirmation?: unknown;
    remember?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }
  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword =
    typeof body.newPassword === "string" ? body.newPassword : "";
  if (body.passwordConfirmation !== newPassword)
    return apiError("INVALID_REQUEST", 400, "两次输入的密码不一致");
  const oldHash = getAccountPasswordHash(current.accountId);
  if (!oldHash || !verifyPassword(currentPassword, oldHash))
    return apiError("INVALID_REQUEST", 400, "当前密码错误");

  try {
    setAccountPassword(current.accountId, newPassword);
    const remember = body.remember !== false;
    const replacement = createAuthSession(current.accountId, remember, {
      userAgent: req.headers.get("user-agent") ?? undefined,
      ipAddress: req.headers.get("x-real-ip") ?? "unknown",
    });
    const res = apiSuccess({ updated: true });
    const cookie = [
      `${SESSION_COOKIE}=${replacement.token}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      ...(remember
        ? [`Max-Age=${Math.floor((30 * 24 * 60 * 60 * 1000) / 1000)}`]
        : []),
      ...(process.env.NODE_ENV === "production" ? ["Secure"] : []),
    ].join("; ");
    res.headers.append("Set-Cookie", cookie);
    return res;
  } catch (error) {
    return apiError(
      "INVALID_REQUEST",
      400,
      error instanceof Error ? error.message : "密码修改失败",
    );
  }
}
