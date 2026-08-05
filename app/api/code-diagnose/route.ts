import { NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { llmApiError } from "@/lib/server/llm-error-response";
import { resolveModelFromRequest } from "@/lib/server/resolve-model";
import { callLLM } from "@/lib/ai/llm";
import { zodRetryValidate } from "@/lib/ai/schema-retry";
import { buildPrompt } from "@/lib/prompts";
import {
  evidenceBundleToPromptJson,
  validateEvidenceCitations,
  sanitizeInvalidEvidenceCitations,
} from "@/lib/knowledge-base/evidence";
import {
  createEvidenceBundle,
  getEvidenceBundle,
  retrieveKnowledge,
} from "@/lib/knowledge-base/store";
import { attachCodeSubmissionEvidenceBundle } from "@/lib/progress/store";
import { getPublishedKnowledgePoint, listPublishedKnowledgePoints } from "@/lib/kp/store";
import { getLatestAttributionForSubmission, createErrorAttribution, toPublicErrorAttribution } from "@/lib/personalization/store";
import { buildInsight, getStoredCodeInsight } from "@/lib/personalization/submission-pipeline";
import { ATTRIBUTION_CONFIDENCE_THRESHOLD, NEXT_LEARNING_ACTION_TYPES, type ExecutionSnapshot, type ExecutionCaseFactInput } from "@/lib/personalization/types";
import type { EvidenceLabel } from "@/lib/knowledge-base/types";

const log = createLogger("CodeDiagnose");

interface FailingCase {
  description?: string;
  verdict: string;
  expectedOutput: string;
  actualOutput?: string;
  errorMessage?: string;
  errorType?: string;
}

function formatFailingCases(cases: FailingCase[]): string {
  return cases
    .map((c, i) => {
      const lines = [
        `用例 ${i + 1}${c.description ? `（${c.description}）` : ""}：${c.verdict}`,
      ];
      lines.push(`  期望输出: ${JSON.stringify(c.expectedOutput)}`);
      if (c.actualOutput !== undefined)
        lines.push(`  实际输出: ${JSON.stringify(c.actualOutput)}`);
      if (c.errorMessage)
        lines.push(
          `  错误信息: ${c.errorType ? `${c.errorType}: ` : ""}${c.errorMessage}`,
        );
      return lines.join("\n");
    })
    .join("\n\n");
}

function parseDiagnosisJson(raw: string): unknown {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/, "")
    .replace(/```\s*$/, "");
  return JSON.parse(trimmed);
}

const attributionSchema = z.object({
  primaryErrorCode: z.string().min(1),
  primaryConceptId: z.string().min(1),
  secondaryConceptIds: z.array(z.string()).max(3),
  confidence: z.number().min(0).max(1),
  evidenceReferences: z.array(z.string().regex(/^[SE]\d+$/)).min(1),
  studentExplanation: z.string().min(1).max(2000),
  recommendedActionType: z.enum(NEXT_LEARNING_ACTION_TYPES),
});

function storedSnapshot(
  kp: Awaited<ReturnType<typeof getPublishedKnowledgePoint>>,
  raw: string | null,
) {
  if (!kp || !raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const cases = (parsed as { cases?: unknown }).cases;
  if (!Array.isArray(cases)) return null;
  const rawById = new Map(
    cases
      .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
      .map((item) => [item.caseId, item]),
  );
  return {
    verdict: (parsed as { verdict?: "AC" | "WA" | "RE" | "TLE" }).verdict ?? "WA",
    cases: kp.exercise.testCases.map((testCase) => {
      const item = rawById.get(testCase.id) ?? {};
      const verdict: ExecutionCaseFactInput["verdict"] = item.verdict === "AC" || item.verdict === "WA" || item.verdict === "RE" || item.verdict === "TLE" ? item.verdict : "RE";
      return {
        caseId: testCase.id,
        description: testCase.description,
        verdict,
        expectedOutput: testCase.expected,
        ...(testCase.isHidden ? {} : { actualOutput: typeof item.actualOutput === "string" ? item.actualOutput : undefined }),
        ...(testCase.isHidden ? {} : { errorMessage: typeof item.errorMessage === "string" ? item.errorMessage : undefined }),
        ...(testCase.isHidden ? {} : { errorType: typeof item.errorType === "string" ? item.errorType : undefined }),
        isHidden: testCase.isHidden === true,
      };
    }),
  } satisfies ExecutionSnapshot;
}

async function handleSubmissionDiagnosis(req: NextRequest, body: Record<string, unknown>) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");
  if (typeof body.submissionId !== "string" || !body.submissionId)
    return apiError("MISSING_REQUIRED_FIELD", 400, "submissionId 缺失");

  const db = getDb();
  const submission = db
    .prepare("SELECT * FROM code_submissions WHERE id = ?")
    .get(body.submissionId) as
    | {
        id: string;
        student_id: string;
        kp_id: string;
        code: string;
        verdict: string;
        report: string | null;
        evidence_bundle_id: string | null;
      }
    | undefined;
  if (!submission || (session.role === "student" && submission.student_id !== session.sub))
    return apiError("INVALID_REQUEST", 404, "提交不存在");
  if (session.role !== "student" && session.role !== "teacher")
    return apiError("INVALID_REQUEST", 403, "无权查看该提交");

  const kp = await getPublishedKnowledgePoint(submission.kp_id);
  if (!kp) return apiError("INVALID_REQUEST", 404, "知识点不存在或未发布");
  const snapshot = storedSnapshot(kp, submission.report);
  if (!snapshot) return apiError("INVALID_REQUEST", 400, "该提交没有可用的公开判题报告");

  const existing = getLatestAttributionForSubmission(submission.id, db);
  const storedInsight = getStoredCodeInsight(submission.id, db);
  if (existing && (existing.status === "active" || existing.confidence >= ATTRIBUTION_CONFIDENCE_THRESHOLD))
    return apiSuccess({ insight: storedInsight, attribution: toPublicErrorAttribution(existing), retried: false });

  const bundleId = existing?.evidenceBundleId ?? submission.evidence_bundle_id;
  const bundle = bundleId
    ? getEvidenceBundle(db, bundleId)
    : null;
  const evidence =
    bundle ??
    createEvidenceBundle(db, {
      purpose: "code_diagnosis",
      query: `${kp.title} ${kp.exercise.description}`,
      sources: retrieveKnowledge(db, {
        query: `${kp.title} ${kp.exercise.description}`,
        conceptIds: kp.exercise.assessmentTags?.map((tag) => tag.conceptId),
        topK: 5,
      }),
      executions: snapshot.cases.map((testCase) => ({
        summary: `公开用例 ${testCase.caseId}：${testCase.verdict}`,
        payload: {
          caseId: testCase.caseId,
          verdict: testCase.verdict,
          ...(testCase.actualOutput !== undefined
            ? { actualOutput: testCase.actualOutput }
            : {}),
        },
      })),
    });
  if (!bundle) attachCodeSubmissionEvidenceBundle(submission.id, evidence.id, db);

  const errorCandidates = db
    .prepare("SELECT id, title FROM error_taxonomy WHERE status = 'published' ORDER BY id")
    .all() as Array<{ id: string; title: string }>;
  const conceptIds = [...new Set([
    ...(kp.conceptIds ?? []),
    ...(kp.exercise.assessmentTags ?? []).map((tag) => tag.conceptId),
  ])];
  const conceptCandidates = conceptIds.map((id) => {
    const concept = db.prepare("SELECT id, title FROM knowledge_concepts WHERE id = ? AND status = 'published'").get(id) as { id: string; title: string } | undefined;
    return concept;
  }).filter((item): item is { id: string; title: string } => !!item);
  const allowedLabels = [...evidence.sources.map((item) => item.label), ...evidence.executions.map((item) => item.label)];
  const prompt = [
    "请只输出严格 JSON，不要 Markdown。你是代码错因归因助手。",
    "只能从候选错误、候选知识点和 allowedLabels 中选择，不得创造任何 ID。evidenceReferences 至少包含一个执行证据 E 标签。",
    "客户端执行结果是本地证据，不是正式判题。",
    JSON.stringify({
      code: submission.code,
      verdict: submission.verdict,
      execution: evidenceBundleToPromptJson(evidence),
      errorCandidates,
      conceptCandidates,
      allowedLabels,
    }),
  ].join("\n\n");
  const system = "返回字段：primaryErrorCode、primaryConceptId、secondaryConceptIds、confidence、evidenceReferences、studentExplanation、recommendedActionType。";

  let languageModel;
  try {
    languageModel = (await resolveModelFromRequest(req, body, "code-diagnose")).model;
  } catch {
    return apiSuccess({ insight: storedInsight, attribution: toPublicErrorAttribution(existing), retried: false });
  }

  const validateOutput = (text: string): true | string => {
    const base = zodRetryValidate(attributionSchema)(text);
    if (base !== true) return base;
    const parsed = attributionSchema.parse(parseDiagnosisJson(text));
    const errorIds = new Set(errorCandidates.map((item) => item.id));
    const conceptSet = new Set(conceptCandidates.map((item) => item.id));
    if (!errorIds.has(parsed.primaryErrorCode) || !conceptSet.has(parsed.primaryConceptId) || parsed.secondaryConceptIds.some((id) => !conceptSet.has(id)))
      return "错误类型或知识点 ID 不在候选集合中，请重新选择。";
    const citation = validateEvidenceCitations(evidence, parsed);
    if (!citation.valid || !parsed.evidenceReferences.some((label) => label.startsWith("E")))
      return "证据引用必须属于当前证据包，且至少包含一个执行证据 E 标签。";
    return true;
  };

  try {
    const result = await callLLM({ model: languageModel, system, prompt, maxOutputTokens: 1800 }, "code-attribution", { retries: 1, validate: validateOutput }, { mode: "disabled", enabled: false });
    const parsed = attributionSchema.safeParse(parseDiagnosisJson(result.text));
    if (!parsed.success || validateOutput(result.text) !== true)
      return apiSuccess({ insight: storedInsight, attribution: toPublicErrorAttribution(existing), retried: true, degraded: true });
    const points = await listPublishedKnowledgePoints();
    const { attribution, refreshed } = db.transaction(() => {
      const attribution = createErrorAttribution({
        studentId: submission.student_id,
        submissionId: submission.id,
        errorCode: parsed.data.primaryErrorCode,
        conceptId: parsed.data.primaryConceptId,
        confidence: parsed.data.confidence,
        secondaryConceptIds: parsed.data.secondaryConceptIds,
        evidence: { source: "llm", explanation: parsed.data.studentExplanation },
        evidenceBundleId: evidence.id,
        evidenceReferences: parsed.data.evidenceReferences as EvidenceLabel[],
        source: "llm",
        explanation: parsed.data.studentExplanation,
        status: parsed.data.confidence >= ATTRIBUTION_CONFIDENCE_THRESHOLD ? "active" : "proposed",
        supersedesId: existing?.id ?? null,
        db,
      });
      const refreshed = buildInsight(db, {
        studentId: submission.student_id,
        kp,
        submission: {
          id: submission.id,
          code: submission.code,
          verdict: submission.verdict,
          passedCases: snapshot.cases.filter((item) => item.verdict === "AC").length,
          totalCases: snapshot.cases.length,
          totalMs: null,
          createdAt: Date.now(),
        },
        snapshot,
        evidenceBundleId: evidence.id,
        attributionId: attribution.id,
        points,
      });
      return { attribution, refreshed };
    })();
    return apiSuccess({ insight: refreshed, attribution: toPublicErrorAttribution(attribution), retried: true });
  } catch (error) {
    log.warn("Structured code attribution degraded:", error);
    return apiSuccess({ insight: storedInsight, attribution: toPublicErrorAttribution(existing), retried: true, degraded: true });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && typeof body.submissionId === "string") {
      return handleSubmissionDiagnosis(req, body as Record<string, unknown>);
    }
    const { exerciseDescription, studentCode, verdict, failingCases } =
      body as {
        exerciseDescription?: string;
        studentCode?: string;
        verdict?: string;
        failingCases?: FailingCase[];
      };

    if (
      !exerciseDescription ||
      !studentCode ||
      !Array.isArray(failingCases) ||
      failingCases.length === 0
    ) {
      return apiError(
        "MISSING_REQUIRED_FIELD",
        400,
        "exerciseDescription, studentCode, and failingCases are required",
      );
    }

    let languageModel;
    try {
      const resolved = await resolveModelFromRequest(
        req,
        body,
        "code-diagnose",
      );
      languageModel = resolved.model;
    } catch (error) {
      return apiError(
        "INVALID_REQUEST",
        401,
        error instanceof Error ? error.message : String(error),
      );
    }

    const evidenceQuery = `${exerciseDescription}\n${formatFailingCases(failingCases)}`;
    const evidence = createEvidenceBundle(undefined, {
      purpose: "code_diagnosis",
      query: evidenceQuery,
      sources: retrieveKnowledge(undefined, {
        query: evidenceQuery,
        topK: 5,
      }),
      executions: [
        {
          summary: `本地 Pyodide 运行：${verdict ?? "WA"}，公开失败用例 ${failingCases.length} 个`,
          payload: { verdict: verdict ?? "WA", failingCases },
        },
      ],
    });

    const prompt = buildPrompt("code-diagnose", {
      exerciseDescription,
      studentCode,
      verdict: verdict ?? "WA",
      failingCases: formatFailingCases(failingCases),
      evidenceBundle: evidenceBundleToPromptJson(evidence),
    });
    if (!prompt) {
      return apiError(
        "INTERNAL_ERROR",
        500,
        "Failed to load the code-diagnose prompt template",
      );
    }

    const { text } = await callLLM(
      {
        model: languageModel,
        system: prompt.system,
        prompt: prompt.user,
        // Generous for the same reason as kp-author: a mandatory-thinking
        // model (e.g. Kimi K3) spends part of this budget on reasoning
        // tokens before emitting the actual JSON answer, so 512 was too
        // tight and produced an empty response.
        maxOutputTokens: 4000,
      },
      "code-diagnose",
      undefined,
      { mode: "disabled", enabled: false },
    );

    let diagnosis: unknown;
    try {
      diagnosis = parseDiagnosisJson(text);
    } catch (error) {
      log.warn("Failed to parse diagnosis JSON from LLM output", error);
      return apiError(
        "PARSE_FAILED",
        502,
        "Model returned a non-JSON diagnosis",
      );
    }

    if (
      !diagnosis ||
      typeof diagnosis !== "object" ||
      typeof (diagnosis as Record<string, unknown>).likelyCause !== "string" ||
      typeof (diagnosis as Record<string, unknown>).hint !== "string" ||
      typeof (diagnosis as Record<string, unknown>).knowledgePoint !== "string"
    ) {
      return apiError(
        "PARSE_FAILED",
        502,
        "Model returned an incomplete diagnosis",
      );
    }

    const cleaned = sanitizeInvalidEvidenceCitations(evidence, diagnosis);

    return apiSuccess({
      diagnosis: cleaned.value as Record<string, unknown>,
      evidence,
      evidenceWarning: cleaned.warning,
    });
  } catch (error) {
    log.error("Code diagnosis failed:", error);
    return llmApiError(error);
  }
}
