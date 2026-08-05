import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { requireRole } from "@/lib/auth/server";
import { listStudents } from "@/lib/students/store";
import { getKnowledgeConcept } from "@/lib/knowledge/store";
import { getConceptMasteryState } from "@/lib/knowledge-tracing/store";

export async function GET(req: NextRequest) {
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");
  const conceptId = req.nextUrl.searchParams.get("conceptId");
  if (!conceptId)
    return apiError("INVALID_REQUEST", 400, "conceptId is required");
  const concept = getKnowledgeConcept(conceptId);
  if (!concept) return apiError("INVALID_REQUEST", 404, "知识概念不存在");

  const students = listStudents().filter(
    (student) => student.disabledAt === null,
  );
  const rows = students.map(
    (student) =>
      getConceptMasteryState(student.id, conceptId) ?? {
        studentId: student.id,
        conceptId,
        mastery: 0,
        confidence: 0,
        evidenceCount: 0,
        status: "unstarted" as const,
        lastEvidenceAt: null,
        updatedAt: 0,
        version: 0,
        algorithmVersion: "weighted-evidence-v1",
        recentDelta: 0,
      },
  );
  const withEvidence = rows.filter((row) => row.evidenceCount > 0);
  const statusCounts = rows.reduce<Record<string, number>>((counts, row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    return counts;
  }, {});
  const avg = (key: "mastery" | "confidence") =>
    withEvidence.length === 0
      ? null
      : withEvidence.reduce((sum, row) => sum + row[key], 0) /
        withEvidence.length;
  return apiSuccess({
    concept,
    totalStudents: rows.length,
    studentsWithEvidence: withEvidence.length,
    statusCounts,
    averageMastery: avg("mastery"),
    averageConfidence: avg("confidence"),
    rows,
  });
}
