import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { TAXONOMY_ID_PATTERN } from "@/lib/knowledge/validation";
import { getKnowledgeConcept } from "@/lib/knowledge/store";
import {
  getConceptMasteryState,
  listLearningEvidence,
  listMasteryChangeLogs,
  listStudentMastery,
} from "@/lib/knowledge-tracing/store";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ conceptId: string }> },
) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");
  const { conceptId } = await params;
  if (!TAXONOMY_ID_PATTERN.test(conceptId))
    return apiError("INVALID_REQUEST", 400, "conceptId 不合法");
  const concept = getKnowledgeConcept(conceptId);
  if (!concept) return apiError("INVALID_REQUEST", 404, "知识概念不存在");

  const requestedStudentId = req.nextUrl.searchParams.get("studentId");
  const studentId =
    session.role === "student" ? session.sub : requestedStudentId;
  if (!studentId)
    return apiError("INVALID_REQUEST", 400, "studentId is required");
  if (session.role === "student" && studentId !== session.sub)
    return apiError("INVALID_REQUEST", 403, "无权查看其他学生数据");

  const state =
    getConceptMasteryState(studentId, conceptId) ??
    listStudentMastery(studentId).find(
      (item) => item.conceptId === conceptId,
    ) ??
    null;
  return apiSuccess({
    studentId,
    concept,
    state,
    evidence: listLearningEvidence(studentId, conceptId),
    history: listMasteryChangeLogs(studentId, conceptId),
  });
}
