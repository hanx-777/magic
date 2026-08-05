import { describe, expect, it } from "vitest";
import {
  CURRENT_ALGORITHM_VERSION,
  replayMasteryEvents,
} from "@/lib/knowledge-tracing/algorithm";
import type { LearningEvidenceEvent } from "@/lib/knowledge-tracing/types";

function event(
  overrides: Partial<LearningEvidenceEvent> = {},
): LearningEvidenceEvent {
  return {
    id: "event-1",
    studentId: "student-1",
    conceptId: "stack-lifo",
    sourceType: "concept_answer",
    sourceId: "attempt-1",
    eventType: "concept_attempt",
    correctness: true,
    score: 1,
    difficulty: 2,
    independenceLevel: "independent",
    occurredAt: 1_000,
    metadata: { assessmentWeight: 1 },
    idempotencyKey: "event-1",
    ...overrides,
  };
}

describe("weighted-evidence-v1", () => {
  it("keeps a single success useful but below mastered confidence", () => {
    const result = replayMasteryEvents([event()]);

    expect(result.mastery).toBeGreaterThan(0);
    expect(result.mastery).toBeLessThan(60);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.confidence).toBeLessThan(0.7);
    expect(result.status).toBe("weak");
    expect(result.evidenceCount).toBe(1);
    expect(result.algorithmVersion).toBe(CURRENT_ALGORITHM_VERSION);
  });

  it("does not erase mastery after one failure", () => {
    const result = replayMasteryEvents([
      event({ id: "success", idempotencyKey: "success" }),
      event({
        id: "failure",
        idempotencyKey: "failure",
        correctness: false,
        score: 0,
        occurredAt: 2_000,
      }),
    ]);

    expect(result.mastery).toBeGreaterThan(0);
    expect(result.mastery).toBeLessThan(30);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.confidence).toBeLessThan(0.7);
  });

  it("discounts a solution-assisted success compared with an independent one", () => {
    const independent = replayMasteryEvents([
      event({ id: "independent", idempotencyKey: "independent" }),
    ]);
    const assisted = replayMasteryEvents([
      event({
        id: "assisted",
        idempotencyKey: "assisted",
        independenceLevel: "solution_exposed",
      }),
    ]);

    expect(assisted.mastery).toBeLessThan(independent.mastery);
    expect(assisted.confidence).toBeLessThan(independent.confidence);
  });

  it("rewards a successful review after a seven-day interval", () => {
    const sameDay = replayMasteryEvents([
      event({ id: "a", idempotencyKey: "a", occurredAt: 1_000 }),
      event({ id: "b", idempotencyKey: "b", occurredAt: 2_000 }),
    ]);
    const spaced = replayMasteryEvents([
      event({ id: "a", idempotencyKey: "a", occurredAt: 1_000 }),
      event({
        id: "b",
        idempotencyKey: "b",
        occurredAt: 8 * 24 * 60 * 60 * 1000,
      }),
    ]);

    expect(spaced.mastery).toBeGreaterThan(sameDay.mastery);
    expect(spaced.confidence).toBeGreaterThan(sameDay.confidence);
  });

  it("produces the same result when events arrive out of order", () => {
    const ordered = [
      event({ id: "a", idempotencyKey: "a", occurredAt: 1_000 }),
      event({
        id: "b",
        idempotencyKey: "b",
        correctness: false,
        score: 0,
        occurredAt: 2_000,
      }),
      event({ id: "c", idempotencyKey: "c", occurredAt: 3_000 }),
    ];

    expect(replayMasteryEvents([...ordered].reverse())).toEqual(
      replayMasteryEvents(ordered),
    );
  });

  it("requires independent successes across two days before mastered", () => {
    const sameDay = replayMasteryEvents(
      Array.from({ length: 40 }, (_, index) =>
        event({
          id: `same-${index}`,
          idempotencyKey: `same-${index}`,
          occurredAt: 1_000 + index * 1_000,
        }),
      ),
    );
    const spaced = replayMasteryEvents(
      Array.from({ length: 40 }, (_, index) =>
        event({
          id: `spaced-${index}`,
          idempotencyKey: `spaced-${index}`,
          occurredAt:
            index < 20
              ? 1_000 + index * 1_000
              : 8 * 24 * 60 * 60 * 1_000 + index * 1_000,
        }),
      ),
    );

    expect(sameDay.status).not.toBe("mastered");
    expect(spaced.status).toBe("mastered");
  });
});
