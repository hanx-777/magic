import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// model-routes reads process.env.MODEL_ROUTES once and caches the parsed map.
// Tests reset the module registry between cases via vi.resetModules() so each
// case re-reads a fresh env, mirroring the provider-config test convention.

describe("model-routes", () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.MODEL_ROUTES;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete process.env.MODEL_ROUTES;
  });

  it("returns undefined for any stage when MODEL_ROUTES is unset", async () => {
    const { getStageModel } = await import("@/lib/server/model-routes");
    expect(getStageModel("code-diagnose")).toBeUndefined();
  });

  it("returns undefined when no stage is provided", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": "openai:gpt-5.4",
    });
    const { getStageModel } = await import("@/lib/server/model-routes");
    expect(getStageModel(undefined)).toBeUndefined();
  });

  it("returns the mapped model for a configured routable stage", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": "deepseek:deepseek-v4-flash",
    });
    const { getStageModel } = await import("@/lib/server/model-routes");
    expect(getStageModel("code-diagnose")).toBe("deepseek:deepseek-v4-flash");
  });

  it("ignores unknown stage keys with a warning but keeps valid ones", async () => {
    const warn = vi.fn();
    vi.doMock("@/lib/logger", () => ({
      createLogger: () => ({
        warn,
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      }),
    }));
    process.env.MODEL_ROUTES = JSON.stringify({
      "not-a-stage": "openai:gpt-5.4",
      "code-diagnose": "openai:gpt-5.4",
    });
    const { getStageModel } = await import("@/lib/server/model-routes");
    expect(getStageModel("not-a-stage")).toBeUndefined();
    expect(getStageModel("code-diagnose")).toBe("openai:gpt-5.4");
    expect(warn).toHaveBeenCalled();
  });

  it("returns undefined for everything when MODEL_ROUTES is invalid JSON (no throw)", async () => {
    const error = vi.fn();
    vi.doMock("@/lib/logger", () => ({
      createLogger: () => ({
        error,
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
      }),
    }));
    process.env.MODEL_ROUTES = "{not valid json";
    const { getStageModel } = await import("@/lib/server/model-routes");
    expect(getStageModel("code-diagnose")).toBeUndefined();
    expect(error).toHaveBeenCalled();
  });

  it("ignores non-string route values", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({ "code-diagnose": 123 });
    const { getStageModel } = await import("@/lib/server/model-routes");
    expect(getStageModel("code-diagnose")).toBeUndefined();
  });

  it("parses an object route value {model, thinking} via getStageRoute", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": {
        model: "openai:gpt-5.4",
        thinking: { effort: "high" },
      },
    });
    const { getStageRoute, getStageModel } =
      await import("@/lib/server/model-routes");
    expect(getStageRoute("code-diagnose")).toEqual({
      model: "openai:gpt-5.4",
      thinking: { effort: "high" },
    });
    expect(getStageModel("code-diagnose")).toBe("openai:gpt-5.4");
  });

  it("supports the full thinking config (budgetTokens/enabled/level/mode)", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": {
        model: "qwen:qwen3.7-plus",
        thinking: { enabled: true, budgetTokens: 8000 },
      },
    });
    const { getStageRoute } = await import("@/lib/server/model-routes");
    expect(getStageRoute("code-diagnose")!.thinking).toEqual({
      enabled: true,
      budgetTokens: 8000,
    });
  });

  it("treats a string route value as a model with no thinking", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": "anthropic:claude-sonnet-4",
    });
    const { getStageRoute } = await import("@/lib/server/model-routes");
    expect(getStageRoute("code-diagnose")).toEqual({
      model: "anthropic:claude-sonnet-4",
    });
  });

  it("drops invalid thinking fields with a warning but keeps the model", async () => {
    const warn = vi.fn();
    vi.doMock("@/lib/logger", () => ({
      createLogger: () => ({
        warn,
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      }),
    }));
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": {
        model: "openai:gpt-5.4",
        thinking: { effort: "bogus", budgetTokens: "x" },
      },
    });
    const { getStageRoute } = await import("@/lib/server/model-routes");
    expect(getStageRoute("code-diagnose")).toEqual({ model: "openai:gpt-5.4" });
    expect(warn).toHaveBeenCalled();
  });

  it("ignores an object route value with no model string", async () => {
    process.env.MODEL_ROUTES = JSON.stringify({
      "code-diagnose": { thinking: { effort: "high" } },
    });
    const { getStageRoute } = await import("@/lib/server/model-routes");
    expect(getStageRoute("code-diagnose")).toBeUndefined();
  });

  it("exposes the routable stage registry", async () => {
    // Every stage listed here can be pointed at a different model purely by
    // MODEL_ROUTES config. That matters most for the two student-facing
    // explain stages: with no per-user quota in the product, per-stage model
    // routing is the only cost lever an operator has.
    const { LLM_STAGES } = await import("@/lib/server/model-routes");
    expect(LLM_STAGES).toEqual([
      "code-diagnose",
      "kp-author",
      "exercise-studio",
      "exercise-explain",
      "exercise-solution",
    ]);
  });
});
