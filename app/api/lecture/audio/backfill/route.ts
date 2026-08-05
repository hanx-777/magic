import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/server";
import { isSameOriginRequest } from "@/lib/auth/request";
import { getDb } from "@/lib/db";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { listKnowledgePointRecords } from "@/lib/kp/store";
import {
  generateLectureAudioAssets,
  stampLectureAudioIds,
} from "@/lib/audio/lecture";
import {
  parseLectureTTSRuntimeConfig,
  resolveLectureTTSBaseUrl,
  type LectureTTSRuntimeConfig,
} from "@/lib/audio/runtime-config";
import { getGlobalLectureTTSConfig } from "@/lib/audio/settings-store";
import { validateUrlForSSRF } from "@/lib/server/ssrf-guard";

const requestSchema = z.object({
  kpIds: z.array(z.string().min(1).max(120)).max(20).optional(),
  config: z.unknown().optional(),
});

type BackfillResult = {
  id: string;
  title: string;
  version: number;
  total: number;
  ready: number;
  failed: number;
  pending: number;
  error?: string;
};

/**
 * Generate audio for published points that predate TTS configuration.
 * Browser credentials are accepted only for this request and never written to
 * SQLite. The document update only adds deterministic audioId metadata and
 * keeps the published version stable, so this operation is not a content edit.
 */
export async function POST(req: NextRequest) {
  const teacher = await requireRole(req, "teacher");
  if (!teacher) return apiError("INVALID_REQUEST", 403, "需要教师权限");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");

  try {
    const body = requestSchema.parse(await req.json().catch(() => ({})));
    const config = resolveConfig(body.config);
    if (!config) return apiError("INVALID_REQUEST", 400, "请先配置 TTS");

    const baseUrl = resolveLectureTTSBaseUrl(config);
    if (baseUrl) {
      const ssrfError = await validateUrlForSSRF(baseUrl);
      if (ssrfError) return apiError("INVALID_REQUEST", 403, ssrfError);
    }

    const wanted = body.kpIds ? new Set(body.kpIds) : null;
    const records = (await listKnowledgePointRecords()).filter(
      (record) =>
        record.status === "published" && (!wanted || wanted.has(record.id)),
    );
    if (wanted) {
      const missing = [...wanted].filter(
        (id) => !records.some((record) => record.id === id),
      );
      if (missing.length > 0)
        return apiError(
          "INVALID_REQUEST",
          404,
          `知识点不存在或未发布: ${missing.join(", ")}`,
        );
    }

    const results = await Promise.all(
      records.map((record) => backfillRecord(record, config)),
    );
    return apiSuccess({
      total: results.reduce((sum, item) => sum + item.total, 0),
      ready: results.reduce((sum, item) => sum + item.ready, 0),
      failed: results.reduce((sum, item) => sum + item.failed, 0),
      pending: results.reduce((sum, item) => sum + item.pending, 0),
      knowledgePoints: results,
    });
  } catch (error) {
    if (error instanceof z.ZodError)
      return apiError(
        "INVALID_REQUEST",
        400,
        "补生成参数不合法",
        error.message,
      );
    if (error instanceof Error && error.message.includes("TTS"))
      return apiError("INVALID_REQUEST", 400, error.message);
    return apiError(
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : "语音补生成失败",
    );
  }
}

function resolveConfig(raw: unknown): LectureTTSRuntimeConfig | null {
  if (raw === undefined) return getGlobalLectureTTSConfig(getDb());
  if (raw === null) return null;
  return parseLectureTTSRuntimeConfig(raw);
}

async function backfillRecord(
  record: Awaited<ReturnType<typeof listKnowledgePointRecords>>[number],
  config: LectureTTSRuntimeConfig,
): Promise<BackfillResult> {
  const studentLecture = stampLectureAudioIds(
    record.kp.studentLecture,
    "student",
    record.id,
    record.version,
    config,
  );
  const teacherLecture = stampLectureAudioIds(
    record.kp.teacherLecture,
    "teacher",
    record.id,
    record.version,
    config,
  );
  const nextDoc = {
    ...record.kp,
    studentLecture,
    teacherLecture,
    status: "published" as const,
  };

  const db = getDb();
  const changed = db.transaction(
    () =>
      db
        .prepare(
          `UPDATE knowledge_points
            SET doc = ?, updated_at = ?
          WHERE id = ? AND version = ? AND status = 'published'`,
        )
        .run(JSON.stringify(nextDoc), Date.now(), record.id, record.version)
        .changes === 1,
  )();
  if (!changed) {
    return {
      id: record.id,
      title: record.title,
      version: record.version,
      total: 0,
      ready: 0,
      failed: 0,
      pending: 0,
      error: "知识点在补生成期间发生变化，请重新加载后重试",
    };
  }

  try {
    const summary = await generateLectureAudioAssets(
      db,
      [
        { deck: studentLecture, deckType: "student" },
        { deck: teacherLecture, deckType: "teacher" },
      ],
      record.id,
      record.version,
      config,
    );
    return {
      id: record.id,
      title: record.title,
      version: record.version,
      ...summary,
    };
  } catch (error) {
    return {
      id: record.id,
      title: record.title,
      version: record.version,
      total: 0,
      ready: 0,
      failed: 0,
      pending: 0,
      error: error instanceof Error ? error.message : "语音生成失败",
    };
  }
}
