import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getKnowledgePoint } from '@/lib/kp/store';
import {
  listStudentRowsForKp,
  listSubmissionsForKp,
  questionBreakdownForKp,
} from '@/lib/progress/analytics';
import { SubmissionList } from './client';
import { cn } from '@/lib/utils';
import { listPublishedKnowledgeConcepts } from '@/lib/knowledge/store';

export const dynamic = 'force-dynamic';

function fmtTime(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
}

export default async function ClassKpPage({ params }: { params: Promise<{ kpId: string }> }) {
  const { kpId } = await params;
  const kp = await getKnowledgePoint(kpId);
  if (!kp) notFound();

  const rows = await listStudentRowsForKp(kpId);
  const breakdown = questionBreakdownForKp(kpId);
  const submissions = listSubmissionsForKp(kpId);
  const concepts = listPublishedKnowledgeConcepts().map((concept) => ({
    id: concept.id,
    title: concept.title,
  }));

  const questionById = new Map(kp.conceptCheck.map((q) => [q.id, q]));
  const started = rows.filter((r) => r.lastActiveAt).length;
  const hasConceptCheck = kp.conceptCheck.length > 0;
  const hasExercise = kp.exercise.testCases.length > 0;

  return (
    <>
      <SiteHeader>
        <span className="truncate text-sm text-muted-foreground">学情 · {kp.title}</span>
      </SiteHeader>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 p-6 sm:p-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{kp.module}</p>
            <h1 className="text-xl font-semibold">{kp.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {started} / {rows.length} 人有活动
            </p>
          </div>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            <a href={`/api/class/${kpId}/export`} download>
              <Button variant="outline" size="sm">
                导出 CSV
              </Button>
            </a>
            <Link href="/teach/class">
              <Button variant="outline" size="sm">
                返回总表
              </Button>
            </Link>
          </div>
        </div>

        {/* Per-question accuracy: the number that says what to reteach. */}
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">概念检查 · 按题看</h2>
          {!hasConceptCheck ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              这个知识点未配置概念检查。
            </p>
          ) : breakdown.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              还没有学生提交概念检查。
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {breakdown.map((b) => {
                const q = questionById.get(b.questionId);
                const rate = b.answeredBy ? b.correctCount / b.answeredBy : 0;
                return (
                  <div key={b.questionId} className="rounded-xl border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium">{q?.question ?? b.questionId}</p>
                      <Badge
                        variant="secondary"
                        className={cn(
                          'shrink-0',
                          rate < 0.6 && 'bg-amber-500/20 text-amber-900 dark:text-amber-200',
                        )}
                      >
                        正确率 {(rate * 100).toFixed(0)}%
                      </Badge>
                    </div>
                    <div className="mt-3 flex flex-col gap-1.5">
                      {(q?.options ?? []).map((opt) => {
                        const n = b.optionCounts[opt.value] ?? 0;
                        const pct = b.answeredBy ? (n / b.answeredBy) * 100 : 0;
                        const isCorrect = q?.answer?.includes(opt.value);
                        return (
                          <div key={opt.value} className="flex items-center gap-2 text-xs">
                            <span
                              className={cn(
                                'w-56 shrink-0 truncate',
                                isCorrect ? 'font-medium text-emerald-700 dark:text-emerald-400' : '',
                              )}
                            >
                              {opt.label}
                              {isCorrect ? ' ✓' : ''}
                            </span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                              <div
                                className={cn('h-full', isCorrect ? 'bg-emerald-600' : 'bg-primary/60')}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="w-16 shrink-0 tabular-nums text-muted-foreground">
                              {n} 人
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Every enrolled student, including the ones who never started —
            those are the rows a teacher actually needs to notice. */}
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">按人看</h2>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">学号</th>
                  <th className="px-4 py-2.5 font-medium">姓名</th>
                  <th className="px-4 py-2.5 font-medium">讲解</th>
                  <th className="px-4 py-2.5 font-medium">概念检查</th>
                  <th className="px-4 py-2.5 font-medium">练习</th>
                  <th className="px-4 py-2.5 font-medium">提交次数</th>
                  <th className="px-4 py-2.5 font-medium">最近活动</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.studentId}
                    className={cn('border-t', !r.lastActiveAt && 'text-muted-foreground')}
                  >
                    <td className="px-4 py-2.5 font-mono text-xs">{r.studentNo}</td>
                    <td className="px-4 py-2.5">{r.displayName}</td>
                    <td className="px-4 py-2.5">{r.lectureFinished ? '✓' : '—'}</td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {!hasConceptCheck
                        ? '未配置'
                        : r.conceptBest == null
                          ? '未作答'
                          : `${r.conceptBest} / ${r.conceptTotal ?? '?'}`}
                    </td>
                    <td className="px-4 py-2.5">
                      {!hasExercise ? (
                        <span className="text-muted-foreground">未配置</span>
                      ) : r.codeSolved ? (
                        <Badge className="bg-emerald-600 text-white">通过</Badge>
                      ) : r.submissionCount > 0 ? (
                        <Badge variant="secondary">尝试中</Badge>
                      ) : (
                        <span className="text-muted-foreground">未提交</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{r.submissionCount}</td>
                    <td className="px-4 py-2.5 text-xs">{fmtTime(r.lastActiveAt)}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                      花名册为空，先导入学生名单。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <SubmissionList submissions={submissions} concepts={concepts} />
      </div>
    </>
  );
}
