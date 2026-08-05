import { NextRequest } from "next/server";
import { requireRole, getSessionFromRequest } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import {
  getLectureAudioAsset,
  markLectureAudioAssetFailed,
  saveLectureAudioAsset,
} from "@/lib/audio/store";
import { generateTTS } from "@/lib/audio/tts-providers";
import {
  parseLectureTTSRuntimeConfig,
  resolveLectureTTSBaseUrl,
} from "@/lib/audio/runtime-config";
import { resolveTTSApiKey } from "@/lib/server/provider-config";
import { isSameOriginRequest } from "@/lib/auth/request";
import type { TTSProviderId } from "@/lib/audio/types";
import { validateUrlForSSRF } from "@/lib/server/ssrf-guard";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ audioId: string }> },
) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");
  const { audioId } = await params;
  const db = getDb();
  const asset = getLectureAudioAsset(db, audioId);
  if (!asset || asset.status !== "ready" || !asset.audio || !asset.format) {
    return apiError("INVALID_REQUEST", 404, "语音尚未生成");
  }
  const row = db
    .prepare("SELECT status FROM knowledge_points WHERE id = ?")
    .get(asset.kpId) as { status: string } | undefined;
  if (!row || (session.role === "student" && row.status !== "published")) {
    return apiError("INVALID_REQUEST", 404, "语音不存在");
  }
  const contentType =
    asset.format === "wav"
      ? "audio/wav"
      : asset.format === "ogg"
        ? "audio/ogg"
        : "audio/mpeg";
  return new Response(Buffer.from(asset.audio), {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(asset.audio.byteLength),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Lecture-Audio-Id": asset.id,
    },
  });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ audioId: string }> },
) {
  const teacher = await requireRole(req, "teacher");
  if (!teacher) return apiError("INVALID_REQUEST", 403, "需要教师权限");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");
  const { audioId } = await params;
  const db = getDb();
  const asset = getLectureAudioAsset(db, audioId);
  if (!asset) return apiError("INVALID_REQUEST", 404, "语音资产不存在");
  try {
    const body = (await req.json().catch(() => ({}))) as { config?: unknown };
    const runtimeConfig =
      body.config === undefined
        ? {
            providerId: asset.providerId as TTSProviderId,
            modelId: asset.modelId,
            voice: asset.voice,
            speed: asset.speed,
          }
        : parseLectureTTSRuntimeConfig(body.config);
    const baseUrl = resolveLectureTTSBaseUrl(runtimeConfig);
    if (baseUrl) {
      const ssrfError = await validateUrlForSSRF(baseUrl);
      if (ssrfError) return apiError("INVALID_REQUEST", 403, ssrfError);
    }
    const result = await generateTTS(
      {
        providerId: runtimeConfig.providerId,
        modelId: runtimeConfig.modelId,
        voice: runtimeConfig.voice,
        speed: runtimeConfig.speed,
        apiKey:
          runtimeConfig.apiKey || resolveTTSApiKey(runtimeConfig.providerId),
        baseUrl,
        format: asset.format || "mp3",
      },
      getAudioText(db, asset),
    );
    saveLectureAudioAsset(db, asset.id, result);
    return apiSuccess({
      ready: true,
      audioId: asset.id,
      format: result.format,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("TTS")) {
      return apiError("INVALID_REQUEST", 400, error.message);
    }
    markLectureAudioAssetFailed(
      db,
      asset.id,
      error instanceof Error ? error.message : "TTS 重试失败",
    );
    return apiError("UPSTREAM_ERROR", 502, "语音生成失败");
  }
}

function getAudioText(
  db: ReturnType<typeof getDb>,
  asset: ReturnType<typeof getLectureAudioAsset>,
): string {
  if (!asset) throw new Error("语音资产不存在");
  const currentRow = db
    .prepare("SELECT doc FROM knowledge_points WHERE id = ? AND version = ?")
    .get(asset.kpId, asset.kpVersion) as { doc: string } | undefined;
  const historyRow = db
    .prepare(
      "SELECT doc FROM knowledge_point_versions WHERE kp_id = ? AND version = ?",
    )
    .get(asset.kpId, asset.kpVersion) as { doc: string } | undefined;
  const row = currentRow || historyRow;
  if (!row) throw new Error("知识点不存在");
  const doc = JSON.parse(row.doc) as {
    studentLecture?: {
      scenes?: Array<{
        id: string;
        actions?: Array<{ id: string; type: string; text?: string }>;
      }>;
    };
    teacherLecture?: {
      scenes?: Array<{
        id: string;
        actions?: Array<{ id: string; type: string; text?: string }>;
      }>;
    };
  };
  const deck =
    asset.deckType === "student" ? doc.studentLecture : doc.teacherLecture;
  const action = deck?.scenes
    ?.find((scene) => scene.id === asset.sceneId)
    ?.actions?.find((item) => item.id === asset.actionId);
  if (!action || action.type !== "speech" || !action.text)
    throw new Error("讲解语音文本不存在");
  return action.text;
}
