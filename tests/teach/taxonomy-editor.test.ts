import { describe, expect, it } from "vitest";
import { summarizeRootConceptSelections } from "@/components/teach/KnowledgeTaxonomyEditor";
import { KNOWLEDGE_CONCEPT_SEED } from "@/lib/knowledge/seed";

describe("KnowledgeTaxonomyEditor helpers", () => {
  it("keeps unknown or archived root concept ids visible so teachers can remove them", () => {
    expect(
      summarizeRootConceptSelections(
        ["two-stack-queue", "archived-or-unknown"],
        KNOWLEDGE_CONCEPT_SEED,
      ),
    ).toEqual([
      {
        id: "two-stack-queue",
        title: "两个栈实现队列",
        unavailable: false,
      },
      {
        id: "archived-or-unknown",
        title: "archived-or-unknown",
        unavailable: true,
      },
    ]);
  });
});
