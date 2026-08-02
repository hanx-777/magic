import { SiteHeader } from '@/components/site-header';
import { getSession } from '@/lib/auth/server';
import { listStudentRequests } from '@/lib/explain/store';
import { AskWorkspace } from './client';

export const dynamic = 'force-dynamic';

export default async function AskPage({
  searchParams,
}: {
  searchParams: Promise<{ kpId?: string }>;
}) {
  const { kpId } = await searchParams;
  const session = await getSession();
  const history = session?.role === 'student' ? listStudentRequests(session.sub, 10) : [];

  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">习题讲解</span>
      </SiteHeader>
      <AskWorkspace
        kpId={kpId}
        history={history.map((h) => ({ id: h.id, question: h.question, createdAt: h.createdAt }))}
        solutionEnabled={process.env.EXPLAIN_ALLOW_SOLUTION !== 'false'}
      />
    </>
  );
}
