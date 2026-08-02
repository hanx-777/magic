import Link from 'next/link';
import { BookOpen, CheckCircle2, MessageCircleQuestion } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SiteHeader } from '@/components/site-header';
import { TopicRequestBox } from '@/components/topics/TopicRequestBox';
import { listPublishedKnowledgePoints } from '@/lib/kp/store';
import { getSession } from '@/lib/auth/server';
import { listStudentProgress, type KpProgress } from '@/lib/progress/store';
import { listOpenTopics, listStudentTopicRequests } from '@/lib/topics/store';
import type { TopicRequest } from '@/lib/topics/types';
import { cn } from '@/lib/utils';

const STUDENT_STATUS_LABEL: Record<TopicRequest['status'], string> = {
  open: '等待老师处理',
  planned: '老师已认领',
  generating: '正在生成',
  published: '已发布',
  declined: '老师说明',
  merged: '已合并',
};

/**
 * Read the knowledge-point list on every request, never at build time.
 *
 * Without this Next prerenders /learn into a static learn.html during
 * `next build`, snapshotting whatever the build machine's database happened
 * to hold — so a knowledge point published from /teach would not appear
 * until the image was rebuilt. The detail route /learn/[kpId] is already
 * dynamic; this makes the list agree with it.
 */
export const dynamic = 'force-dynamic';

function DifficultyDots({ level }: { level: 1 | 2 | 3 | 4 | 5 }) {
  return (
    <div className="flex items-center gap-0.5" aria-label={`难度 ${level}/5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span
          key={i}
          className={cn('h-1.5 w-1.5 rounded-full', i < level ? 'bg-primary' : 'bg-muted')}
        />
      ))}
    </div>
  );
}

/** Compact per-knowledge-point状态 for the signed-in student's own card. */
function ProgressChips({ p }: { p: KpProgress }) {
  const solved = p.codeSolved;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      {p.conceptBest != null && p.conceptTotal != null && (
        <span className="rounded-full bg-muted px-2 py-0.5 tabular-nums text-muted-foreground">
          概念 {p.conceptBest}/{p.conceptTotal}
        </span>
      )}
      {p.submissionCount > 0 && (
        <span
          className={cn(
            'flex items-center gap-1 rounded-full px-2 py-0.5',
            solved
              ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400'
              : 'bg-muted text-muted-foreground',
          )}
        >
          {solved && <CheckCircle2 className="h-3 w-3" />}
          {solved ? '练习已通过' : `练习 ${p.submissionCount} 次`}
        </span>
      )}
    </div>
  );
}

export default async function LearnIndexPage() {
  const points = await listPublishedKnowledgePoints();

  // Badges are personal, so they only exist for a student session. A teacher
  // browsing /learn sees the plain list — their own clicking around is not
  // learning progress and is never recorded.
  const session = await getSession();
  const progress = new Map<string, KpProgress>(
    session?.role === 'student'
      ? listStudentProgress(session.sub).map((p) => [p.kpId, p])
      : [],
  );

  const isStudent = session?.role === 'student';
  const myRequests = isStudent ? listStudentTopicRequests(session.sub) : [];
  const openTopics = listOpenTopics(6);

  return (
    <>
      <SiteHeader />
      <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6 sm:p-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">知识点</h1>
          <Link href="/learn/ask">
            <Button variant="outline" size="sm">
              <MessageCircleQuestion className="h-4 w-4" /> 习题讲解
            </Button>
          </Link>
        </div>

        {points.length === 0 ? (
          // This used to be a single dead sentence. Both new features work
          // with zero published knowledge points — which is exactly the state
          // a class is in on day one — so the empty page is where they matter
          // most, not an afterthought.
          <div className="flex flex-col gap-4 rounded-xl border border-dashed p-6">
            <div>
              <p className="font-medium">老师还没有发布知识点</p>
              <p className="mt-1 text-sm text-muted-foreground">
                你可以先告诉老师想学什么，或者直接把手上的题拿来问。
              </p>
            </div>
            <TopicRequestBox />
            <Link href="/learn/ask" className="text-sm text-primary hover:underline">
              有一道题想弄明白？去习题讲解 →
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {points.map((kp) => (
              <Link key={kp.id} href={`/learn/${kp.id}`} className="group block">
                <Card className="h-full transition-all group-hover:-translate-y-0.5 group-hover:border-primary/40 group-hover:shadow-md">
                  <CardHeader className="flex flex-row items-start justify-between gap-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <BookOpen className="h-4 w-4" />
                    </span>
                    <Badge variant="secondary" className="mt-0.5">
                      {kp.module}
                    </Badge>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 pt-0">
                    <CardTitle className="text-base font-medium leading-snug">{kp.title}</CardTitle>
                    <DifficultyDots level={kp.difficulty} />
                    {progress.has(kp.id) && <ProgressChips p={progress.get(kp.id)!} />}
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}

        {points.length > 0 && (
          <section className="flex flex-col gap-3 rounded-xl border p-5">
            <div>
              <h2 className="text-sm font-semibold">想学的还没有？</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                告诉老师，同一个话题想学的人越多越容易被排上。
              </p>
            </div>
            <TopicRequestBox compact />
            {openTopics.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {openTopics.map((t) => (
                  <span
                    key={t.id}
                    className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground"
                  >
                    {t.topic} · {t.voteCount} 人
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {myRequests.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">我的点播</h2>
            <div className="flex flex-col gap-1.5">
              {myRequests.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
                >
                  <span className="min-w-0 truncate">{r.topic}</span>
                  {r.status === 'published' && r.kpId ? (
                    <Link
                      href={`/learn/${r.kpId}`}
                      className="shrink-0 text-xs text-primary hover:underline"
                    >
                      去学习 →
                    </Link>
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {STUDENT_STATUS_LABEL[r.status]}
                      {r.declineNote ? ` · ${r.declineNote}` : ''}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
