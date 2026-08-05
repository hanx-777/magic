import { TTS_PROVIDERS } from "./constants";
import {
  isCustomTTSProvider,
  type TTSModelConfig,
  type TTSGenerationResult,
} from "./types";

export class TTSRateLimitError extends Error {
  constructor(
    public readonly provider: string,
    message: string,
  ) {
    super(message);
    this.name = "TTSRateLimitError";
  }
}

export async function generateTTS(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const provider =
    TTS_PROVIDERS[config.providerId as keyof typeof TTS_PROVIDERS];
  if (provider?.requiresApiKey && !config.apiKey) {
    throw new Error(`API key required for TTS provider: ${config.providerId}`);
  }
  if (!text.trim()) throw new Error("TTS text must not be empty");

  switch (config.providerId) {
    case "openai-tts":
      return generateOpenAICompatible(config, text, "mp3");
    case "lemonade-tts":
      return generateOpenAICompatible(config, text, "wav");
    case "glm-tts":
      return generateGLM(config, text);
    case "qwen-tts":
      return generateQwen(config, text);
    case "minimax-tts":
      return generateMiniMax(config, text);
    case "doubao-tts":
      return generateDoubao(config, text);
    case "voxcpm-tts":
      return generateOpenAICompatible(config, text, "wav");
    case "xiaomi-tts":
      return generateXiaomi(config, text);
    default:
      if (isCustomTTSProvider(config.providerId))
        return generateOpenAICompatible(config, text, "mp3");
      throw new Error(`Unsupported TTS provider: ${config.providerId}`);
  }
}

async function generateOpenAICompatible(
  config: TTSModelConfig,
  text: string,
  fallbackFormat: string,
): Promise<TTSGenerationResult> {
  const provider =
    TTS_PROVIDERS[config.providerId as keyof typeof TTS_PROVIDERS];
  const baseUrl = (config.baseUrl || provider?.defaultBaseUrl || "").replace(
    /\/$/,
    "",
  );
  const response = await fetch(`${baseUrl}/audio/speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey || ""}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      model: config.modelId || provider?.defaultModelId || "tts-1",
      input: text,
      voice: config.voice,
      speed: config.speed ?? 1,
      response_format: config.format || fallbackFormat,
    }),
  });
  await assertResponse(response, config.providerId);
  return {
    audio: new Uint8Array(await response.arrayBuffer()),
    format: audioFormat(response, fallbackFormat),
  };
}

async function generateGLM(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const baseUrl = (
    config.baseUrl ||
    TTS_PROVIDERS["glm-tts"].defaultBaseUrl ||
    ""
  ).replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/audio/speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey || ""}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      model: config.modelId || "glm-tts",
      input: text,
      voice: config.voice,
      speed: config.speed ?? 1,
      response_format: "wav",
    }),
  });
  await assertResponse(response, "glm-tts");
  return { audio: new Uint8Array(await response.arrayBuffer()), format: "wav" };
}

async function generateQwen(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const baseUrl = (
    config.baseUrl ||
    TTS_PROVIDERS["qwen-tts"].defaultBaseUrl ||
    ""
  ).replace(/\/$/, "");
  const response = await fetch(
    `${baseUrl}/services/aigc/multimodal-generation/generation`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey || ""}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        model: config.modelId || "qwen3-tts-flash",
        input: { text, voice: config.voice, language_type: "Chinese" },
        parameters: { rate: Math.round(((config.speed ?? 1) - 1) * 500) },
      }),
    },
  );
  await assertResponse(response, "qwen-tts");
  const data = (await response.json()) as {
    output?: { audio?: { url?: string } };
  };
  const audioUrl = data.output?.audio?.url;
  if (!audioUrl)
    throw new Error("Qwen TTS response did not contain an audio URL");
  const audioResponse = await fetch(audioUrl);
  await assertResponse(audioResponse, "qwen-tts audio download");
  return {
    audio: new Uint8Array(await audioResponse.arrayBuffer()),
    format: "wav",
  };
}

async function generateMiniMax(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const baseUrl = (
    config.baseUrl ||
    TTS_PROVIDERS["minimax-tts"].defaultBaseUrl ||
    ""
  ).replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/v1/t2a_v2`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey || ""}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      model: config.modelId || "speech-2.8-hd",
      text,
      stream: false,
      output_format: "hex",
      voice_setting: {
        voice_id: config.voice,
        speed: config.speed ?? 1,
        vol: 1,
        pitch: 0,
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: config.format || "mp3",
        channel: 1,
      },
      language_boost: "auto",
    }),
  });
  await assertResponse(response, "minimax-tts");
  const data = (await response.json()) as {
    data?: { audio?: string };
    extra_info?: { audio_format?: string };
  };
  const hex = data.data?.audio;
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex))
    throw new Error("MiniMax TTS response did not contain valid audio");
  const audio = new Uint8Array(
    hex.match(/.{1,2}/g)?.map((value) => parseInt(value, 16)) ?? [],
  );
  return {
    audio,
    format: data.extra_info?.audio_format || config.format || "mp3",
  };
}

async function generateDoubao(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const rawKey = config.apiKey || "";
  const colon = rawKey.indexOf(":");
  const headers: Record<string, string> =
    colon >= 0
      ? {
          "X-Api-App-Id": rawKey.slice(0, colon),
          "X-Api-Access-Key": rawKey.slice(colon + 1),
        }
      : { "X-Api-Key": rawKey };
  const baseUrl = (
    config.baseUrl ||
    TTS_PROVIDERS["doubao-tts"].defaultBaseUrl ||
    ""
  ).replace(/\/$/, "");
  const response = await fetch(
    baseUrl.endsWith("/unidirectional") ? baseUrl : `${baseUrl}/unidirectional`,
    {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "X-Api-Resource-Id": "seed-tts-2.0",
      },
      body: JSON.stringify({
        user: { uid: "magic-lecture" },
        req_params: {
          text,
          speaker: config.voice,
          audio_params: {
            format: "mp3",
            sample_rate: 24000,
            speech_rate: Math.round(((config.speed ?? 1) - 1) * 100),
          },
        },
      }),
    },
  );
  await assertResponse(response, "doubao-tts");
  const textResponse = await response.text();
  const chunks = textResponse.match(/\{[^{}]*\}/g) ?? [];
  const buffers = chunks.flatMap((chunk) => {
    try {
      const item = JSON.parse(chunk) as {
        code?: number;
        data?: string;
        message?: string;
      };
      if (item.code && item.code !== 0 && item.code !== 20000000)
        throw new Error(item.message || `Doubao error ${item.code}`);
      return item.data
        ? [new Uint8Array(Buffer.from(item.data, "base64"))]
        : [];
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Doubao error"))
        throw error;
      return [];
    }
  });
  const length = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
  if (!length) throw new Error("Doubao TTS response did not contain audio");
  const audio = new Uint8Array(length);
  let offset = 0;
  for (const buffer of buffers) {
    audio.set(buffer, offset);
    offset += buffer.length;
  }
  return { audio, format: "mp3" };
}

async function generateXiaomi(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const baseUrl = (
    config.baseUrl ||
    TTS_PROVIDERS["xiaomi-tts"].defaultBaseUrl ||
    ""
  ).replace(/\/$/, "");
  const speed = config.speed ?? 1;
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  if (speed !== 1) {
    messages.push({
      role: "user",
      content: `请以 ${speed.toFixed(2)} 倍语速进行讲解，保持吐字清晰。`,
    });
  }
  messages.push({ role: "assistant", content: text });
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "api-key": config.apiKey || "",
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      model: config.modelId || "mimo-v2.5-tts",
      messages,
      audio: {
        format: "wav",
        voice: config.voice || "mimo_default",
      },
    }),
  });
  await assertResponse(response, "xiaomi-tts");
  const data = (await response.json()) as {
    choices?: Array<{ message?: { audio?: { data?: string } } }>;
  };
  const encodedAudio = data.choices?.[0]?.message?.audio?.data;
  if (
    !encodedAudio ||
    encodedAudio.length % 4 === 1 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(encodedAudio)
  ) {
    throw new Error("Xiaomi TTS response did not contain valid audio");
  }
  const audio = new Uint8Array(Buffer.from(encodedAudio, "base64"));
  if (!audio.length)
    throw new Error("Xiaomi TTS response contained empty audio");
  return { audio, format: "wav" };
}

async function assertResponse(
  response: Response,
  provider: string,
): Promise<void> {
  if (response.ok) return;
  if (response.status === 429)
    throw new TTSRateLimitError(
      provider,
      `${provider} TTS rate limit exceeded`,
    );
  const message = await response.text().catch(() => response.statusText);
  throw new Error(
    `${provider} TTS API error (${response.status}): ${message || response.statusText}`,
  );
}

function audioFormat(response: Response, fallback: string): string {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("wav")) return "wav";
  if (contentType.includes("ogg")) return "ogg";
  if (contentType.includes("webm")) return "webm";
  if (contentType.includes("flac")) return "flac";
  if (contentType.includes("mpeg") || contentType.includes("mp3")) return "mp3";
  return fallback;
}
