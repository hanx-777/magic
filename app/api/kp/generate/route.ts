import { NextRequest } from "next/server";
import { createLogger } from "@/lib/logger";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { requireRole } from "@/lib/auth/server";
import { resolveModelFromRequest } from "@/lib/server/resolve-model";
import { runGenerationTask } from "@/lib/generation/run-task";
import { abortTask } from "@/lib/generation/task-abort";
import { knowledgePointSchema } from "@/lib/kp/schema";
import {
  createGenerationTask,
  getGenerationTask,
  isGenerationTaskStale,
  requestCancel,
} from "@/lib/generation/tasks-store";

const log = createLogger("KpGenerate");

/**
 * P3: task-ified. A single POST used to block the teacher's browser for the
 * whole 2.5-5 minute, 3-5-real-LLM-call pipeline with no progress, no
 * refresh-survival, and no cancel — see DELIVERY.md known gap 4. POST now
 * creates a row (lib/generation/tasks-store.ts) and returns a `taskId`
 * immediately; the pipeline (lib/generation/run-task.ts) runs detached from
 * this request — this is a single persistent Node process, not serverless,
 * so an un-awaited promise keeps running after the response is sent. GET
 * polls the row; DELETE cancels it.
 */
export async function POST(req: NextRequest) {
  // Second line of defence behind the middleware's prefix gate. These two
  // routes are the ones that spend real money and overwrite published
  // content, so they should not be the only ones relying on a single string
  // match in one file — the lower-value roster and export routes already
  // re-check, which had the protection exactly inverted.
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");

  try {
    const body = await req.json();
    const { topic, module, difficultyHint } = body as {
      topic?: string;
      module?: string;
      difficultyHint?: string;
    };

    if (!topic || !topic.trim()) {
      return apiError("MISSING_REQUIRED_FIELD", 400, "topic is required");
    }

    // Resolved here, inside the request that still has the real headers
    // (x-model/x-api-key/x-provider-type) — the background task receives
    // the already-resolved model, not the request, so it can't re-derive
    // this after the response has been sent.
    let languageModel;
    try {
      const resolved = await resolveModelFromRequest(req, body, "kp-author");
      languageModel = resolved.model;
    } catch (error) {
      return apiError(
        "INVALID_REQUEST",
        401,
        error instanceof Error ? error.message : String(error),
      );
    }

    const task = createGenerationTask({ topic, module, difficultyHint });

    // Deliberately not awaited — see the module doc comment. A throw inside
    // here is still caught internally by runGenerationTask itself (it writes
    // failGenerationTask before returning), so this is just a belt-and-
    // braces net against a bug in the task-status bookkeeping itself.
    void runGenerationTask({
      taskId: task.id,
      model: languageModel,
      topic,
      module,
      difficultyHint,
    }).catch((error) =>
      log.error(
        `Task ${task.id} crashed outside its own error handling:`,
        error,
      ),
    );

    return apiSuccess({ taskId: task.id });
  } catch (error) {
    log.error("Failed to start knowledge point generation:", error);
    return apiError(
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function GET(req: NextRequest) {
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");

  const taskId = req.nextUrl.searchParams.get("taskId");
  if (!taskId)
    return apiError("MISSING_REQUIRED_FIELD", 400, "taskId is required");

  const task = getGenerationTask(taskId);
  if (!task) return apiError("INVALID_REQUEST", 404, "任务不存在");

  const parsedKnowledgePoint = task.result?.knowledgePoint
    ? knowledgePointSchema.safeParse(task.result.knowledgePoint)
    : null;

  return apiSuccess({
    status: task.status,
    stage: task.stage,
    partialResult: task.partialResult,
    // Re-parse old task payloads here so schema defaults (for example an
    // absent lecture deck from a pre-Phase-3 task) are applied before the
    // teacher preview renders the document.
    knowledgePoint: parsedKnowledgePoint?.success
      ? parsedKnowledgePoint.data
      : null,
    idRenamed: task.result?.idRenamed ?? false,
    baseId: task.result?.baseId ?? null,
    error: task.error,
    // A process restart mid-generation leaves a row stuck pending/running
    // forever with no background job to notice — the poller checks this on
    // every tick instead (see isGenerationTaskStale's doc comment).
    stale: isGenerationTaskStale(task),
  });
}

export async function DELETE(req: NextRequest) {
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");

  const taskId = req.nextUrl.searchParams.get("taskId");
  if (!taskId)
    return apiError("MISSING_REQUIRED_FIELD", 400, "taskId is required");

  const cancelled = requestCancel(taskId);
  if (cancelled) abortTask(taskId);
  return apiSuccess({ cancelled });
}
