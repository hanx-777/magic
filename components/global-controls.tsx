'use client';

import { useState } from 'react';
import { Settings } from 'lucide-react';
import { LanguageSwitcher } from '@/components/language-switcher';
import { Button } from '@/components/ui/button';
import { SettingsDialog } from '@/components/settings';
import { SessionMenu } from '@/components/session-menu';
import { ModelQuickSwitcher } from '@/components/model-quick-switcher';

/**
 * Language switcher + settings gear, with the dialog state owned locally so
 * any page can drop this in without threading state.
 *
 * Previously these two controls existed only on the landing page, which
 * meant that once a user navigated into /learn or /teach there was no way
 * back to settings short of editing the URL. This is the piece that gets
 * embedded into each page's existing header row — full-height layouts
 * (ModuleSwitcher, TeachPreview) can't take a stacked bar above them
 * without breaking their h-dvh sizing, so they host these controls inline
 * instead. See SiteHeader for the normal-flow-page version.
 */
export function GlobalControls({ compact = false }: { compact?: boolean }) {
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="flex items-center gap-2">
      <SessionMenu />
      <LanguageSwitcher />
      <ModelQuickSwitcher compact={compact} />
      <Button
        variant="outline"
        size={compact ? 'icon-sm' : 'icon'}
        onClick={() => setSettingsOpen(true)}
        aria-label="设置"
      >
        <Settings className="h-4 w-4" />
      </Button>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
