'use client';

import { useEffect, useState } from 'react';
import { CloudOff } from 'lucide-react';
import { flushProgressQueue, subscribePending } from '@/lib/progress/client';

/**
 * Shown only when something a student did has not reached the server yet.
 * Silence is the normal state — a permanent "synced" indicator would train
 * people to ignore the one case that matters.
 */
export function SyncBadge() {
  const [pending, setPending] = useState(0);

  useEffect(() => subscribePending(setPending), []);

  if (pending === 0) return null;

  return (
    <button
      type="button"
      onClick={() => void flushProgressQueue()}
      title="点击立即重试"
      className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs text-amber-900 transition-colors hover:bg-amber-500/25 dark:text-amber-200"
    >
      <CloudOff className="h-3.5 w-3.5" />
      {pending} 条未同步
    </button>
  );
}
