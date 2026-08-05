export type BuiltInTTSProviderId =
  | "openai-tts"
  | "qwen-tts"
  | "glm-tts"
  | "minimax-tts"
  | "doubao-tts"
  | "voxcpm-tts"
  | "lemonade-tts"
  | "xiaomi-tts";

export type TTSProviderId = BuiltInTTSProviderId | `custom-tts-${string}`;

export interface TTSVoiceInfo {
  id: string;
  name: string;
  language: string;
  gender?: "male" | "female" | "neutral";
}

export interface TTSProviderConfig {
  id: BuiltInTTSProviderId;
  name: string;
  requiresApiKey: boolean;
  defaultBaseUrl?: string;
  models: Array<{ id: string; name: string }>;
  defaultModelId: string;
  voices: TTSVoiceInfo[];
  supportedFormats: string[];
  speedRange: { min: number; max: number; default: number };
}

export interface TTSModelConfig {
  providerId: TTSProviderId;
  modelId?: string;
  apiKey?: string;
  baseUrl?: string;
  voice: string;
  speed?: number;
  format?: string;
  providerOptions?: Record<string, unknown>;
}

export interface TTSGenerationResult {
  audio: Uint8Array;
  format: string;
}

export function isCustomTTSProvider(id: string): id is `custom-tts-${string}` {
  return id.startsWith("custom-tts-");
}
