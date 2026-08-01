import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SiteHeader } from '@/components/site-header';
import { listPublishedKnowledgePoints } from '@/lib/kp/store';
import { cn } from '@/lib/utils';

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

export default async function LearnIndexPage() {
  const points = await listPublishedKnowledgePoints();

  return (
    <>
      <SiteHeader />
      <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6 sm:p-10">
        <h1 className="text-xl font-semibold">知识点</h1>
        {points.length === 0 ? (
          <p className="text-sm text-muted-foreground">还没有发布的知识点。</p>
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
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
