import { redirect } from "next/navigation";
import { countOpenRequests, getTopicRequest } from "@/lib/topics/store";
import { questionSummary } from "@/lib/explain/analytics";
import { listDashboardGenerationTasks } from "@/lib/generation/tasks-store";
import {
  getKnowledgePointRecord,
  listKnowledgePointRecords,
  type KnowledgePointRecord,
} from "@/lib/kp/store";
import { listPublishedKnowledgeConcepts } from "@/lib/knowledge/store";
import { getSession } from "@/lib/auth/server";
import { TeachWorkspace } from "./client";

/** Header counts and the point-request/edit prefills are live data. */
export const dynamic = "force-dynamic";

type TeachSearchParams = {
  requestId?: string;
  editId?: string;
  taskId?: string;
};

export function teachWorkspaceKey({
  requestId,
  editId,
  taskId,
}: TeachSearchParams): string {
  if (taskId)
    return requestId ? `task:${taskId}:req:${requestId}` : `task:${taskId}`;
  if (editId) return `edit:${editId}`;
  if (requestId) return `request:${requestId}`;
  return "new";
}

export function selectRecentKnowledgePointsForDashboard<
  T extends Pick<KnowledgePointRecord, "status">,
>(records: readonly T[], limit = 5): T[] {
  return records
    .filter((record) => record.status !== "archived")
    .slice(0, limit);
}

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
  searchParams: Promise<TeachSearchParams>;
}) {
  const session = await getSession();
  if (!session || session.role !== "teacher") redirect("/enter");
  const { requestId, editId, taskId } = await searchParams;

  // A request that has been handled by someone else in the meantime is
  // ignored rather than erroring — the teacher still gets a usable form.
  const request = requestId ? getTopicRequest(requestId) : null;
  const usable =
    request &&
    (request.status === "generating" || request.status === "planned");

  // An id that doesn't resolve (bad link, or archived since the list page was
  // rendered) is ignored the same way — the teacher lands on a normal, usable
  // form instead of an error page.
  const editRecord =
    !taskId && editId ? await getKnowledgePointRecord(editId) : null;
  const recentRecords = selectRecentKnowledgePointsForDashboard(
    await listKnowledgePointRecords(),
    5,
  );
  const recentTasks = listDashboardGenerationTasks(5);
  const taxonomyCatalog = listPublishedKnowledgeConcepts();

  return (
    <TeachWorkspace
      key={teachWorkspaceKey({
        requestId: usable ? request.id : requestId,
        editId,
        taskId,
      })}
      initialTopic={usable ? request.topic : undefined}
      requestId={usable ? request.id : undefined}
      initialDraft={editRecord?.kp}
      initialVersion={editRecord?.version}
      initialTaskId={taskId}
      pendingRequestCount={countOpenRequests()}
      recentQuestionCount={questionSummary().recent7d}
      recentKnowledgePoints={recentRecords.map((record) => ({
        id: record.id,
        title: record.title,
        status: record.status,
        updatedAt: record.updatedAt,
      }))}
      recentTasks={recentTasks.map((task) => ({
        id: task.id,
        topic: task.topic,
        status: task.status,
        stage: task.stage,
        updatedAt: task.updatedAt,
      }))}
      taxonomyCatalog={taxonomyCatalog}
    />
  );
}
