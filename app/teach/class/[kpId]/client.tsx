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
export function SubmissionList({
  submissions,
  concepts,
}: {
  submissions: SubmissionRow[];
  concepts: Array<{ id: string; title: string }>;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [selectedConcept, setSelectedConcept] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveErrorId, setSaveErrorId] = useState<string | null>(null);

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
                  <div className="space-y-3 border-t bg-muted/30 p-4">
                    {s.attribution && (
                      <div className="rounded-md border bg-background p-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">错因归因</span>
                          <Badge variant="outline">{s.attribution.conceptId}</Badge>
                          <span className="text-xs text-muted-foreground">
                            {Math.round(s.attribution.confidence * 100)}% · {s.attribution.source}
                          </span>
                          {s.feedbackCount > 0 && (
                            <Badge variant="secondary">{s.feedbackCount} 条学生反馈</Badge>
                          )}
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">{s.attribution.explanation}</p>
                        {s.attributionHistory.length > 1 && (
                          <div className="mt-3 border-t pt-3 text-xs text-muted-foreground">
                            <p className="font-medium text-foreground">历史判断</p>
                            <div className="mt-1 space-y-1">
                              {s.attributionHistory.map((item) => (
                                <p key={item.id}>
                                  {item.source === 'teacher' ? '教师修正' : '模型/规则'}：
                                  {item.errorCode} → {item.conceptId}，
                                  {item.status === 'superseded' ? '已替换' : item.status === 'proposed' ? '待确认' : '当前有效'}
                                </p>
                              ))}
                            </div>
                          </div>
                        )}
                        {(s.attribution.status === 'active' || s.attribution.status === 'proposed') && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <label className="text-xs" htmlFor={`concept-${s.id}`}>修正知识点</label>
                            <select
                              id={`concept-${s.id}`}
                              className="h-8 max-w-full rounded-md border bg-background px-2 text-xs"
                              value={selectedConcept[s.id] ?? s.attribution.conceptId}
                              onChange={(event) =>
                                setSelectedConcept((current) => ({ ...current, [s.id]: event.target.value }))
                              }
                            >
                              {concepts.map((concept) => (
                                <option key={concept.id} value={concept.id}>{concept.title}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="rounded-md border px-2 py-1 text-xs hover:bg-muted"
                              disabled={savingId === s.attribution.id}
                              onClick={async () => {
                                setSavingId(s.attribution!.id);
                                setSaveErrorId(null);
                                try {
                                  const response = await fetch(`/api/error-attributions/${encodeURIComponent(s.attribution!.id)}`, {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      conceptId: selectedConcept[s.id] ?? s.attribution!.conceptId,
                                      explanation: '教师已根据提交事实修正知识点归因。',
                                      expectedVersion: s.attribution!.version,
                                    }),
                                  });
                                  if (response.ok) {
                                    setSavedId(s.attribution!.id);
                                    window.location.reload();
                                  } else if (response.status === 409) {
                                    setSaveErrorId(s.attribution!.id);
                                  }
                                } catch {
                                  setSaveErrorId(s.attribution!.id);
                                }
                                setSavingId(null);
                              }}
                            >
                              {savingId === s.attribution.id ? '保存中…' : savedId === s.attribution.id ? '已保存' : '保存修正'}
                            </button>
                            {saveErrorId === s.attribution.id && (
                              <span className="text-xs text-red-600">归因已变化，请刷新后重试。</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    <pre className="max-h-96 overflow-auto font-mono text-xs">{s.code}</pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
