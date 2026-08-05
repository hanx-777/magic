import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { requireRole } from "@/lib/auth/server";
import { getStudent } from "@/lib/students/store";
import {
  recomputeAllStudents,
  recomputeStudentMastery,
} from "@/lib/knowledge-tracing/store";

export async function POST(req: NextRequest) {
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");
  let body: { studentId?: unknown };
  try {
    body = (await req.json()) as { studentId?: unknown };
  } catch {
    body = {};
  }
  if (body.studentId !== undefined && typeof body.studentId !== "string")
    return apiError("INVALID_REQUEST", 400, "studentId 不合法");
  if (typeof body.studentId === "string" && !getStudent(body.studentId))
    return apiError("INVALID_REQUEST", 404, "学生不存在");

  const statesRecomputed = body.studentId
    ? recomputeStudentMastery(body.studentId).length
    : recomputeAllStudents();
  return apiSuccess({
    algorithmVersion: "weighted-evidence-v1",
    studentId: body.studentId ?? null,
    statesRecomputed,
  });
}
