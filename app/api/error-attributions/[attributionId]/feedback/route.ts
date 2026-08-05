import { NextRequest } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/auth/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import {
  AttributionValidationError,
  recordAttributionFeedback,
} from "@/lib/personalization/store";

const bodySchema = z.object({ note: z.string().max(500).optional() });

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ attributionId: string }> },
) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "student")
    return apiError("INVALID_REQUEST", 403, "需要学生权限");
  try {
    const { attributionId } = await params;
    const body = bodySchema.parse(await req.json().catch(() => ({})));
    recordAttributionFeedback({
      attributionId,
      studentId: session.sub,
      note: body.note,
    });
    return apiSuccess({ recorded: true });
  } catch (error) {
    if (
      error instanceof z.ZodError ||
      error instanceof AttributionValidationError
    )
      return apiError("INVALID_REQUEST", 400, "反馈内容不合法");
    return apiError("INTERNAL_ERROR", 500, "反馈暂时无法保存");
  }
}
