import { beforeEach, describe, expect, it, vi } from "vitest";

const TTS_PREFIXES = [
  "OPENAI",
  "QWEN",
  "GLM",
  "MINIMAX",
  "DOUBAO",
  "VOXCPM",
  "LEMONADE",
  "XIAOMI",
];

describe("server TTS provider configuration", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    for (const prefix of TTS_PREFIXES) {
      delete process.env[`TTS_${prefix}_API_KEY`];
      delete process.env[`TTS_${prefix}_BASE_URL`];
      delete process.env[`TTS_${prefix}_MODELS`];
    }
  });

  it("exposes configured models without exposing credentials or base URLs", async () => {
    vi.stubEnv("TTS_OPENAI_API_KEY", "tts-secret");
    vi.stubEnv("TTS_OPENAI_BASE_URL", "https://tts.internal/v1");
    vi.stubEnv("TTS_OPENAI_MODELS", "gpt-4o-mini-tts, tts-1");

    const { getServerTTSProviders } =
      await import("@/lib/server/provider-config");
    const providers = getServerTTSProviders();

    expect(providers["openai-tts"]).toMatchObject({
      models: ["gpt-4o-mini-tts", "tts-1"],
      managed: true,
    });
    expect(JSON.stringify(providers)).not.toContain("tts-secret");
    expect(JSON.stringify(providers)).not.toContain("tts.internal");
  });

  it("does not list a provider without a server credential", async () => {
    const { getServerTTSProviders } =
      await import("@/lib/server/provider-config");
    expect(getServerTTSProviders()).toEqual({});
  });

  it("allows a configured local provider to activate with only a base URL", async () => {
    vi.stubEnv("TTS_VOXCPM_BASE_URL", "http://localhost:8000/v1");

    const { getServerTTSProviders, resolveTTSApiKey } =
      await import("@/lib/server/provider-config");
    expect(getServerTTSProviders()["voxcpm-tts"]).toMatchObject({
      managed: true,
    });
    expect(resolveTTSApiKey("voxcpm-tts")).toBe("");
  });

  it("resolves the server key and model for a managed provider", async () => {
    vi.stubEnv("TTS_QWEN_API_KEY", "qwen-secret");
    vi.stubEnv("TTS_QWEN_MODELS", "qwen3-tts-flash");

    const { resolveTTSApiKey, resolveTTSModel } =
      await import("@/lib/server/provider-config");
    expect(resolveTTSApiKey("qwen-tts")).toBe("qwen-secret");
    expect(resolveTTSModel("qwen-tts")).toBe("qwen3-tts-flash");
    expect(resolveTTSModel("qwen-tts", "client-selected")).toBe(
      "qwen3-tts-flash",
    );
  });
});
