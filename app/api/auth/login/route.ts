import { NextRequest } from "next/server";
import { timingSafeEqual } from "crypto";
import { createLogger } from "@/lib/logger";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  authDisabled,
  createSession,
  sessionSecret,
} from "@/lib/auth/session";
import { getAuthReadiness } from "@/lib/auth/readiness";
import {
  DEFAULT_CLASS_ID,
  findStudentByNumber,
  touchStudent,
} from "@/lib/students/store";

const log = createLogger("AuthLogin");

function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Two ways in, distinguished by which code was typed:
 *  - TEACHER_CODE            → a teacher session
 *  - CLASS_CODE + 学号 + 姓名 → a student session, but only if that number is
 *    on the roster the teacher imported. Self-enrolment is deliberately not
 *    allowed: an unrecognised number is a typo or an outsider, and silently
 *    creating a student row for it would quietly corrupt the class data.
 */
export async function POST(req: NextRequest) {
  if (authDisabled()) {
    return apiError("INVALID_REQUEST", 400, "当前部署未启用门禁，无需登录");
  }
  const readiness = getAuthReadiness();
  if (!readiness.ready) {
    return apiError(
      "AUTH_NOT_READY",
      503,
      readiness.message ?? "认证服务未就绪，请联系管理员",
    );
  }
  // Server-side key, never one of the codes below. Gated deployments now
  // require an explicit stable secret so middleware, SSR and route handlers
  // always agree after migration or restart.
  const secret = sessionSecret();
  if (!secret) {
    return apiError("AUTH_NOT_READY", 503, "认证服务未就绪，请联系管理员");
  }

  let body: {
    code?: string;
    studentNo?: string;
    name?: string;
    remember?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }

  const code = (body.code ?? "").trim();
  if (!code) return apiError("MISSING_REQUIRED_FIELD", 400, "请输入进入码");
  const remember = body.remember !== false;

  const teacherCode = process.env.TEACHER_CODE;
  const classCode = process.env.CLASS_CODE || process.env.ACCESS_CODE;

  // Teacher first: if a deployment sets TEACHER_CODE and CLASS_CODE to the
  // same value, the more privileged role is the safer resolution to fail
  // toward for the person who configured it that way.
  if (teacherCode && constantTimeEquals(code, teacherCode)) {
    const token = await createSession(
      { sub: "teacher", role: "teacher", name: "教师" },
      secret,
    );
    return setSessionCookie(apiSuccess({ role: "teacher" }), token, remember);
  }

  if (classCode && constantTimeEquals(code, classCode)) {
    const studentNo = (body.studentNo ?? "").trim();
    const name = (body.name ?? "").trim();
    if (!studentNo)
      return apiError("MISSING_REQUIRED_FIELD", 400, "请输入学号");

    const student = findStudentByNumber(studentNo, DEFAULT_CLASS_ID);
    if (!student) {
      log.warn(`Rejected sign-in for unknown student number: ${studentNo}`);
      return apiError("INVALID_REQUEST", 403, "学号不在花名册里，请联系老师");
    }
    // The typed name is not trusted over the roster: the roster is the
    // teacher's record, and letting a student rename themselves at sign-in
    // would make the dashboard disagree with the teacher's own list.
    if (name && name !== student.displayName) {
      log.info(`Name mismatch at sign-in for ${studentNo}: typed "${name}"`);
    }
    touchStudent(student.id);

    const token = await createSession(
      { sub: student.id, role: "student", name: student.displayName },
      secret,
    );
    return setSessionCookie(
      apiSuccess({ role: "student", name: student.displayName }),
      token,
      remember,
    );
  }

  return apiError("INVALID_REQUEST", 401, "进入码不正确");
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
  if (remember) parts.push(`Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  res.headers.append("Set-Cookie", parts.join("; "));
  return res;
}
