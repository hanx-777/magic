import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { SESSION_COOKIE, sessionSecret } from "@/lib/auth/session";
import { getAuthReadiness } from "@/lib/auth/readiness";
import {
  clearLoginFailures,
  createAuthSession,
  findAccountForLogin,
  getPasswordHash,
  isLoginBlocked,
  markAccountLogin,
  recordLoginFailure,
  verifyPassword,
} from "@/lib/auth/accounts";
import { touchStudent } from "@/lib/students/store";
import { isSameOriginRequest } from "@/lib/auth/request";

const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Sign in with a personal account; the server owns the account role. */
export async function POST(req: NextRequest) {
  const readiness = getAuthReadiness();
  if (!readiness.ready) {
    return apiError(
      "AUTH_NOT_READY",
      503,
      readiness.message ?? "认证服务未就绪，请联系管理员",
    );
  }
  if (!sessionSecret())
    return apiError("AUTH_NOT_READY", 503, "认证服务未就绪，请联系管理员");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");

  let body: {
    username?: unknown;
    password?: unknown;
    remember?: unknown;
    role?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }

  const username =
    typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const requestedRole =
    body.role === undefined
      ? undefined
      : body.role === "student" || body.role === "teacher"
        ? body.role
        : null;
  if (!username || !password) {
    return apiError("MISSING_REQUIRED_FIELD", 400, "请输入账号和密码");
  }
  if (requestedRole === null) {
    return apiError("INVALID_REQUEST", 400, "登录身份不正确");
  }

  const ipAddress =
    req.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  if (isLoginBlocked(username, ipAddress)) {
    return apiError("RATE_LIMITED", 429, "登录失败次数过多，请稍后再试");
  }

  const account = findAccountForLogin(username);
  const passwordHash = account ? getPasswordHash(username) : null;
  if (
    !account ||
    !passwordHash ||
    !verifyPassword(password, passwordHash) ||
    (requestedRole !== undefined && account.role !== requestedRole)
  ) {
    recordLoginFailure(username, ipAddress);
    return apiError("INVALID_REQUEST", 401, "账号或密码错误");
  }

  clearLoginFailures(username, ipAddress);
  markAccountLogin(account.id);
  if (account.role === "student" && account.studentId)
    touchStudent(account.studentId);

  const remember = body.remember !== false;
  const session = createAuthSession(account.id, remember, {
    userAgent: req.headers.get("user-agent") ?? undefined,
    ipAddress,
  });
  return setSessionCookie(
    apiSuccess({ role: account.role, name: account.displayName }),
    session.token,
    remember,
  );
}

function setSessionCookie(
  res: Response,
  token: string,
  remember: boolean,
): Response {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (remember) parts.push(`Max-Age=${Math.floor(REMEMBER_TTL_MS / 1000)}`);
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  res.headers.append("Set-Cookie", parts.join("; "));
  return res;
}
