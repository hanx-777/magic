'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/hooks/use-i18n';
import { LanguageSwitcher } from '@/components/language-switcher';
import { Button } from '@/components/ui/button';
import { Settings } from 'lucide-react';
import { SettingsDialog } from '@/components/settings';

/**
 * Placeholder home page.
 *
 * OpenMAIC's original home page (topic/PDF -> generate a multi-agent
 * classroom) has no role in MAGIC's product: a unified student
 * knowledge-point page (learn) and a teacher authoring workspace (teach).
 * Those routes and the real information architecture land in Phase 4-6;
 * this stub only keeps the app buildable in between.
 */
export default function Home() {
  const { t } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-6 p-8 text-center">
      <div className="flex items-center gap-3">
        <LanguageSwitcher />
        <Button variant="outline" size="icon" onClick={() => setSettingsOpen(true)}>
          <Settings className="h-4 w-4" />
        </Button>
      </div>
      <h1 className="text-2xl font-semibold">MAGIC</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {t('common.powered_by') || 'Student learning and teacher authoring routes are coming soon.'}
      </p>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
