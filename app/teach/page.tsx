import { countOpenRequests, getTopicRequest } from '@/lib/topics/store';
import { questionSummary } from '@/lib/explain/analytics';
import { getKnowledgePointRecord } from '@/lib/kp/store';
import { TeachWorkspace } from './client';

/** Header counts and the point-request/edit prefills are live data. */
export const dynamic = 'force-dynamic';

/**
 * Server shell over the authoring workspace.
 *
 * It exists so `?requestId=`/`?editId=` can be resolved against the database
 * before the client renders: the URL carries an id, never the topic text or
 * document, so the prefill is authoritative and a crafted link cannot put
 * arbitrary content into the teacher's form. Same server-page + client.tsx
 * split as app/enter and app/teach/roster.
 */
export default async function TeachPage({
  searchParams,
}: {
  searchParams: Promise<{ requestId?: string; editId?: string; taskId?: string }>;
}) {
  const { requestId, editId, taskId } = await searchParams;

  // A request that has been handled by someone else in the meantime is
  // ignored rather than erroring — the teacher still gets a usable form.
  const request = requestId ? getTopicRequest(requestId) : null;
  const usable = request && (request.status === 'generating' || request.status === 'planned');

  // An id that doesn't resolve (bad link, or archived since the list page was
  // rendered) is ignored the same way — the teacher lands on a normal, usable
  // form instead of an error page.
  const editRecord = editId ? await getKnowledgePointRecord(editId) : null;

  return (
    <TeachWorkspace
      initialTopic={usable ? request.topic : undefined}
      requestId={usable ? request.id : undefined}
      initialDraft={editRecord?.kp}
      initialVersion={editRecord?.version}
      initialTaskId={taskId}
      pendingRequestCount={countOpenRequests()}
      recentQuestionCount={questionSummary().recent7d}
    />
  );
}
