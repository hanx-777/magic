import { countOpenRequests, getTopicRequest } from '@/lib/topics/store';
import { questionSummary } from '@/lib/explain/analytics';
import { TeachWorkspace } from './client';

/** Header counts and the point-request prefill are live data. */
export const dynamic = 'force-dynamic';

/**
 * Server shell over the authoring workspace.
 *
 * It exists so `?requestId=` can be resolved against the database before the
 * client renders: the URL carries an id, never the topic text, so the prefill
 * is authoritative and a crafted link cannot put arbitrary content into the
 * teacher's form. Same server-page + client.tsx split as app/enter and
 * app/teach/roster.
 */
export default async function TeachPage({
  searchParams,
}: {
  searchParams: Promise<{ requestId?: string }>;
}) {
  const { requestId } = await searchParams;

  // A request that has been handled by someone else in the meantime is
  // ignored rather than erroring — the teacher still gets a usable form.
  const request = requestId ? getTopicRequest(requestId) : null;
  const usable = request && (request.status === 'generating' || request.status === 'planned');

  return (
    <TeachWorkspace
      initialTopic={usable ? request.topic : undefined}
      requestId={usable ? request.id : undefined}
      pendingRequestCount={countOpenRequests()}
      recentQuestionCount={questionSummary().recent7d}
    />
  );
}
