'use client';

import { useState } from 'react';
import Link from 'next/link';
import { LanguageSwitcher } from '@/components/language-switcher';
import { Button } from '@/components/ui/button';
import { Settings } from 'lucide-react';
import { SettingsDialog } from '@/components/settings';

/**
 * Minimal home page — links to the two parts of the product. The real
 * information architecture and visual design land in Phase 6; this only
 * makes /learn and /teach reachable without memorizing the URL.
 */
export default function Home() {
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
      <div className="flex gap-3">
        <Link href="/learn">
          <Button>学生端：知识点学习</Button>
        </Link>
        <Link href="/teach">
          <Button variant="outline">教师端：备课助手</Button>
        </Link>
      </div>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
