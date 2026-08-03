export interface RestorableStudioStep {
  id: string;
}

export interface RestorableLearningEvent {
  type: string;
  payload: unknown;
}

export function completedStudioStepIds(
  events: readonly RestorableLearningEvent[],
): Set<string> {
  return new Set(
    events
      .filter(
        (event) =>
          event.type === "checkpoint_completed" ||
          event.type === "trace_completed" ||
          event.type === "code_run" ||
          event.type === "validation_passed",
      )
      .map((event) => (event.payload as { stepId?: unknown } | null)?.stepId)
      .filter((id): id is string => typeof id === "string"),
  );
}

export function restoredStudioStepId(
  steps: readonly RestorableStudioStep[],
  events: readonly RestorableLearningEvent[],
): string | null {
  if (steps.length === 0) return null;
  const completed = completedStudioStepIds(events);
  return steps.find((step) => !completed.has(step.id))?.id ?? steps.at(-1)!.id;
}
