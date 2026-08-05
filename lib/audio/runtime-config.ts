import { getTTSProvider } from "./constants";
import type { TTSProviderId } from "./types";
import {
  getServerTTSProviders,
  resolveTTSBaseUrl,
} from "@/lib/server/provider-config";

export interface LectureTTSRuntimeConfig {
  providerId: TTSProviderId;
  modelId: string;
  voice: string;
  speed: number;
  apiKey?: string;
  baseUrl?: string;
}

export function resolveLectureTTSBaseUrl(
  config: Pick<LectureTTSRuntimeConfig, "providerId" | "baseUrl">,
): string | undefined {
  return (
    config.baseUrl ||
    resolveTTSBaseUrl(config.providerId) ||
    getTTSProvider(config.providerId)?.defaultBaseUrl
  );
}

/**
 * Validate a browser-supplied TTS selection at the server boundary. The key
 * is deliberately returned only as transient request data; callers must not
 * persist this object in SQLite or include it in logs.
 */
export function parseLectureTTSRuntimeConfig(
  value: unknown,
): LectureTTSRuntimeConfig {
  if (!value || typeof value !== "object") {
    throw new Error("TTS 配置不能为空");
  }
  const input = value as Record<string, unknown>;
  const providerId = input.providerId;
  const modelId = input.modelId;
  const voice = input.voice;
  const speed = input.speed;
  if (
    typeof providerId !== "string" ||
    typeof modelId !== "string" ||
    typeof voice !== "string" ||
    typeof speed !== "number" ||
    !Number.isFinite(speed)
  ) {
    throw new Error("TTS 配置参数不完整");
  }

  const provider = getTTSProvider(providerId);
  if (!provider) throw new Error("未知的 TTS 厂商");
  const serverModels = getServerTTSProviders()[providerId]?.models;
  const knownModel = provider.models.some((model) => model.id === modelId);
  const serverAllowedModel = serverModels?.includes(modelId) ?? false;
  if (!knownModel && !serverAllowedModel) throw new Error("未知的 TTS 模型");
  if (!provider.voices.some((item) => item.id === voice)) {
    throw new Error("未知的 TTS 音色");
  }
  if (speed < provider.speedRange.min || speed > provider.speedRange.max) {
    throw new Error("TTS 语速超出范围");
  }

  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";
  if (provider.requiresApiKey && !apiKey) {
    throw new Error("当前 TTS 厂商需要 API Key");
  }

  return {
    providerId: providerId as TTSProviderId,
    modelId,
    voice,
    speed,
    ...(apiKey ? { apiKey } : {}),
    ...(baseUrl ? { baseUrl } : {}),
  };
}
