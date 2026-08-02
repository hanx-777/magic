import { SiteHeader } from '@/components/site-header';
import { listTopicRequests } from '@/lib/topics/store';
import { listPublishedKnowledgePoints } from '@/lib/kp/store';
import { RequestQueue } from './client';

export const dynamic = 'force-dynamic';

export default async function TopicRequestsPage() {
  const requests = listTopicRequests();
  const published = await listPublishedKnowledgePoints();

  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">点播队列</span>
      </SiteHeader>
      <RequestQueue
        initialRequests={requests}
        publishedTitles={Object.fromEntries(published.map((k) => [k.id, k.title]))}
      />
    </>
  );
}
