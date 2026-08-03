import { describe, expect, it } from "vitest";
import type { ProviderId } from "@/lib/types/provider";
import type { ProviderSettings } from "@/lib/types/settings";
import {
  filterModelQuickSwitcherGroups,
  providerAvatarInitial,
} from "@/components/model-quick-switcher";

function provider(overrides: Partial<ProviderSettings>): ProviderSettings {
  return {
    apiKey: "sk-test",
    baseUrl: "",
    models: [],
    name: "Provider",
    type: "openai",
    requiresApiKey: true,
    isBuiltIn: false,
    ...overrides,
  };
}

describe("filterModelQuickSwitcherGroups", () => {
  const providers: Array<[ProviderId, ProviderSettings]> = [
    [
      "kimi",
      provider({
        name: "Kimi",
        models: [
          { id: "moonshot-v1-128k", name: "moonshot-v1-128k" },
          { id: "kimi-k2-code", name: "Kimi K2.7 Code" },
        ],
      }),
    ],
    [
      "deepseek",
      provider({
        name: "硅基流动",
        models: [
          { id: "deepseek-v3.2", name: "DeepSeek-V3.2" },
          { id: "deepseek-r1", name: "DeepSeek-R1" },
        ],
      }),
    ],
  ];

  it("keeps providers as first-level groups when no search is entered", () => {
    expect(filterModelQuickSwitcherGroups(providers, "")).toMatchObject([
      {
        providerId: "kimi",
        models: [{ id: "moonshot-v1-128k" }, { id: "kimi-k2-code" }],
      },
      {
        providerId: "deepseek",
        models: [{ id: "deepseek-v3.2" }, { id: "deepseek-r1" }],
      },
    ]);
  });

  it("matches model names case-insensitively and only keeps providers with matches", () => {
    expect(filterModelQuickSwitcherGroups(providers, "KIMI")).toMatchObject([
      { providerId: "kimi", models: [{ id: "kimi-k2-code" }] },
    ]);
  });

  it("matches model ids case-insensitively", () => {
    expect(filterModelQuickSwitcherGroups(providers, "R1")).toMatchObject([
      { providerId: "deepseek", models: [{ id: "deepseek-r1" }] },
    ]);
  });
});

describe("providerAvatarInitial", () => {
  it("uses the first character of a Chinese custom provider name", () => {
    expect(providerAvatarInitial("自定义厂商")).toBe("自");
  });

  it("uppercases the first letter of an English custom provider name", () => {
    expect(providerAvatarInitial("custom vendor")).toBe("C");
  });
});
