import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import {
  AttributionValidationError,
  correctAttribution,
} from "@/lib/personalization/store";

const bodySchema = z.object({
  conceptId: z.string().min(1),
  errorCode: z.string().min(1).optional(),
  explanation: z.string().min(1).max(2000),
  expectedVersion: z.number().int().positive().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ attributionId: string }> },
) {
  const reviewer = await requireRole(req, "teacher");
  if (!reviewer) return apiError("INVALID_REQUEST", 403, "需要教师权限");
  try {
    const { attributionId } = await params;
    const body = bodySchema.parse(await req.json());
    const attribution = correctAttribution({
      attributionId,
      conceptId: body.conceptId,
      errorCode: body.errorCode,
      explanation: body.explanation,
      reviewer: reviewer.sub,
      expectedVersion: body.expectedVersion,
    });
    return apiSuccess({ attribution });
  } catch (error) {
    if (error instanceof z.ZodError)
      return apiError("INVALID_REQUEST", 400, "修正参数不合法", error.message);
    if (error instanceof AttributionValidationError) {
      const status = /版本已变化/.test(error.message) ? 409 : 400;
      return apiError("INVALID_REQUEST", status, error.message);
    }
    return apiError("INTERNAL_ERROR", 500, "归因修正暂时失败");
  }
}
