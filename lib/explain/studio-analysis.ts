import fs from "fs";
import { callLLM } from "@/lib/ai/llm";
import type { ThinkingConfig } from "@/lib/types/provider";
import { extractJson } from "@/lib/ai/extract-json";
import { listPublishedKnowledgePoints } from "@/lib/kp/store";
import { buildPrompt } from "@/lib/prompts";
import { evidenceBundleToPromptJson } from "@/lib/knowledge-base/evidence";
import { createRetrievedEvidenceBundle } from "@/lib/knowledge-base/store";
import { resolveModel } from "@/lib/server/resolve-model";
import {
  studioPlanSchema,
  validateStudioPlanSafety,
  type StudioPlan,
} from "./studio-schema";
import { getOwnedExplainAttachment } from "./attachments";
import {
  beginStudioAnalysis,
  failStudioAnalysis,
  finishStudioAnalysis,
  getStudioSession,
  markStudioAnalyzing,
  saveStudioArtifactIfCurrent,
} from "./studio-store";

export interface StudioModelParams {
  modelString?: string;
  apiKey?: string;
  baseUrl?: string;
  providerType?: string;
  thinkingConfig?: ThinkingConfig;
}

export class VisionModelRequiredError extends Error {
  constructor() {
    super("当前模型不支持视觉输入，请切换视觉模型或补充题目文字");
    this.name = "VisionModelRequiredError";
  }
}

function normalizePlan(plan: StudioPlan, knownIds: Set<string>): StudioPlan {
  return validateStudioPlanSafety({
    ...plan,
    relatedKpIds: plan.relatedKpIds.filter((id) => knownIds.has(id)),
    steps: plan.steps.map((step) =>
      step.type === "codeRunner"
        ? {
            ...step,
            testCases: step.testCases.map((testCase) => ({
              ...testCase,
              isHidden: false,
            })),
          }
        : step,
    ),
  });
}

function parsePlan(text: string, knownIds: Set<string>): StudioPlan {
  return normalizePlan(studioPlanSchema.parse(extractJson(text)), knownIds);
}

function planRetryValidator(
  knownIds: Set<string>,
): (text: string) => true | string {
  return (text) => {
    try {
      parsePlan(text, knownIds);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `工作流 JSON 未通过校验：${message}。请重新输出完整严格 JSON，只使用允许的步骤类型。`;
    }
  };
}

function safeFallbackPlan(session: {
  question: string;
  kpId: string | null;
}): StudioPlan {
  const question = session.question.trim() || "题目截图";
  return {
    schemaVersion: 1,
    problemKind: "concept",
    title: "重新整理题意",
    normalizedQuestion: question.slice(0, 8000),
    missingInformation: [],
    concepts: ["题意拆解"],
    hints: [
      "先圈出题目要求你判断或求解的对象。",
      "再把已知条件逐条写成变量、定义或约束。",
      "最后只写下一步推理，不急着看完整解法。",
    ],
    relatedKpIds: session.kpId ? [session.kpId] : [],
    confidence: "low",
    offTopic: false,
    steps: [
      {
        id: "restate",
        type: "explanation",
        title: "先确认题意",
        markdown:
          "这道题需要先把题目目标、已知条件和限制分开。当前自动编排结果没有通过安全校验，因此这里保留一个最小学习路径，帮助你继续推进。",
      },
      {
        id: "checkpoint",
        type: "checkpoint",
        title: "写下下一步",
        prompt: "不写完整解法，只写你认为下一步应该检查的概念、公式或状态。",
      },
      {
        id: "review",
        type: "review",
        title: "回顾",
        prompts: ["这次卡住主要是题意、概念、计算还是实现细节？"],
      },
    ],
  };
}

export async function runStudioAnalysis(input: {
  requestId: string;
  generation?: number;
  modelParams: StudioModelParams;
}): Promise<StudioPlan> {
  const generation = input.generation ?? beginStudioAnalysis(input.requestId);
  if (!markStudioAnalyzing(input.requestId, generation)) {
    throw new Error("Studio analysis generation is stale");
  }
  const session = getStudioSession(input.requestId);
  if (!session) throw new Error("Studio session not found");

  try {
    const published = await listPublishedKnowledgePoints();
    const knownIds = new Set(published.map((kp) => kp.id));
    const publishedList =
      published
        .slice(0, 60)
        .map((kp) => `- ${kp.id}: ${kp.title}`)
        .join("\n") || "（暂无）";
    const intake =
      session.artifacts.intake &&
      typeof session.artifacts.intake === "object" &&
      !Array.isArray(session.artifacts.intake)
        ? (session.artifacts.intake as Record<string, unknown>)
        : {};
    const supplements = Array.isArray(intake.supplements)
      ? intake.supplements.filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    const evidenceBundle = createRetrievedEvidenceBundle(undefined, {
      purpose: "exercise_explain",
      query: [
        session.question,
        session.myAttempt ?? "",
        session.initialCode ?? "",
        supplements.join("\n\n"),
      ]
        .filter(Boolean)
        .join("\n"),
      topK: 5,
    });
    const prompt = buildPrompt("exercise-studio", {
      question: session.question,
      myAttempt: session.myAttempt ?? "",
      initialCode: session.initialCode ?? "",
      supplements: supplements.join("\n\n"),
      publishedList,
      evidenceBundle: evidenceBundleToPromptJson(evidenceBundle),
    });
    if (!prompt) throw new Error("讲题工作流提示词加载失败");

    const resolved = await resolveModel({
      ...input.modelParams,
      stage: "exercise-studio",
    });
    const attachment = session.attachmentId
      ? getOwnedExplainAttachment(session.attachmentId, session.studentId)
      : null;
    if (session.attachmentId && !attachment)
      throw new Error("题目截图不存在或已过期");
    if (attachment && !resolved.modelInfo?.capabilities?.vision) {
      const error = new VisionModelRequiredError();
      saveStudioArtifactIfCurrent(session.id, generation, "intake", {
        ...intake,
        errorCode: "VISION_MODEL_REQUIRED",
        message: error.message,
      });
      throw error;
    }

    const common = {
      model: resolved.model,
      system: prompt.system,
      maxOutputTokens: 7000,
    };
    const retry = { retries: 1, validate: planRetryValidator(knownIds) };
    const result = attachment
      ? await callLLM(
          {
            ...common,
            messages: [
              {
                role: "user" as const,
                content: [
                  { type: "text" as const, text: prompt.user },
                  {
                    type: "image" as const,
                    image: fs.readFileSync(attachment.filePath),
                    mediaType: attachment.mimeType,
                  },
                ],
              },
            ],
          },
          "exercise-studio",
          retry,
          resolved.thinkingConfig,
        )
      : await callLLM(
          { ...common, prompt: prompt.user },
          "exercise-studio",
          retry,
          resolved.thinkingConfig,
        );
    let plan: StudioPlan;
    try {
      plan = parsePlan(result.text, knownIds);
    } catch (error) {
      saveStudioArtifactIfCurrent(session.id, generation, "intake", {
        ...intake,
        errorCode: "STUDIO_PLAN_SAFETY_FALLBACK",
        message:
          error instanceof Error
            ? `模型工作流未通过安全校验，已切换到基础学习路径：${error.message}`
            : "模型工作流未通过安全校验，已切换到基础学习路径",
      });
      plan = safeFallbackPlan(session);
    }
    finishStudioAnalysis(session.id, generation, plan);
    return plan;
  } catch (error) {
    failStudioAnalysis(session.id, generation);
    throw error;
  }
}
