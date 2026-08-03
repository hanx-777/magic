import { describe, expect, it } from "vitest";
import type { PublicStudioStep } from "@/lib/explain/studio-schema";
import {
  SOLUTION_VIEW_ID,
  studioWorkspaceNavigationItems,
  restoredStudioWorkspaceViewId,
} from "@/components/explain/StudioWorkspace";

const steps = [
  {
    id: "understand",
    type: "explanation",
    title: "先确认题意",
    markdown: "读题",
  },
  {
    id: "check",
    type: "checkpoint",
    title: "写下下一步",
    prompt: "下一步是什么？",
  },
  {
    id: "review",
    type: "review",
    title: "回顾",
    prompts: ["迁移方法"],
  },
] satisfies PublicStudioStep[];

describe("studio workspace solution navigation", () => {
  it("does not add the solution view before a solution exists", () => {
    expect(studioWorkspaceNavigationItems(steps, false)).toEqual([
      { kind: "step", step: steps[0], index: 0 },
      { kind: "step", step: steps[1], index: 1 },
      { kind: "step", step: steps[2], index: 2 },
    ]);
  });

  it("appends the solution view after the planned learning steps", () => {
    expect(studioWorkspaceNavigationItems(steps, true)).toEqual([
      { kind: "step", step: steps[0], index: 0 },
      { kind: "step", step: steps[1], index: 1 },
      { kind: "step", step: steps[2], index: 2 },
      { kind: "solution", id: SOLUTION_VIEW_ID, label: "完整解答" },
    ]);
  });

  it("only restores the reserved solution id after a solution exists", () => {
    expect(restoredStudioWorkspaceViewId(steps, SOLUTION_VIEW_ID, false)).toBe(
      "understand",
    );
    expect(restoredStudioWorkspaceViewId(steps, SOLUTION_VIEW_ID, true)).toBe(
      SOLUTION_VIEW_ID,
    );
  });

  it("restores normal step ids without changing the completed step count", () => {
    const items = studioWorkspaceNavigationItems(steps, true);

    expect(restoredStudioWorkspaceViewId(steps, "check", true)).toBe("check");
    expect(items.filter((item) => item.kind === "step")).toHaveLength(
      steps.length,
    );
  });
});
