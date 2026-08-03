import { describe, expect, it } from "vitest";
import {
  studioPlanSchema,
  validateStudioPlanSafety,
} from "@/lib/explain/studio-schema";

function basePlan() {
  return {
    schemaVersion: 1,
    problemKind: "calculation",
    title: "计算网络传输耗时",
    normalizedQuestion: "计算 10MB 数据在 100Mbps 链路上的理论传输耗时。",
    missingInformation: [],
    concepts: ["带宽", "单位换算"],
    hints: ["先统一单位", "把字节换算为比特", "使用时间=数据量/速率"],
    relatedKpIds: [],
    confidence: "high",
    offTopic: false,
    steps: [
      {
        id: "understand",
        type: "explanation",
        title: "先统一单位",
        markdown: "带宽使用 bit/s，数据量需要从 Byte 换算为 bit。",
      },
      {
        id: "calculate",
        type: "calculation",
        title: "列出计算链",
        expression: "10 * 8 / 100",
        items: [
          { label: "数据量", value: "10MB = 80Mb" },
          { label: "理论耗时", value: "80Mb / 100Mbps" },
        ],
      },
      {
        id: "check",
        type: "checkpoint",
        title: "检查单位",
        prompt: "为什么不能直接用 10 除以 100？",
      },
      {
        id: "review",
        type: "review",
        title: "回顾",
        prompts: ["本题最容易漏掉哪一步单位换算？"],
      },
    ],
  };
}

describe("studioPlanSchema", () => {
  it("accepts a computer-science calculation workflow without code steps", () => {
    const parsed = studioPlanSchema.parse(basePlan());

    expect(parsed.problemKind).toBe("calculation");
    expect(parsed.steps.some((step) => step.type === "codeRunner")).toBe(false);
  });

  it("rejects step types outside the fixed registry", () => {
    const plan = basePlan();
    plan.steps.push({
      id: "unsafe",
      type: "generatedHtml",
      title: "自由网页",
    } as never);

    expect(() => studioPlanSchema.parse(plan)).toThrow();
  });

  it("caps algorithm traces at 200 frames", () => {
    const plan = basePlan();
    plan.steps.splice(1, 0, {
      id: "trace",
      type: "algorithmTrace",
      title: "状态变化",
      structures: ["array"],
      frames: Array.from({ length: 201 }, (_, index) => ({
        index,
        caption: `第 ${index + 1} 步`,
        variables: { index },
        structures: [],
      })),
    } as never);

    expect(() => studioPlanSchema.parse(plan)).toThrow();
  });

  it("enforces workflow ordering, unique ids, and problem-kind capabilities", () => {
    const duplicate = basePlan();
    duplicate.steps[1].id = "understand";
    expect(() => studioPlanSchema.parse(duplicate)).toThrow(/id/i);

    const noReview = basePlan();
    noReview.steps.pop();
    expect(() => studioPlanSchema.parse(noReview)).toThrow(/review/i);

    const noCheckpoint = basePlan();
    noCheckpoint.steps = noCheckpoint.steps.filter(
      (step) => step.type !== "checkpoint",
    );
    expect(() => studioPlanSchema.parse(noCheckpoint)).toThrow(/checkpoint/i);

    const codeInCalculation = basePlan();
    codeInCalculation.steps.splice(-1, 0, {
      id: "run",
      type: "codeRunner",
      title: "不应出现",
      description: "运行",
      starterCode: "def solve():\n    pass",
      testCases: [{ id: "a", input: "print(solve())", expected: "1" }],
    } as never);
    expect(() => studioPlanSchema.parse(codeInCalculation)).toThrow(/code/i);
  });

  it("rejects a complete implementation disguised as starter code", () => {
    const plan = basePlan();
    plan.problemKind = "programming";
    plan.steps.splice(-1, 0, {
      id: "run",
      type: "codeRunner",
      title: "运行",
      description: "实现",
      starterCode: "def solve():\n    return 42",
      testCases: [{ id: "a", input: "print(solve())", expected: "42" }],
    } as never);

    expect(() => studioPlanSchema.parse(plan)).toThrow(/starter/i);
  });

  it("rejects answer leakage and executable starter code during safety validation", () => {
    const leakedCalculation = basePlan();
    leakedCalculation.steps[1] = {
      id: "calculate",
      type: "calculation",
      title: "列出计算链",
      expression: "10 * 8 / 100",
      items: [
        { label: "最终答案", value: "0.8 秒" },
        { label: "结论", value: "答案为 0.8 秒" },
      ],
    };
    expect(() =>
      validateStudioPlanSafety(
        studioPlanSchema.parse(leakedCalculation),
        new Set(),
      ),
    ).toThrow(/答案|泄露/);

    const executableStarter = basePlan();
    executableStarter.problemKind = "programming";
    executableStarter.steps.splice(-1, 0, {
      id: "run",
      type: "codeRunner",
      title: "运行",
      description: "实现",
      starterCode: "print('hello')",
      testCases: [{ id: "a", input: "print(solve())", expected: "42" }],
    } as never);
    expect(() =>
      validateStudioPlanSafety(
        studioPlanSchema.parse(executableStarter),
        new Set(),
      ),
    ).toThrow(/starter|代码/);

    const leakedQuestion = basePlan();
    leakedQuestion.normalizedQuestion = "答案为 0.8 秒的网络传输题。";
    expect(() =>
      validateStudioPlanSafety(studioPlanSchema.parse(leakedQuestion)),
    ).toThrow(/答案|泄露/);

    const leakedHint = basePlan();
    leakedHint.hints = ["先统一单位", "答案为 0.8 秒", "再回顾公式"];
    expect(() =>
      validateStudioPlanSafety(studioPlanSchema.parse(leakedHint)),
    ).toThrow(/答案|泄露/);
  });
});
