import { z } from "zod";

export const problemKindSchema = z.enum([
  "programming",
  "algorithm",
  "calculation",
  "concept",
  "mixed",
]);

export const explainSessionStatusSchema = z.enum([
  "pending",
  "analyzing",
  "ready",
  "failed",
  "completed",
]);

const stepBase = {
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(120),
};

const explanationStepSchema = z.object({
  ...stepBase,
  type: z.literal("explanation"),
  markdown: z.string().min(1).max(12000),
});

const checkpointStepSchema = z.object({
  ...stepBase,
  type: z.literal("checkpoint"),
  prompt: z.string().min(1).max(1000),
  options: z.array(z.string().min(1).max(300)).min(2).max(6).optional(),
});

const calculationStepSchema = z.object({
  ...stepBase,
  type: z.literal("calculation"),
  expression: z.string().min(1).max(1000),
  items: z
    .array(
      z.object({
        label: z.string().min(1).max(120),
        value: z.string().min(1).max(1000),
      }),
    )
    .min(1)
    .max(12),
});

const traceStructureSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(["array", "stack", "queue", "linkedList", "pointer", "generic"]),
  label: z.string().min(1).max(120),
  values: z.array(z.unknown()).max(100),
  activeIndices: z.array(z.number().int().nonnegative()).max(20).optional(),
});

export const traceFrameSchema = z.object({
  index: z.number().int().nonnegative(),
  line: z.number().int().positive().optional(),
  caption: z.string().min(1).max(1000),
  variables: z.record(z.string(), z.unknown()),
  structures: z.array(traceStructureSchema).max(12),
  callStack: z
    .array(
      z.object({
        function: z.string().min(1).max(160),
        line: z.number().int().positive(),
      }),
    )
    .max(20)
    .optional(),
  stdout: z.string().max(65536).optional(),
});

const algorithmTraceStepSchema = z.object({
  ...stepBase,
  type: z.literal("algorithmTrace"),
  structures: z
    .array(
      z.enum(["array", "stack", "queue", "linkedList", "pointer", "generic"]),
    )
    .min(1)
    .max(6),
  frames: z.array(traceFrameSchema).min(1).max(200),
});

const codeTraceStepSchema = z.object({
  ...stepBase,
  type: z.literal("codeTrace"),
  sampleInput: z.string().max(4000),
  focus: z.string().min(1).max(500),
});

const codeRunnerStepSchema = z.object({
  ...stepBase,
  type: z.literal("codeRunner"),
  description: z.string().min(1).max(4000),
  starterCode: z.string().max(50000),
  testCases: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        input: z.string().max(8000),
        expected: z.string().max(8000),
        description: z.string().max(500).optional(),
        isHidden: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(12),
});

const reviewStepSchema = z.object({
  ...stepBase,
  type: z.literal("review"),
  prompts: z.array(z.string().min(1).max(500)).min(1).max(5),
});

export const studioStepSchema = z.discriminatedUnion("type", [
  explanationStepSchema,
  checkpointStepSchema,
  calculationStepSchema,
  algorithmTraceStepSchema,
  codeTraceStepSchema,
  codeRunnerStepSchema,
  reviewStepSchema,
]);

export const studioPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    problemKind: problemKindSchema,
    title: z.string().min(1).max(200),
    normalizedQuestion: z.string().min(1).max(8000),
    missingInformation: z.array(z.string().min(1).max(500)).max(8),
    concepts: z.array(z.string().min(1).max(80)).max(8),
    hints: z.tuple([
      z.string().min(1).max(1000),
      z.string().min(1).max(1000),
      z.string().min(1).max(1600),
    ]),
    relatedKpIds: z.array(z.string().min(1).max(120)).max(3),
    confidence: z.enum(["high", "medium", "low"]),
    offTopic: z.boolean(),
    steps: z.array(studioStepSchema).min(1).max(12),
  })
  .superRefine((plan, ctx) => {
    const stepIds = new Set<string>();
    plan.steps.forEach((step, index) => {
      if (stepIds.has(step.id)) {
        ctx.addIssue({
          code: "custom",
          message: "step id must be unique",
          path: ["steps", index, "id"],
        });
      }
      stepIds.add(step.id);
      if (step.type === "codeRunner") {
        const testIds = new Set<string>();
        step.testCases.forEach((testCase, testIndex) => {
          if (testIds.has(testCase.id)) {
            ctx.addIssue({
              code: "custom",
              message: "test id must be unique",
              path: ["steps", index, "testCases", testIndex, "id"],
            });
          }
          testIds.add(testCase.id);
        });
        if (
          /\bdef\s+\w+\s*\(/.test(step.starterCode) &&
          !/(\bpass\b|todo|notimplemented|your code|请补充|请实现)/i.test(
            step.starterCode,
          )
        ) {
          ctx.addIssue({
            code: "custom",
            message: "starter code must not contain a complete implementation",
            path: ["steps", index, "starterCode"],
          });
        }
      }
    });
    if (plan.steps.at(-1)?.type !== "review") {
      ctx.addIssue({
        code: "custom",
        message: "last step must be review",
        path: ["steps"],
      });
    }
    if (!plan.steps.some((step) => step.type === "checkpoint")) {
      ctx.addIssue({
        code: "custom",
        message: "workflow must contain a checkpoint",
        path: ["steps"],
      });
    }
    if (
      plan.problemKind === "programming" &&
      !plan.steps.some((step) => step.type === "codeRunner")
    ) {
      ctx.addIssue({
        code: "custom",
        message: "programming workflow must contain a codeRunner",
        path: ["steps"],
      });
    }
    if (
      (plan.problemKind === "calculation" || plan.problemKind === "concept") &&
      plan.steps.some(
        (step) => step.type === "codeRunner" || step.type === "codeTrace",
      )
    ) {
      ctx.addIssue({
        code: "custom",
        message: `${plan.problemKind} workflow must not contain code steps`,
        path: ["steps"],
      });
    }
    if (
      plan.problemKind === "concept" &&
      plan.steps.some((step) => step.type === "algorithmTrace")
    ) {
      ctx.addIssue({
        code: "custom",
        message: "concept workflow must not contain algorithm animation",
        path: ["steps"],
      });
    }
  });

export type ProblemKind = z.infer<typeof problemKindSchema>;
export type ExplainSessionStatus = z.infer<typeof explainSessionStatusSchema>;
export type TraceFrame = z.infer<typeof traceFrameSchema>;
export type StudioStep = z.infer<typeof studioStepSchema>;
export type StudioPlanInternal = z.infer<typeof studioPlanSchema>;
export type StudioPlan = StudioPlanInternal;
export type PublicStudioStep = StudioStep extends infer Step
  ? Step extends { type: "codeRunner"; testCases: infer Tests }
    ? Omit<Step, "testCases"> & {
        testCases: Tests extends Array<infer Test>
          ? Array<Omit<Test, "isHidden"> & { isHidden: false }>
          : never;
      }
    : Step
  : never;
export type StudioPlanPublic = Omit<StudioPlanInternal, "hints" | "steps"> & {
  hintCount: number;
  revealedHints: string[];
  steps: PublicStudioStep[];
};

const ANSWER_LEAK_RE =
  /(最终答案|答案为|所以结果|因此结果|结论是|结果为|answer\s*is|final\s+answer)/i;
const PLACEHOLDER_RE =
  /(\bpass\b|todo|notimplemented|your code|请补充|请实现|在这里|补全|待实现|\.{3})/i;
const EXECUTABLE_STARTER_RE =
  /(^|\n)\s*(print\s*\(|return\b|lambda\b|for\s+.+\s+in\s+.+:|while\s+.+:|if\s+.+:|[A-Za-z_]\w*\s*=)/;

export class StudioPlanSafetyError extends Error {
  constructor(
    message: string,
    public readonly path: Array<string | number> = [],
  ) {
    super(message);
    this.name = "StudioPlanSafetyError";
  }
}

function assertNoLeakyText(
  value: unknown,
  path: Array<string | number>,
  privateReferences: Set<string>,
): void {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (ANSWER_LEAK_RE.test(trimmed)) {
      throw new StudioPlanSafetyError("初始讲解不能包含最终答案", path);
    }
    for (const reference of privateReferences) {
      const normalized = reference.trim();
      if (normalized && normalized.length >= 2 && trimmed.includes(normalized)) {
        throw new StudioPlanSafetyError("公开文本与私有参考答案直接重合", path);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertNoLeakyText(item, [...path, index], privateReferences),
    );
    return;
  }
  if (value && typeof value === "object") {
    Object.entries(value as Record<string, unknown>).forEach(([key, item]) =>
      assertNoLeakyText(item, [...path, key], privateReferences),
    );
  }
}

export function validateStudioPlanSafety(
  plan: StudioPlanInternal,
  privateReferences: Set<string> = new Set(),
): StudioPlanInternal {
  plan.steps.forEach((step, index) => {
    if (step.type !== "codeRunner") return;
    if (!PLACEHOLDER_RE.test(step.starterCode)) {
      throw new StudioPlanSafetyError(
        "starter code must contain an explicit placeholder",
        ["steps", index, "starterCode"],
      );
    }
    if (EXECUTABLE_STARTER_RE.test(step.starterCode)) {
      throw new StudioPlanSafetyError(
        "starter code must not contain executable implementation code",
        ["steps", index, "starterCode"],
      );
    }
  });
  assertNoLeakyText(
    {
      title: plan.title,
      normalizedQuestion: plan.normalizedQuestion,
      missingInformation: plan.missingInformation,
      concepts: plan.concepts,
      hints: plan.hints,
      steps: plan.steps.map((step) =>
        step.type === "codeRunner" ? { ...step, testCases: [] } : step,
      ),
    },
    [],
    privateReferences,
  );
  return plan;
}

export const studioWorkspaceStateSchema = z.object({
  activeStepId: z.string().min(1).max(80).nullable(),
  code: z.string().max(50000),
  answers: z.record(z.string().max(80), z.string().max(2000)),
  latestRun: z
    .object({
      verdict: z.enum(["AC", "WA", "RE", "TLE"]),
      totalMs: z.number().nonnegative().max(300000),
      cases: z
        .array(
          z.object({
            caseId: z.string().max(80),
            description: z.string().max(500).optional(),
            verdict: z.enum(["AC", "WA", "RE", "TLE"]),
            actualOutput: z.string().max(2000).optional(),
            expectedOutput: z.string().max(2000),
            errorMessage: z.string().max(2000).optional(),
            errorType: z.string().max(120).optional(),
            isHidden: z.boolean(),
          }),
        )
        .max(12),
    })
    .nullable(),
});

export type StudioWorkspaceState = z.infer<typeof studioWorkspaceStateSchema>;

export const learningEventTypeSchema = z.enum([
  "checkpoint_completed",
  "hint_revealed",
  "code_run",
  "validation_passed",
  "trace_completed",
  "solution_revealed",
]);

export type LearningEventType = z.infer<typeof learningEventTypeSchema>;
