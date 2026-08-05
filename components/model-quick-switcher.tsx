"use client";

import { useMemo, useState } from "react";
import { Box, Check, ChevronDown, Search } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MONO_LOGO_PROVIDERS } from "@/lib/ai/providers";
import { useSettingsStore } from "@/lib/store/settings";
import { isLLMProviderConfigured } from "@/lib/store/settings-validation";
import type { ProviderId, ModelInfo } from "@/lib/types/provider";
import type { ProviderSettings } from "@/lib/types/settings";
import { cn } from "@/lib/utils";

export interface ModelQuickSwitcherGroup {
  providerId: ProviderId;
  config: ProviderSettings;
  models: ModelInfo[];
}

export function filterModelQuickSwitcherGroups(
  providers: Array<[ProviderId, ProviderSettings]>,
  query: string,
): ModelQuickSwitcherGroup[] {
  const needle = query.trim().toLowerCase();
  return providers
    .map(([providerId, config]) => {
      const models = needle
        ? config.models.filter((model) =>
            `${model.name} ${model.id}`.toLowerCase().includes(needle),
          )
        : config.models;
      return { providerId, config, models };
    })
    .filter((group) => group.models.length > 0);
}

export function providerAvatarInitial(name: string): string {
  const [first] = Array.from(name.trim());
  return first ? first.toUpperCase() : "?";
}

/**
 * Quick model switch, next to the settings gear (GlobalControls) — the
 * counterpart to lib/client/model-headers.ts: picking a model here actually
 * changes what generation uses (DELIVERY.md known gap 10, now wired), not
 * just a settings-dialog preference nobody reads back.
 *
 * Reuses useSettingsStore's providerId/modelId/setModel directly — the
 * settings dialog and this button edit the exact same selection, so opening
 * the dialog after switching here shows the same thing, and vice versa.
 */
export function ModelQuickSwitcher({ compact = false }: { compact?: boolean }) {
  const [search, setSearch] = useState("");
  const providerId = useSettingsStore((s) => s.providerId);
  const modelId = useSettingsStore((s) => s.modelId);
  const providersConfig = useSettingsStore((s) => s.providersConfig);
  const setModel = useSettingsStore((s) => s.setModel);

  const usableProviders = Object.entries(providersConfig).filter(([, config]) =>
    isLLMProviderConfigured(config),
  ) as Array<[ProviderId, ProviderSettings]>;

  const providerGroups = useMemo(
    () => filterModelQuickSwitcherGroups(usableProviders, search),
    [usableProviders, search],
  );
  const hasAnyUsableProvider = usableProviders.length > 0;
  const currentModelName =
    providersConfig[providerId]?.models.find((m) => m.id === modelId)?.name ??
    modelId;

  if (!hasAnyUsableProvider) {
    // Nothing configured yet — a dropdown with nothing pickable is worse
    // than no button at all, so this is disabled rather than opening empty.
    return (
      <Button
        variant="outline"
        size={compact ? "icon-sm" : "sm"}
        disabled
        title="还没有配置好的模型，去设置里加一个"
        aria-label="还没有配置好的模型"
      >
        <Box className="h-4 w-4" />
        {!compact && (
          <span className="text-xs text-muted-foreground">未配置模型</span>
        )}
      </Button>
    );
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          id="global-model-quick-switcher-trigger"
          variant="outline"
          size={compact ? "icon-sm" : "sm"}
          title={compact ? `当前模型：${currentModelName}` : undefined}
          aria-label={`当前模型：${currentModelName}，点击切换`}
        >
          <Box className="h-4 w-4" />
          {!compact && (
            <>
              <span className="max-w-24 truncate text-xs">
                {currentModelName}
              </span>
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-72 p-1.5">
        <div className="relative mb-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
            placeholder="搜索模型…"
            className="h-8 pl-8 text-sm"
            aria-label="搜索模型"
          />
        </div>
        {providerGroups.length === 0 ? (
          <DropdownMenuItem
            disabled
            className="justify-center text-muted-foreground"
          >
            没有匹配的模型
          </DropdownMenuItem>
        ) : (
          providerGroups.map(({ providerId: pid, config, models }) => {
            const currentProvider = pid === providerId;
            const currentProviderModelName =
              config.models.find((m) => m.id === modelId)?.name ?? modelId;

            return (
              <DropdownMenuSub key={pid}>
                <DropdownMenuSubTrigger
                  id={`global-model-provider-${pid}-trigger`}
                  className={cn(
                    "cursor-pointer gap-2",
                    currentProvider && "bg-primary/10 text-primary",
                  )}
                >
                  <ProviderIcon providerId={pid} config={config} />
                  <span className="min-w-0 flex-1 truncate">{config.name}</span>
                  {currentProvider && (
                    <span className="max-w-24 truncate text-[11px] text-muted-foreground group-focus/dropdown-menu-item:text-accent-foreground">
                      {currentProviderModelName}
                    </span>
                  )}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 min-w-72 overflow-y-auto">
                  {models.map((model) => {
                    const active = pid === providerId && model.id === modelId;
                    return (
                      <DropdownMenuItem
                        key={model.id}
                        onSelect={() => setModel(pid, model.id)}
                        className={cn(
                          "cursor-pointer justify-between gap-2",
                          active && "bg-primary/10 text-primary",
                        )}
                      >
                        <span className="min-w-0 truncate">{model.name}</span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            );
          })
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProviderIcon({
  providerId,
  config,
}: {
  providerId: ProviderId;
  config: ProviderSettings;
}) {
  const icon = config.icon?.trim();
  if (icon) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-sm">
        <img
          src={icon}
          alt=""
          className={cn(
            "h-4 w-4 object-contain",
            MONO_LOGO_PROVIDERS.has(providerId) && "dark:invert",
          )}
          onError={(event) => {
            (event.target as HTMLImageElement).style.display = "none";
          }}
        />
      </span>
    );
  }

  if (providerId.startsWith("custom-")) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
        {providerAvatarInitial(config.name)}
      </span>
    );
  }

  return <Box className="h-4 w-4 shrink-0" />;
}
