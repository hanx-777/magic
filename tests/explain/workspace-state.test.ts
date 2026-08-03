import { describe, expect, it } from "vitest";
import { restoredStudioStepId } from "@/lib/explain/workspace-state";

const steps = [
  { id: "explain", type: "explanation" },
  { id: "check", type: "checkpoint" },
  { id: "runner", type: "codeRunner" },
  { id: "review", type: "review" },
] as const;

describe("studio workspace restoration", () => {
  it("restores the first incomplete step from persisted learning events", () => {
    expect(
      restoredStudioStepId(steps, [
        { type: "checkpoint_completed", payload: { stepId: "explain" } },
        { type: "checkpoint_completed", payload: { stepId: "check" } },
      ]),
    ).toBe("runner");
  });

  it("rests on the final review when every step has been completed", () => {
    expect(
      restoredStudioStepId(steps, [
        { type: "checkpoint_completed", payload: { stepId: "explain" } },
        { type: "checkpoint_completed", payload: { stepId: "check" } },
        { type: "validation_passed", payload: { stepId: "runner" } },
        { type: "validation_passed", payload: { stepId: "review" } },
      ]),
    ).toBe("review");
  });
});
