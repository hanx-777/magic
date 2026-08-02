'use client';

import { Box, Check, ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { useSettingsStore } from '@/lib/store/settings';
import { isLLMProviderConfigured } from '@/lib/store/settings-validation';
import { cn } from '@/lib/utils';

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
  const providerId = useSettingsStore((s) => s.providerId);
  const modelId = useSettingsStore((s) => s.modelId);
  const providersConfig = useSettingsStore((s) => s.providersConfig);
  const setModel = useSettingsStore((s) => s.setModel);

  const usableProviders = Object.entries(providersConfig).filter(([, config]) =>
    isLLMProviderConfigured(config),
  );
  const hasAnyUsableProvider = usableProviders.length > 0;
  const currentModelName =
    providersConfig[providerId]?.models.find((m) => m.id === modelId)?.name ?? modelId;

  if (!hasAnyUsableProvider) {
    // Nothing configured yet — a dropdown with nothing pickable is worse
    // than no button at all, so this is disabled rather than opening empty.
    return (
      <Button
        variant="outline"
        size={compact ? 'icon-sm' : 'sm'}
        disabled
        title="还没有配置好的模型，去设置里加一个"
        aria-label="还没有配置好的模型"
      >
        <Box className="h-4 w-4" />
        {!compact && <span className="text-xs text-muted-foreground">未配置模型</span>}
      </Button>
    );
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={compact ? 'icon-sm' : 'sm'}
          title={compact ? `当前模型：${currentModelName}` : undefined}
          aria-label={`当前模型：${currentModelName}，点击切换`}
        >
          <Box className="h-4 w-4" />
          {!compact && (
            <>
              <span className="max-w-24 truncate text-xs">{currentModelName}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="min-w-[240px]">
        {usableProviders.map(([pid, config], i) => (
          <div key={pid}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {config.name}
            </DropdownMenuLabel>
            {config.models.map((model) => {
              const active = pid === providerId && model.id === modelId;
              return (
                <DropdownMenuItem
                  key={model.id}
                  onSelect={() => setModel(pid as typeof providerId, model.id)}
                  className={cn('cursor-pointer justify-between gap-2', active && 'bg-primary/10 text-primary')}
                >
                  <span className="truncate">{model.name}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                </DropdownMenuItem>
              );
            })}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
