import { describe, expect, it } from "vitest";
import {
  askHrefForKnowledgePoint,
  knowledgePointModuleLabels,
} from "@/components/knowledge/KnowledgePointPage";
import { moduleProgressText } from "@/components/knowledge/ModuleSwitcher";
import type { KnowledgePoint } from "@/lib/kp/types";

const baseKp: KnowledgePoint = {
  schemaVersion: 1,
  id: "stack-queue",
  title: "两个栈实现队列",
  module: "数据结构",
  difficulty: 2,
  prerequisites: [],
  status: "published",
  studentLecture: { scenes: [] },
  teacherLecture: { scenes: [] },
  explanation: [],
  conceptCheck: [],
  exercise: {
    type: "code",
    language: "python",
    description: "实现队列",
    starterCode: "",
    testCases: [],
    hints: [],
    solution: "",
  },
  teacherNotes: { misconceptions: [], suggestions: [] },
};

describe("KnowledgePointPage module structure", () => {
  it("does not add the self-ask CTA as a fourth learning module", () => {
    const kp = {
      ...baseKp,
      conceptCheck: [
        {
          id: "q1",
          type: "single",
          question: "队列是什么？",
          options: [
            { value: "A", label: "先进先出" },
            { value: "B", label: "后进先出" },
          ],
          answer: ["A"],
        },
      ],
    } satisfies KnowledgePoint;

    expect(knowledgePointModuleLabels(kp)).toEqual([
      "讲解",
      "概念检查",
      "编程练习",
    ]);
  });

  it("keeps the ask entry tied to the current knowledge point", () => {
    expect(askHrefForKnowledgePoint("stack queue/中文")).toBe(
      "/learn/ask?kpId=stack%20queue%2F%E4%B8%AD%E6%96%87",
    );
  });

  it("puts the execution flow before lecture when a visual exists", () => {
    const kp = {
      ...baseKp,
      conceptCheck: [
        {
          id: "q1",
          type: "single" as const,
          question: "队列是什么？",
          options: [
            { value: "A", label: "先进先出" },
            { value: "B", label: "后进先出" },
          ],
          answer: ["A"],
        },
      ],
      visual: {
        type: "diagram" as const,
        diagramType: "flowchart" as const,
        description: "执行流程",
        nodes: [{ id: "start", label: "开始", type: "start" as const }],
        edges: [],
      },
    } satisfies KnowledgePoint;

    expect(knowledgePointModuleLabels(kp)).toEqual([
      "流程拆解",
      "讲解",
      "概念检查",
      "编程练习",
    ]);
  });

  it("names module progress separately from lecture pages", () => {
    expect(moduleProgressText(0, 3, "讲解")).toBe("模块 1/3 · 讲解");
    expect(moduleProgressText(0, 4, "流程拆解")).toBe("模块 1/4 · 流程拆解");
  });
});
