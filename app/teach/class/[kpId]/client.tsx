'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { SubmissionRow } from '@/lib/progress/analytics';

const VERDICT_CLASS: Record<string, string> = {
  AC: 'bg-emerald-600 text-white',
  WA: 'bg-amber-600 text-white',
  RE: 'bg-red-600 text-white',
  TLE: 'bg-red-600 text-white',
};

/**
 * The submission stream, newest first, with the code collapsed behind each
 * row. Every run is kept rather than only the latest, because the sequence
 * of attempts — what a student tried, what they changed after a failure —
 * is the part with teaching value; a final verdict alone hides it.
 */
export function SubmissionList({ submissions }: { submissions: SubmissionRow[] }) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">代码提交流</h2>
      {submissions.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          还没有学生提交代码。
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {submissions.map((s) => {
            const open = openId === s.id;
            return (
              <div key={s.id} className="rounded-lg border">
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : s.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/40"
                >
                  <span className="font-mono text-xs text-muted-foreground">{s.studentNo}</span>
                  <span className="min-w-0 flex-1 truncate">{s.displayName}</span>
                  <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                    {s.passedCases}/{s.totalCases}
                  </span>
                  <Badge className={cn('shrink-0', VERDICT_CLASS[s.verdict] ?? '')}>
                    {s.verdict}
                  </Badge>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {new Date(s.createdAt).toLocaleString('zh-CN', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                  <ChevronDown
                    className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
                  />
                </button>
                {open && (
                  <pre className="overflow-x-auto border-t bg-muted/30 p-4 font-mono text-xs">
                    {s.code}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
