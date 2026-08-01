'use client';

import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';

/**
 * Standing banner for an ungated deployment.
 *
 * The previous behaviour when no code was configured was to silently allow
 * everything, which is fine locally and dangerous the moment the same build
 * reaches a public URL: anyone who finds it can spend real money on LLM
 * generation and overwrite published content. Making that state visible at
 * all times is the cheapest guard against shipping it by accident.
 */
export function AuthNotice() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/session')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.authDisabled) setOpen(true);
      })
      .catch(() => {
        /* A failed probe is not itself evidence of anything — stay quiet. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!open) return null;

  return (
    <div className="flex items-center justify-center gap-2 bg-amber-500/15 px-4 py-1.5 text-center text-xs text-amber-900 dark:text-amber-200">
      <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
      <span>
        未启用门禁：任何能访问本地址的人都可以生成内容、发布或覆盖知识点。公开部署前请设置{' '}
        <code className="font-mono">TEACHER_CODE</code> 与 <code className="font-mono">CLASS_CODE</code>。
      </span>
    </div>
  );
}
