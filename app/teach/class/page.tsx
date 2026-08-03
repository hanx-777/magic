import Link from 'next/link';
import { Users } from 'lucide-react';
import { SiteHeader } from '@/components/site-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { listKpClassSummaries } from '@/lib/progress/analytics';
import { listStudents } from '@/lib/students/store';

export const dynamic = 'force-dynamic';

function fmtTime(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
}

export default async function ClassOverviewPage() {
  const summaries = await listKpClassSummaries();
  const students = listStudents();

  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">学情</span>
      </SiteHeader>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6 sm:p-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">班级学情</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              花名册 {students.length} 人 · 只统计已发布的知识点
            </p>
          </div>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            <Link href="/teach/class/questions">
              <Button variant="outline" size="sm">
                学生提问
              </Button>
            </Link>
            <Link href="/teach/requests">
              <Button variant="outline" size="sm">
                点播队列
              </Button>
            </Link>
            <Link href="/teach/roster">
              <Button variant="outline" size="sm">
                <Users className="h-4 w-4" /> 花名册
              </Button>
            </Link>
            <Link href="/teach">
              <Button variant="outline" size="sm">
                返回备课
              </Button>
            </Link>
          </div>
        </div>

        {students.length === 0 && (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            花名册还是空的。先<Link href="/teach/roster" className="text-primary underline">导入学生名单</Link>
            ，学生才能用学号进入。
          </p>
        )}

        {summaries.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            还没有已发布的知识点。
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[42rem] text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">知识点</th>
                  <th className="px-4 py-2.5 font-medium">进入</th>
                  <th className="px-4 py-2.5 font-medium">看过讲解</th>
                  <th className="px-4 py-2.5 font-medium">概念检查均分</th>
                  <th className="px-4 py-2.5 font-medium">练习通过</th>
                  <th className="px-4 py-2.5 font-medium">最近活动</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((s) => (
                  <tr key={s.kpId} className="border-t transition-colors hover:bg-muted/30">
                    <td className="px-4 py-2.5">
                      <Link href={`/teach/class/${s.kpId}`} className="font-medium hover:text-primary">
                        {s.title}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {s.startedCount} / {students.length}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{s.lectureCount}</td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {!s.hasConceptCheck ? (
                        <span className="text-muted-foreground">未配置</span>
                      ) : s.conceptAvg == null ? (
                        <span className="text-muted-foreground">未作答</span>
                      ) : (
                        `${s.conceptAvg.toFixed(1)} / ${s.conceptTotal ?? '?'}`
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {!s.hasExercise ? (
                        <span className="text-muted-foreground">未配置</span>
                      ) : s.solvedCount > 0 ? (
                        <Badge variant="secondary">{s.solvedCount} 人</Badge>
                      ) : (
                        <span className="text-muted-foreground">未提交</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{fmtTime(s.lastActiveAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
