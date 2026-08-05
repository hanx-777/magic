import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import {
  KnowledgeBaseError,
  importSourceDocument,
} from "@/lib/knowledge-base/store";
import { apiError, apiSuccess } from "@/lib/server/api-response";

const metadataSchema = z.object({
  title: z.string().min(1).max(200),
  authorOrOrganization: z.string().max(120).optional(),
  edition: z.string().max(80).optional(),
  publisher: z.string().max(120).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  chapter: z.string().max(120).optional(),
  section: z.string().max(120).optional(),
  pageStart: z.number().int().positive().nullable().optional(),
  pageEnd: z.number().int().positive().nullable().optional(),
  sourceType: z.enum([
    "textbook_excerpt",
    "teacher_material",
    "course_standard",
    "organization_material",
    "open_education_resource",
    "demo",
  ]),
  copyrightStatus: z.enum([
    "unknown",
    "team_owned",
    "licensed",
    "open",
    "public_domain",
    "permission_granted",
  ]),
});

const bodySchema = z.object({
  format: z.enum(["markdown", "txt", "json"]),
  content: z.string(),
  metadata: metadataSchema,
  conceptIds: z.array(z.string()).min(1),
});

export async function POST(req: NextRequest) {
  if (!(await requireRole(req, "teacher"))) {
    return apiError("INVALID_REQUEST", 403, "需要教师权限");
  }

  try {
    const body = bodySchema.parse(await req.json());
    const result = importSourceDocument(getDb(), body);
    return apiSuccess({
      source: result.source,
      revision: result.revision,
      chunkCount: result.chunkCount,
      duplicate: result.duplicate,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return apiError(
        "INVALID_REQUEST",
        400,
        "来源导入参数不合法",
        error.message,
      );
    }
    if (error instanceof KnowledgeBaseError) {
      return apiError("INVALID_REQUEST", 400, error.message);
    }
    return apiError(
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : String(error),
    );
  }
}
