import { randomUUID } from "crypto";
import { getDb } from "@/lib/db";
import type { KnowledgePoint } from "@/lib/kp/types";

/**
 * P3: task-ifies /api/kp/generate. A single POST used to block for the
 * whole 2.5-5 minute, 3-5-real-LLM-call pipeline with no progress, no
 * refresh-survival, and no cancel. The route now creates a row here and
 * returns immediately; lib/generation/run-task.ts runs the pipeline in the
 * background (a single persistent Node process, not serverless — an
 * un-awaited promise keeps running after the response is sent) and writes
 * its progress to this row for /teach to poll.
 */

export type GenerationStage = "kp-author" | "lecture-decks" | "done";
export type GenerationStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface GenerationTask {
  id: string;
  status: GenerationStatus;
  stage: GenerationStage;
  topic: string;
  module: string | null;
  difficultyHint: string | null;
  /**
   * Set as soon as kp-author succeeds — the explanation/conceptCheck/
   * exercise are already real content at that point, before the slower
   * lecture-deck stage even starts. Staged persistence: a lecture-deck
   * failure or a cancel after this point doesn't lose it.
   */
  partialResult: Partial<KnowledgePoint> | null;
  result: {
    knowledgePoint: KnowledgePoint;
    idRenamed: boolean;
    baseId: string;
  } | null;
  error: string | null;
  evidenceBundleId: string | null;
  createdAt: number;
  updatedAt: number;
}

interface Row {
  id: string;
  status: GenerationStatus;
  stage: GenerationStage;
  topic: string;
  module: string | null;
  difficulty_hint: string | null;
  partial_result: string | null;
  result: string | null;
  error: string | null;
  evidence_bundle_id: string | null;
  created_at: number;
  updated_at: number;
}

function toTask(r: Row): GenerationTask {
  return {
    id: r.id,
    status: r.status,
    stage: r.stage,
    topic: r.topic,
    module: r.module,
    difficultyHint: r.difficulty_hint,
    partialResult: r.partial_result ? JSON.parse(r.partial_result) : null,
    result: r.result ? JSON.parse(r.result) : null,
    error: r.error,
    evidenceBundleId: r.evidence_bundle_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createGenerationTask(input: {
  topic: string;
  module?: string;
  difficultyHint?: string;
}): GenerationTask {
  const db = getDb();
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO generation_tasks (id, status, stage, topic, module, difficulty_hint, created_at, updated_at)
     VALUES (?, 'pending', 'kp-author', ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.topic,
    input.module ?? null,
    input.difficultyHint ?? null,
    now,
    now,
  );
  return getGenerationTask(id)!;
}

export function getGenerationTask(id: string): GenerationTask | null {
  const row = getDb()
    .prepare("SELECT * FROM generation_tasks WHERE id = ?")
    .get(id) as Row | undefined;
  return row ? toTask(row) : null;
}

export function listRecentGenerationTasks(limit = 5): GenerationTask[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM generation_tasks
        ORDER BY updated_at DESC, rowid DESC
        LIMIT ?`,
    )
    .all(limit) as Row[];
  return rows.map(toTask);
}

export function listDashboardGenerationTasks(limit = 5): GenerationTask[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM generation_tasks
        ORDER BY updated_at DESC, rowid DESC`,
    )
    .all() as Row[];
  const kpExists = db.prepare(`SELECT 1 FROM knowledge_points WHERE id = ?`);

  return rows
    .map(toTask)
    .filter((task) => {
      if (
        task.status === "pending" ||
        task.status === "running" ||
        task.status === "failed"
      ) {
        return true;
      }
      if (task.status !== "succeeded") return false;

      const resultId = task.result?.knowledgePoint.id;
      if (!resultId) return false;
      return !kpExists.get(resultId);
    })
    .slice(0, limit);
}

/** Advances stage/status. Scoped to non-terminal rows so a late write from an
 * already-cancelled run can't resurrect it back to 'running'. */
export function markRunning(id: string, stage: GenerationStage): void {
  getDb()
    .prepare(
      `UPDATE generation_tasks SET status = 'running', stage = ?, updated_at = ?
        WHERE id = ? AND status IN ('pending', 'running')`,
    )
    .run(stage, Date.now(), id);
}

export function savePartialResult(
  id: string,
  partial: Partial<KnowledgePoint>,
): void {
  getDb()
    .prepare(
      `UPDATE generation_tasks SET partial_result = ?, updated_at = ?
        WHERE id = ? AND status IN ('pending', 'running')`,
    )
    .run(JSON.stringify(partial), Date.now(), id);
}

export function attachGenerationTaskEvidence(
  id: string,
  evidenceBundleId: string,
): void {
  getDb()
    .prepare(
      `UPDATE generation_tasks SET evidence_bundle_id = ?, updated_at = ?
        WHERE id = ?`,
    )
    .run(evidenceBundleId, Date.now(), id);
}

/** Scoped away from 'cancelled': a cancel that lands while the last stage is
 * already finishing must win — the teacher asked to stop, so a result that
 * arrives a beat later must not silently un-cancel the task. */
export function completeGenerationTask(
  id: string,
  result: {
    knowledgePoint: KnowledgePoint;
    idRenamed: boolean;
    baseId: string;
  },
): void {
  getDb()
    .prepare(
      `UPDATE generation_tasks SET status = 'succeeded', stage = 'done', result = ?, updated_at = ?
        WHERE id = ? AND status IN ('pending', 'running')`,
    )
    .run(JSON.stringify(result), Date.now(), id);
}

export function failGenerationTask(id: string, error: string): void {
  getDb()
    .prepare(
      `UPDATE generation_tasks SET status = 'failed', error = ?, updated_at = ?
        WHERE id = ? AND status IN ('pending', 'running')`,
    )
    .run(error, Date.now(), id);
}

/** Optimistic, like lib/topics/store.ts's transitionTopicRequest: only takes
 * effect while the task hasn't already reached a terminal state. Returns
 * whether it actually cancelled anything, so the route can tell the teacher
 * "already finished" instead of a false "cancelled". */
export function requestCancel(id: string): boolean {
  const result = getDb()
    .prepare(
      `UPDATE generation_tasks SET status = 'cancelled', updated_at = ?
        WHERE id = ? AND status IN ('pending', 'running')`,
    )
    .run(Date.now(), id);
  return result.changes > 0;
}

export function isCancelled(id: string): boolean {
  const row = getDb()
    .prepare("SELECT status FROM generation_tasks WHERE id = ?")
    .get(id) as { status: GenerationStatus } | undefined;
  return row?.status === "cancelled";
}

/**
 * Same audit finding as lib/topics/types.ts's GENERATING_STALE_MS: a process
 * restart (deploy, crash) while a task is pending/running leaves the row
 * stuck that way forever — there's no background job to notice. Unlike the
 * point-request queue, this has no shared list page a teacher would ever
 * open to spot it; the poller that's actually watching (app/teach/client.tsx)
 * is the only thing that can catch it, so it's exposed here for that poller
 * to check on every tick rather than as a page a teacher has to remember to
 * visit. A single generation runs 2.5-5 minutes in practice; 10 minutes
 * leaves real margin before calling it stuck.
 */
export const GENERATION_STALE_MS = 10 * 60 * 1000;

export function isGenerationTaskStale(
  task: Pick<GenerationTask, "status" | "updatedAt">,
): boolean {
  return (
    (task.status === "pending" || task.status === "running") &&
    Date.now() - task.updatedAt > GENERATION_STALE_MS
  );
}
