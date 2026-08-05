import type {
  IndependenceLevel,
  LearningEvidenceEvent,
  LearningEvidenceEventType,
  MasteryChangeLog,
  MasteryStatus,
} from "./types";

export const CURRENT_ALGORITHM_VERSION = "weighted-evidence-v1";
const DAY_MS = 24 * 60 * 60 * 1000;
const SPACED_REVIEW_MS = 7 * DAY_MS;

export interface ReplayResult {
  mastery: number;
  confidence: number;
  evidenceCount: number;
  status: MasteryStatus;
  lastEvidenceAt: number | null;
  recentDelta: number;
  algorithmVersion: string;
  changeLogs: MasteryChangeLog[];
}

interface ReplayAccumulator {
  mastery: number;
  confidence: number;
  evidenceCount: number;
  lastEvidenceAt: number | null;
  recentDelta: number;
  positiveMass: number;
  negativeMass: number;
  effectiveMass: number;
  evidenceFamilies: Set<string>;
  independentSuccesses: number;
  independentSuccessDays: Set<number>;
  activeDays: Set<number>;
  lastPositiveAt: number | null;
  sameErrorCounts: Map<string, number>;
  previousEvents: LearningEvidenceEvent[];
  status: MasteryStatus;
}

const EVENT_PRIORITY: Record<LearningEvidenceEventType, number> = {
  lecture_started: 10,
  hint_viewed: 20,
  solution_viewed: 30,
  lecture_completed: 40,
  concept_attempt: 50,
  code_submission: 60,
  code_test_failed: 70,
  code_test_passed: 71,
  error_attributed: 80,
  review_completed: 90,
};

const INDEPENDENCE_FACTOR: Record<IndependenceLevel, number> = {
  independent: 1,
  hint_1: 0.75,
  hint_2: 0.5,
  hint_3_plus: 0.3,
  solution_exposed: 0.1,
  unknown: 0.5,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteMetadataNumber(
  metadata: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = metadata[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function eventFamily(event: LearningEvidenceEvent): string {
  if (event.eventType.startsWith("code_")) return "code";
  if (event.eventType === "concept_attempt") return "concept";
  if (event.eventType === "error_attributed") return "error";
  if (event.eventType.startsWith("lecture_")) return "lecture";
  return event.eventType;
}

function isPositive(event: LearningEvidenceEvent): boolean {
  return (
    event.eventType === "lecture_completed" ||
    (event.eventType === "concept_attempt" && event.correctness === true) ||
    event.eventType === "code_test_passed" ||
    (event.eventType === "review_completed" && event.correctness === true)
  );
}

function isNegative(event: LearningEvidenceEvent): boolean {
  return (
    (event.eventType === "concept_attempt" && event.correctness === false) ||
    event.eventType === "code_test_failed"
  );
}

function sourceReliability(event: LearningEvidenceEvent): number {
  if (event.eventType === "concept_attempt") return 1;
  if (
    event.eventType === "code_test_passed" ||
    event.eventType === "code_test_failed"
  )
    return 0.65;
  if (event.eventType === "error_attributed") return 0.45;
  if (event.eventType === "lecture_completed") return 0.35;
  if (event.eventType === "review_completed") return 0.3;
  return 0;
}

function baseRate(event: LearningEvidenceEvent): number {
  if (event.eventType === "concept_attempt")
    return event.correctness ? 0.18 : 0.1;
  if (event.eventType === "code_test_passed") return 0.22;
  if (event.eventType === "code_test_failed") return 0.07;
  if (event.eventType === "lecture_completed") return 0.04;
  if (event.eventType === "review_completed" && event.correctness === true)
    return 0.02;
  return 0;
}

function confidenceMass(event: LearningEvidenceEvent): number {
  switch (event.eventType) {
    case "concept_attempt":
      return event.correctness === null ? 0 : 1;
    case "code_test_passed":
      return 0.65;
    case "code_test_failed":
      return 0.35;
    case "error_attributed":
      return 0.25;
    case "lecture_completed":
      return 0.15;
    case "review_completed":
      return event.correctness === true ? 0.2 : 0;
    default:
      return 0;
  }
}

function noveltyFactor(
  event: LearningEvidenceEvent,
  previousEvents: readonly LearningEvidenceEvent[],
): number {
  const day = Math.floor(event.occurredAt / DAY_MS);
  const count = previousEvents.filter(
    (prior) =>
      eventFamily(prior) === eventFamily(event) &&
      Math.floor(prior.occurredAt / DAY_MS) === day,
  ).length;
  return count === 0 ? 1 : count === 1 ? 0.5 : 0.25;
}

function spacingFactor(
  event: LearningEvidenceEvent,
  lastPositiveAt: number | null,
): number {
  return lastPositiveAt !== null &&
    event.occurredAt - lastPositiveAt >= SPACED_REVIEW_MS
    ? 1.15
    : 1;
}

function statusFor(
  state: ReplayAccumulator,
  effectiveEvaluations: number,
): MasteryStatus {
  if (state.evidenceCount === 0) return "unstarted";
  if (effectiveEvaluations === 0) return "learning";
  if (
    state.mastery >= 80 &&
    state.confidence >= 0.7 &&
    state.independentSuccesses >= 3 &&
    state.independentSuccessDays.size >= 2
  )
    return "mastered";
  if (state.mastery >= 60) return "proficient";
  return "weak";
}

function reasonCode(
  event: LearningEvidenceEvent,
  repeatedError: boolean,
): string {
  if (event.eventType === "error_attributed")
    return repeatedError ? "error_repeated" : "error_first";
  if (event.eventType === "concept_attempt")
    return event.correctness ? "concept_correct" : "concept_incorrect";
  if (event.eventType === "code_test_passed") return "code_test_passed";
  if (event.eventType === "code_test_failed") return "code_test_failed";
  return event.eventType;
}

function sortedEvents(
  events: readonly LearningEvidenceEvent[],
): LearningEvidenceEvent[] {
  return [...events].sort(
    (a, b) =>
      a.occurredAt - b.occurredAt ||
      EVENT_PRIORITY[a.eventType] - EVENT_PRIORITY[b.eventType] ||
      a.id.localeCompare(b.id),
  );
}

export function replayMasteryEvents(
  inputEvents: readonly LearningEvidenceEvent[],
): ReplayResult {
  const state: ReplayAccumulator = {
    mastery: 0,
    confidence: 0,
    evidenceCount: 0,
    lastEvidenceAt: null,
    recentDelta: 0,
    positiveMass: 0,
    negativeMass: 0,
    effectiveMass: 0,
    evidenceFamilies: new Set(),
    independentSuccesses: 0,
    independentSuccessDays: new Set(),
    activeDays: new Set(),
    lastPositiveAt: null,
    sameErrorCounts: new Map(),
    previousEvents: [],
    status: "unstarted",
  };
  const logs: MasteryChangeLog[] = [];
  let effectiveEvaluations = 0;

  for (const event of sortedEvents(inputEvents)) {
    const beforeMastery = state.mastery;
    const beforeConfidence = state.confidence;
    const beforeStatus = state.status;
    const family = eventFamily(event);
    const novelty = noveltyFactor(event, state.previousEvents);
    const reliability = sourceReliability(event);
    const assessmentWeight = clamp(
      finiteMetadataNumber(event.metadata, "assessmentWeight", 1),
      0,
      1,
    );
    const difficultyFactor = event.difficulty
      ? 0.8 + 0.1 * event.difficulty
      : 1;
    const independence = INDEPENDENCE_FACTOR[event.independenceLevel];
    const spacing = spacingFactor(event, state.lastPositiveAt);
    const quality =
      difficultyFactor *
      independence *
      reliability *
      assessmentWeight *
      novelty;
    let delta = 0;
    let repeatedError = false;

    if (isPositive(event)) {
      delta = (100 - state.mastery) * baseRate(event) * quality * spacing;
      if (event.independenceLevel === "independent") {
        state.independentSuccesses += 1;
        state.independentSuccessDays.add(Math.floor(event.occurredAt / DAY_MS));
      }
      state.lastPositiveAt = event.occurredAt;
      state.positiveMass += confidenceMass(event) * quality * spacing;
      effectiveEvaluations += 1;
    } else if (isNegative(event)) {
      delta = -Math.min(
        12,
        Math.max(2, state.mastery * baseRate(event)) * quality,
      );
      state.negativeMass +=
        confidenceMass(event) * Math.max(reliability, 0.1) * novelty;
      effectiveEvaluations += 1;
    } else if (event.eventType === "error_attributed") {
      const errorId = String(event.metadata.errorId ?? "unknown");
      const previousCount = state.sameErrorCounts.get(errorId) ?? 0;
      repeatedError = previousCount > 0;
      state.sameErrorCounts.set(errorId, previousCount + 1);
      if (repeatedError) {
        delta =
          -Math.min(6, 1.5 * previousCount) *
          Math.max(reliability, 0.1) *
          novelty;
      }
      state.negativeMass +=
        confidenceMass(event) * Math.max(reliability, 0.1) * novelty;
      effectiveEvaluations += 1;
    }

    state.mastery = clamp(state.mastery + delta, 0, 100);
    if (confidenceMass(event) > 0) {
      state.effectiveMass +=
        confidenceMass(event) *
        Math.max(reliability, 0.1) *
        novelty *
        independence;
    }
    state.evidenceCount += 1;
    state.lastEvidenceAt = event.occurredAt;
    state.recentDelta = state.mastery - beforeMastery;
    state.evidenceFamilies.add(family);
    state.activeDays.add(Math.floor(event.occurredAt / DAY_MS));
    const consistency =
      0.75 +
      (0.25 * Math.abs(state.positiveMass - state.negativeMass)) /
        Math.max(state.positiveMass + state.negativeMass, 0.000001);
    const diversity = 0.85 + 0.05 * Math.min(3, state.evidenceFamilies.size);
    const spacingBonus =
      state.lastPositiveAt !== null && spacing > 1 ? 0.03 : 0;
    state.confidence = clamp(
      (1 - Math.exp(-state.effectiveMass / 3.5)) * consistency * diversity +
        spacingBonus,
      0,
      0.95,
    );
    state.status = statusFor(state, effectiveEvaluations);

    logs.push({
      id: `${event.id}:${CURRENT_ALGORITHM_VERSION}`,
      studentId: event.studentId,
      conceptId: event.conceptId,
      evidenceEventId: event.id,
      beforeMastery,
      afterMastery: state.mastery,
      beforeConfidence,
      afterConfidence: state.confidence,
      beforeStatus,
      afterStatus: state.status,
      reasonCode: reasonCode(event, repeatedError),
      algorithmVersion: CURRENT_ALGORITHM_VERSION,
      occurredAt: event.occurredAt,
      // Pure replay must be byte-stable when the same evidence arrives in a
      // different order. Persistence assigns its own write timestamp; the
      // algorithm result uses the evidence timestamp as its deterministic
      // creation marker.
      createdAt: event.occurredAt,
    });
    state.previousEvents.push(event);
  }

  return {
    mastery: state.mastery,
    confidence: state.confidence,
    evidenceCount: state.evidenceCount,
    status: state.status,
    lastEvidenceAt: state.lastEvidenceAt,
    recentDelta: state.recentDelta,
    algorithmVersion: CURRENT_ALGORITHM_VERSION,
    changeLogs: logs,
  };
}
