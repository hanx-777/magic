import type DatabaseType from "better-sqlite3";
import { getTTSProvider } from "./constants";
import type { TTSProviderId } from "./types";
import {
  getServerTTSProviders,
  isServerConfiguredProvider,
  resolveTTSModel,
} from "@/lib/server/provider-config";

export interface GlobalLectureTTSConfig {
  providerId: TTSProviderId;
  modelId: string;
  voice: string;
  speed: number;
  updatedBy: string | null;
  updatedAt: number;
  /** Optional transient overrides when a legacy server config is used. */
  apiKey?: string;
  baseUrl?: string;
}

export interface GlobalLectureTTSConfigInput {
  providerId: TTSProviderId;
  modelId: string;
  voice: string;
  speed: number;
}

export function getGlobalLectureTTSConfig(
  db: DatabaseType.Database,
): GlobalLectureTTSConfig | null {
  const row = db
    .prepare("SELECT * FROM app_tts_settings WHERE id = 1")
    .get() as
    | {
        provider_id: TTSProviderId;
        model_id: string;
        voice: string;
        speed: number;
        updated_by: string | null;
        updated_at: number;
      }
    | undefined;
  if (!row) return null;
  return {
    providerId: row.provider_id,
    modelId: row.model_id,
    voice: row.voice,
    speed: row.speed,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function setGlobalLectureTTSConfig(
  db: DatabaseType.Database,
  input: GlobalLectureTTSConfigInput,
  updatedBy: string | null = null,
): GlobalLectureTTSConfig {
  const provider = getTTSProvider(input.providerId);
  if (!provider || !isServerConfiguredProvider("tts", input.providerId)) {
    throw new Error("TTS provider is not configured by the server");
  }
  const configuredModels = getServerTTSProviders()[input.providerId]?.models;
  const isKnownModel = provider.models.some(
    (model) => model.id === input.modelId,
  );
  const isConfiguredModel = configuredModels?.includes(input.modelId) ?? false;
  if (!isKnownModel && !isConfiguredModel) {
    throw new Error("Unknown TTS model");
  }
  const resolvedModel =
    resolveTTSModel(input.providerId, input.modelId) || provider.defaultModelId;
  if (resolvedModel !== input.modelId)
    throw new Error("TTS model is not allowed by the server");
  if (!provider.voices.some((voice) => voice.id === input.voice))
    throw new Error("Unknown TTS voice");
  if (
    !Number.isFinite(input.speed) ||
    input.speed < provider.speedRange.min ||
    input.speed > provider.speedRange.max
  ) {
    throw new Error("TTS speed is outside the provider range");
  }

  const updatedAt = Date.now();
  db.prepare(
    `INSERT INTO app_tts_settings (id, provider_id, model_id, voice, speed, updated_by, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       provider_id = excluded.provider_id,
       model_id = excluded.model_id,
       voice = excluded.voice,
       speed = excluded.speed,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
  ).run(
    input.providerId,
    input.modelId,
    input.voice,
    input.speed,
    updatedBy,
    updatedAt,
  );

  return {
    providerId: input.providerId,
    modelId: input.modelId,
    voice: input.voice,
    speed: input.speed,
    updatedBy,
    updatedAt,
  };
}
