import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import {
  KnowledgeBaseError,
  archiveSource,
  publishSourceRevision,
  restoreSource,
  reviewSourceRevision,
} from "@/lib/knowledge-base/store";
import { apiError, apiSuccess } from "@/lib/server/api-response";

const bodySchema = z.object({
  expectedVersion: z.number().int().positive(),
  action: z.enum(["submit_review", "approve", "publish", "archive", "restore"]),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ sourceId: string }> },
) {
  if (!(await requireRole(req, "teacher"))) {
    return apiError("INVALID_REQUEST", 403, "需要教师权限");
  }

  try {
    const { sourceId } = await params;
    const body = bodySchema.parse(await req.json());
    const db = getDb();
    if (body.action === "publish") {
      return apiSuccess({
        source: publishSourceRevision(db, {
          sourceId,
          expectedVersion: body.expectedVersion,
        }),
      });
    }
    if (body.action === "archive") {
      return apiSuccess({
        source: archiveSource(db, {
          sourceId,
          expectedVersion: body.expectedVersion,
        }),
      });
    }
    if (body.action === "restore") {
      return apiSuccess({
        source: restoreSource(db, {
          sourceId,
          expectedVersion: body.expectedVersion,
        }),
      });
    }
    return apiSuccess({
      source: reviewSourceRevision(db, {
        sourceId,
        reviewer: "teacher",
        action: body.action,
        expectedVersion: body.expectedVersion,
      }),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return apiError(
        "INVALID_REQUEST",
        400,
        "来源操作参数不合法",
        error.message,
      );
    }
    if (error instanceof KnowledgeBaseError) {
      const status = /conflict/i.test(error.message) ? 409 : 400;
      return apiError("INVALID_REQUEST", status, error.message);
    }
    return apiError(
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : String(error),
    );
  }
}
