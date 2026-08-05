import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/server";
import { isSameOriginRequest } from "@/lib/auth/request";
import { getDb } from "@/lib/db";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import {
  getServerTTSProviders,
  resolveTTSApiKey,
} from "@/lib/server/provider-config";
import { getTTSProvider } from "@/lib/audio/constants";
import { generateTTS } from "@/lib/audio/tts-providers";
import {
  parseLectureTTSRuntimeConfig,
  resolveLectureTTSBaseUrl,
} from "@/lib/audio/runtime-config";
import {
  getGlobalLectureTTSConfig,
  setGlobalLectureTTSConfig,
} from "@/lib/audio/settings-store";
import type { TTSProviderId } from "@/lib/audio/types";
import { validateUrlForSSRF } from "@/lib/server/ssrf-guard";

const configSchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  voice: z.string().min(1),
  speed: z.number().finite(),
});

export async function GET(req: NextRequest) {
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");
  const configured = getServerTTSProviders();
  const providers = Object.entries(configured).flatMap(([id, server]) => {
    const catalog = getTTSProvider(id);
    if (!catalog) return [];
    const allowedModels = server.models?.length
      ? server.models.map((modelId) => ({ id: modelId, name: modelId }))
      : catalog.models;
    return [
      {
        id,
        name: catalog.name,
        models: allowedModels,
        voices: catalog.voices,
        speedRange: catalog.speedRange,
      },
    ];
  });
  return apiSuccess({ current: getGlobalLectureTTSConfig(getDb()), providers });
}

export async function PATCH(req: NextRequest) {
  const teacher = await requireRole(req, "teacher");
  if (!teacher) return apiError("INVALID_REQUEST", 403, "需要教师权限");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");
  try {
    const input = configSchema.parse(await req.json());
    const current = setGlobalLectureTTSConfig(
      getDb(),
      { ...input, providerId: input.providerId as TTSProviderId },
      teacher.sub,
    );
    return apiSuccess({ current });
  } catch (error) {
    if (error instanceof z.ZodError)
      return apiError(
        "INVALID_REQUEST",
        400,
        "TTS 配置参数不合法",
        error.message,
      );
    return apiError(
      "INVALID_REQUEST",
      400,
      error instanceof Error ? error.message : "TTS 配置保存失败",
    );
  }
}

export async function POST(req: NextRequest) {
  const teacher = await requireRole(req, "teacher");
  if (!teacher) return apiError("INVALID_REQUEST", 403, "需要教师权限");
  if (!isSameOriginRequest(req))
    return apiError("INVALID_REQUEST", 403, "请求来源不合法");
  try {
    const body = z
      .object({
        text: z.string().trim().min(1).max(500).optional(),
        config: z.unknown().optional(),
      })
      .parse(await req.json().catch(() => ({})));
    const runtimeConfig =
      body.config === undefined
        ? getGlobalLectureTTSConfig(getDb())
        : body.config === null
          ? null
          : parseLectureTTSRuntimeConfig(body.config);
    if (!runtimeConfig) return apiError("INVALID_REQUEST", 400, "请先配置 TTS");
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
        format: "mp3",
      },
      body.text || "这是一段 MAGIC 讲解语音测试。",
    );
    return apiSuccess({
      format: result.format,
      base64: Buffer.from(result.audio).toString("base64"),
    });
  } catch (error) {
    if (error instanceof z.ZodError)
      return apiError("INVALID_REQUEST", 400, "测试文本不合法", error.message);
    if (error instanceof Error && error.message.includes("TTS"))
      return apiError("INVALID_REQUEST", 400, error.message);
    return apiError(
      "UPSTREAM_ERROR",
      502,
      error instanceof Error ? error.message : "TTS 测试失败",
    );
  }
}
