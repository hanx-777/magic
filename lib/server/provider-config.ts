/**
 * Server-side LLM Provider Configuration
 *
 * Loads provider configs from YAML (primary) + environment variables (fallback).
 * Keys never leave the server — only provider IDs and metadata are exposed via API.
 *
 * The LLM and TTS sections intentionally share one server-side configuration
 * boundary. API keys and private base URLs never enter the browser bundle;
 * the client receives only provider IDs and operator-approved model lists.
 */

import fs from "fs";
import path from "path";
import yaml from "js-yaml";
import { createLogger } from "@/lib/logger";

const log = createLogger("ServerProviderConfig");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ServerProviderEntry {
  apiKey: string;
  baseUrl?: string;
  models?: string[];
  proxy?: string;
}

interface ServerConfig {
  providers: Record<string, ServerProviderEntry>;
  tts: Record<string, ServerProviderEntry>;
}

// ---------------------------------------------------------------------------
// Env-var prefix mapping
// ---------------------------------------------------------------------------

const LLM_ENV_MAP: Record<string, string> = {
  OPENAI: "openai",
  AZURE_OPENAI: "azure",
  ANTHROPIC: "anthropic",
  GOOGLE: "google",
  DEEPSEEK: "deepseek",
  QWEN: "qwen",
  KIMI: "kimi",
  MINIMAX: "minimax",
  GLM: "glm",
  SILICONFLOW: "siliconflow",
  DOUBAO: "doubao",
  OPENROUTER: "openrouter",
  GROK: "grok",
  TENCENT: "tencent-hunyuan",
  TENCENT_HUNYUAN: "tencent-hunyuan",
  XIAOMI: "xiaomi",
  MIMO: "xiaomi",
  OLLAMA: "ollama",
  LEMONADE: "lemonade",
};

const TTS_ENV_MAP: Record<string, string> = {
  TTS_OPENAI: "openai-tts",
  TTS_QWEN: "qwen-tts",
  TTS_GLM: "glm-tts",
  TTS_MINIMAX: "minimax-tts",
  TTS_DOUBAO: "doubao-tts",
  TTS_VOXCPM: "voxcpm-tts",
  TTS_LEMONADE: "lemonade-tts",
  TTS_XIAOMI: "xiaomi-tts",
};

// ---------------------------------------------------------------------------
// YAML loading
// ---------------------------------------------------------------------------

type YamlData = Partial<{
  providers: Record<string, Partial<ServerProviderEntry>>;
  tts: Record<string, Partial<ServerProviderEntry>>;
}>;

function loadYamlFile(filename: string): YamlData {
  try {
    const filePath = path.join(process.cwd(), filename);
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = yaml.load(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as YamlData;
  } catch (e) {
    log.warn(`[ServerProviderConfig] Failed to load ${filename}:`, e);
    return {};
  }
}

// ---------------------------------------------------------------------------
// Env-var helpers
// ---------------------------------------------------------------------------

function loadEnvSection(
  envMap: Record<string, string>,
  yamlSection: Record<string, Partial<ServerProviderEntry>> | undefined,
  {
    keylessProviders = new Set<string>(),
  }: {
    keylessProviders?: Set<string>;
  } = {},
): Record<string, ServerProviderEntry> {
  const result: Record<string, ServerProviderEntry> = {};

  // First, add everything from YAML as defaults
  if (yamlSection) {
    for (const [id, entry] of Object.entries(yamlSection)) {
      if (entry?.apiKey || (entry?.baseUrl && keylessProviders.has(id))) {
        result[id] = {
          apiKey: entry.apiKey || "",
          baseUrl: entry.baseUrl,
          models: entry.models,
          proxy: entry.proxy,
        };
      }
    }
  }

  // Then, apply env vars (env takes priority over YAML)
  for (const [prefix, providerId] of Object.entries(envMap)) {
    const envApiKey = process.env[`${prefix}_API_KEY`] || undefined;
    const envBaseUrl = process.env[`${prefix}_BASE_URL`] || undefined;
    const envModelsStr = process.env[`${prefix}_MODELS`];
    const envModels = envModelsStr
      ? envModelsStr
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean)
      : undefined;

    if (result[providerId]) {
      // YAML entry exists — env vars override individual fields
      if (envApiKey) result[providerId].apiKey = envApiKey;
      if (envBaseUrl) result[providerId].baseUrl = envBaseUrl;
      if (envModels) result[providerId].models = envModels;
      continue;
    }

    // Activate on API key, or base URL alone for keyless providers (e.g. Ollama)
    if (!(envApiKey || (envBaseUrl && keylessProviders.has(providerId))))
      continue;
    result[providerId] = {
      apiKey: envApiKey || "",
      baseUrl: envBaseUrl,
      models: envModels,
    };
  }

  return result;
}

// ---------------------------------------------------------------------------
// Module-level cache (process singleton)
// ---------------------------------------------------------------------------

const DEFAULT_FILENAME = "server-providers.yml";

/** Cache keyed by YAML filename (empty string = default file). */
const _configs: Map<string, ServerConfig> = new Map();

function buildConfig(yamlData: YamlData): ServerConfig {
  return {
    providers: loadEnvSection(LLM_ENV_MAP, yamlData.providers, {
      keylessProviders: new Set(["ollama", "lemonade"]),
    }),
    tts: loadEnvSection(TTS_ENV_MAP, yamlData.tts, {
      keylessProviders: new Set(["voxcpm-tts", "lemonade-tts"]),
    }),
  };
}

function logConfig(config: ServerConfig, label: string): void {
  const count = Object.keys(config.providers).length;
  if (count > 0) {
    log.info(
      `[ServerProviderConfig] Loaded (${label}): ${count} LLM providers`,
    );
  }
  const ttsCount = Object.keys(config.tts).length;
  if (ttsCount > 0) {
    log.info(
      `[ServerProviderConfig] Loaded (${label}): ${ttsCount} TTS providers`,
    );
  }
}

function getConfig(): ServerConfig {
  const cached = _configs.get("");
  if (cached) return cached;

  const yamlData = loadYamlFile(DEFAULT_FILENAME);
  const config = buildConfig(yamlData);
  logConfig(config, DEFAULT_FILENAME);
  _configs.set("", config);
  return config;
}

// ---------------------------------------------------------------------------
// Managed-provider resolution
//
// A provider is "server-managed" iff the operator configured it (an entry is
// present in the server config). Managed providers are admin-owned and NOT
// overridable from the client: the server key and base URL are authoritative
// and any client-sent key/baseUrl is ignored. Unmanaged providers (the user's
// own custom credentials) resolve purely from the client value.
// ---------------------------------------------------------------------------

/** Whether the operator configured this LLM provider. */
export function isServerConfiguredProvider(
  section: "providers" | "tts",
  providerId: string,
): boolean {
  return !!getConfig()[section][providerId];
}

/**
 * Returns server-configured LLM providers. Exposes only the allowed model list
 * and the "managed" flag (presence in this map) — never the API key or the
 * base URL, which can reveal internal gateway/proxy infrastructure.
 */
export function getServerProviders(): Record<string, { models?: string[] }> {
  const cfg = getConfig();
  const result: Record<string, { models?: string[] }> = {};
  for (const [id, entry] of Object.entries(cfg.providers)) {
    result[id] = {};
    if (entry.models && entry.models.length > 0)
      result[id].models = entry.models;
  }
  return result;
}

/** Resolve API key. Managed provider ⇒ server key; otherwise client key. */
export function resolveApiKey(providerId: string, clientKey?: string): string {
  const entry = getConfig().providers[providerId];
  if (entry) return entry.apiKey || ""; // managed: server key is authoritative
  return clientKey || ""; // unmanaged: client-supplied key only
}

/** Resolve base URL. Managed provider ⇒ server URL; otherwise client URL. */
export function resolveBaseUrl(
  providerId: string,
  clientBaseUrl?: string,
): string | undefined {
  const entry = getConfig().providers[providerId];
  if (entry) return entry.baseUrl; // managed: server base URL is authoritative
  return clientBaseUrl; // unmanaged: client-supplied base URL only
}

/** Resolve proxy URL for a provider (server config only) */
export function resolveProxy(providerId: string): string | undefined {
  return getConfig().providers[providerId]?.proxy;
}

/** Public metadata for configured TTS providers. Credentials and URLs stay server-side. */
export function getServerTTSProviders(): Record<
  string,
  { models?: string[]; managed: true }
> {
  const result: Record<string, { models?: string[]; managed: true }> = {};
  for (const [id, entry] of Object.entries(getConfig().tts)) {
    result[id] = { managed: true };
    if (entry.models && entry.models.length > 0)
      result[id].models = entry.models;
  }
  return result;
}

export function resolveTTSApiKey(providerId: string): string {
  return getConfig().tts[providerId]?.apiKey || "";
}

export function resolveTTSBaseUrl(providerId: string): string | undefined {
  return getConfig().tts[providerId]?.baseUrl;
}

export function resolveTTSModel(
  providerId: string,
  requestedModel?: string,
): string | undefined {
  const configured = getConfig().tts[providerId]?.models;
  if (configured && configured.length > 0) {
    return configured.includes(requestedModel || "")
      ? requestedModel
      : configured[0];
  }
  return requestedModel;
}
