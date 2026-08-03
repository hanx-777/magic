import { describe, expect, it } from "vitest";
import {
  filterProvidersForSettings,
  selectedProviderOnSettingsOpen,
} from "@/components/settings/provider-list";

describe("settings provider list", () => {
  const providers = [
    { id: "kimi", name: "Kimi", type: "openai", models: [] },
    { id: "deepseek", name: "DeepSeek", type: "openai", models: [] },
  ];

  it("filters providers case-insensitively", () => {
    expect(filterProvidersForSettings(providers, "KIM")).toMatchObject([
      { id: "kimi" },
    ]);
  });

  it("selects the current model provider whenever settings opens", () => {
    expect(selectedProviderOnSettingsOpen(true, "deepseek", "kimi")).toBe(
      "deepseek",
    );
    expect(selectedProviderOnSettingsOpen(false, "deepseek", "kimi")).toBe(
      "kimi",
    );
  });
});
