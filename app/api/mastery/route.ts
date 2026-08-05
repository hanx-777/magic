import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { getStudent } from "@/lib/students/store";
import { listStudentMastery } from "@/lib/knowledge-tracing/store";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");

  const requestedStudentId = req.nextUrl.searchParams.get("studentId");
  const studentId =
    session.role === "student" ? session.sub : requestedStudentId;
  if (!studentId)
    return apiError("INVALID_REQUEST", 400, "studentId is required");
  if (!getStudent(studentId))
    return apiError("INVALID_REQUEST", 404, "学生不存在");
  if (session.role === "student" && studentId !== session.sub)
    return apiError("INVALID_REQUEST", 403, "无权查看其他学生数据");

  return apiSuccess({ studentId, states: listStudentMastery(studentId) });
}
