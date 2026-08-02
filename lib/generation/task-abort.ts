/**
 * Process-local (not persisted) map from a generation task id to the
 * AbortController guarding its current in-flight LLM call. `requestCancel`
 * (lib/generation/tasks-store.ts) is the authoritative "did this get
 * cancelled" answer — this is purely a latency optimization so a cancel
 * during a slow call interrupts it in flight instead of waiting for the
 * call to finish on its own before the next isCancelled() checkpoint. Safe
 * to lose on a process restart: a task's own row already reflects whatever
 * status it was in.
 */
const controllers = new Map<string, AbortController>();

export function registerTaskAbortController(taskId: string, controller: AbortController): void {
  controllers.set(taskId, controller);
}

export function clearTaskAbortController(taskId: string): void {
  controllers.delete(taskId);
}

/** No-op if the task has no controller registered — e.g. it already finished. */
export function abortTask(taskId: string): void {
  controllers.get(taskId)?.abort();
}
