import type { LanguageModel } from "ai";
import { createLogger } from "@/lib/logger";
import { callLLM } from "@/lib/ai/llm";
import { extractJson } from "@/lib/ai/extract-json";
import { zodRetryValidate } from "@/lib/ai/schema-retry";
import { buildPrompt } from "@/lib/prompts";
import { knowledgePointSchema, KP_ID_PATTERN } from "@/lib/kp/schema";
import type { ExplanationBlock, TeacherNotes } from "@/lib/kp/types";
import { knowledgePointExists } from "@/lib/kp/store";
import { listPublishedKnowledgeConcepts } from "@/lib/knowledge/store";
import { removeUnknownTaxonomyCandidates } from "@/lib/knowledge/sanitize";
import { generateLectureDecks } from "@/lib/lecture/generation/pipeline";
import {
  attachGenerationTaskEvidence,
  completeGenerationTask,
  failGenerationTask,
  isCancelled,
  markRunning,
  savePartialResult,
} from "./tasks-store";
import {
  clearTaskAbortController,
  registerTaskAbortController,
} from "./task-abort";
import { createRetrievedEvidenceBundle } from "@/lib/knowledge-base/store";
import { evidenceBundleToPromptJson } from "@/lib/knowledge-base/evidence";

const log = createLogger("KpGenerateTask");

function flattenExplanation(blocks: ExplanationBlock[]): string {
  return blocks
    .map((b) => {
      if (b.kind === "prose") return b.markdown;
      if (b.kind === "example") return `【示例：${b.title}】\n${b.markdown}`;
      const label =
        b.tone === "warning"
          ? "易错提醒"
          : b.tone === "misconception"
            ? "常见误区"
            : "提示";
      return `【${label}】${b.markdown}`;
    })
    .join("\n\n");
}

function flattenMisconceptions(
  misconceptions: TeacherNotes["misconceptions"],
): string {
  return misconceptions
    .map(
      (m, i) =>
        `${i + 1}. 误区：${m.statement}\n   为什么错：${m.whyWrong}\n   如何纠正：${m.correction}`,
    )
    .join("\n");
}

function flattenSuggestions(suggestions: string[]): string {
  return suggestions.map((s, i) => `${i + 1}. ${s}`).join("\n");
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The prompt asks the model for a kebab-case English slug translated from
 * the topic — that translation is something an LLM does well and a plain
 * regex cannot do at all for a non-ASCII (e.g. Chinese) topic. Prefer the
 * model's own id when it's valid; slugify(topic) only works for already-
 * ASCII topics and is a fallback, not the primary path.
 */
function resolveId(topic: string, modelProposedId: unknown): string {
  if (
    typeof modelProposedId === "string" &&
    KP_ID_PATTERN.test(modelProposedId)
  ) {
    return modelProposedId;
  }
  const fromTopic = slugify(topic);
  if (KP_ID_PATTERN.test(fromTopic)) return fromTopic;
  return `kp-${Date.now()}`;
}

/**
 * The model or slugify(topic) can each legitimately produce the same id
 * twice — the teacher regenerating the same topic, or two different topics
 * translating to the same slug. /api/kp/publish does a real INSERT for new
 * content (createKnowledgePoint), so an unresolved collision would surface
 * as a 409 the teacher can't fix mid-edit; disambiguating here, before a
 * single LLM token is spent on the rest of the pipeline, is cheaper and
 * gives the teacher a chance to notice and rename before publishing.
 */
async function resolveFreeId(
  baseId: string,
): Promise<{ id: string; renamed: boolean }> {
  if (!(await knowledgePointExists(baseId)))
    return { id: baseId, renamed: false };
  for (let n = 2; n <= 20; n++) {
    const candidate = `${baseId}-${n}`;
    if (
      KP_ID_PATTERN.test(candidate) &&
      !(await knowledgePointExists(candidate))
    ) {
      return { id: candidate, renamed: true };
    }
  }
  return { id: `${baseId}-${Date.now()}`, renamed: true };
}

export interface RunGenerationTaskInput {
  taskId: string;
  model: LanguageModel;
  topic: string;
  module?: string;
  difficultyHint?: string;
}

/**
 * The actual generate pipeline, extracted out of app/api/kp/generate/route.ts
 * (P3): runs detached from the request that created the task (this is a
 * single persistent Node process, not serverless, so an un-awaited promise
 * keeps running after the response is sent), writing progress to the task
 * row instead of returning it in one response.
 *
 * `isCancelled` is checked at every stage boundary — that DB read is the
 * authoritative "should this stop" answer, not whether a step happened to
 * throw. The AbortController is only a latency optimization: it makes a
 * cancel during a slow in-flight call return in seconds instead of waiting
 * for the call to finish on its own before the next checkpoint.
 */
export async function runGenerationTask(
  input: RunGenerationTaskInput,
): Promise<void> {
  const { taskId, model, topic, module, difficultyHint } = input;
  const controller = new AbortController();
  registerTaskAbortController(taskId, controller);

  try {
    markRunning(taskId, "kp-author");

    const taxonomyCatalog = listPublishedKnowledgeConcepts().map((concept) => ({
      id: concept.id,
      title: concept.title,
      moduleId: concept.moduleId,
      aliases: concept.aliases,
    }));
    const evidenceBundle = createRetrievedEvidenceBundle(undefined, {
      purpose: "kp_generation",
      query: [topic, module, difficultyHint].filter(Boolean).join(" "),
      moduleIds: module ? [] : undefined,
    });
    attachGenerationTaskEvidence(taskId, evidenceBundle.id);
    const prompt = buildPrompt("kp-author", {
      topic,
      module,
      difficultyHint,
      taxonomyCatalog,
      evidenceBundle: evidenceBundleToPromptJson(evidenceBundle),
    });
    if (!prompt) {
      failGenerationTask(
        taskId,
        "Failed to load the kp-author prompt template",
      );
      return;
    }

    const { text } = await callLLM(
      {
        model,
        system: prompt.system,
        prompt: prompt.user,
        // A full knowledge point (explanation + diagram + concept check +
        // exercise + teacher notes) is a lot of structured output. Generous
        // on purpose: for mandatory-thinking models (e.g. Kimi K3, which
        // cannot disable thinking) reasoning tokens count against this same
        // budget, and a too-small limit truncates before any JSON is ever
        // emitted, producing an empty response.
        maxOutputTokens: 16000,
        abortSignal: controller.signal,
      },
      "kp-author",
      {
        retries: 1,
        // Mirrors the schemaVersion/status/id forcing done below on the real
        // parse — studentLecture/teacherLecture aren't part of kp-author's
        // own output (they default to empty decks in the schema; a later
        // pipeline stage fills them in) and a malformed id isn't worth a
        // retry, since resolveId() already falls back to slugify(topic) or a
        // timestamp for that downstream of this check.
        validate: zodRetryValidate(knowledgePointSchema, {
          patch: (parsed) => ({
            ...(parsed as Record<string, unknown>),
            schemaVersion: 1,
            status: "draft",
            id: "retry-placeholder",
          }),
        }),
      },
      // Best-effort disable — honored by toggleable models; on
      // non-toggleable ones (Kimi K3) the provider still applies it as a
      // budget hint rather than a true off-switch, which is why the output
      // budget above is generous rather than relying on this alone.
      { mode: "disabled", enabled: false },
    );

    if (isCancelled(taskId)) return;

    let parsed: unknown;
    try {
      parsed = extractJson(text);
    } catch (error) {
      log.warn("Failed to parse kp-author JSON output", error);
      failGenerationTask(
        taskId,
        `Model did not return valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }

    const parsedObj = parsed as Record<string, unknown>;
    const baseId = resolveId(topic, parsedObj.id);
    const { id, renamed } = await resolveFreeId(baseId);
    const candidate = {
      ...parsedObj,
      schemaVersion: 1,
      status: "draft",
      id,
    };

    const candidateResult = knowledgePointSchema.safeParse(candidate);
    if (!candidateResult.success) {
      log.warn(
        "Generated knowledge point failed schema validation",
        candidateResult.error.message,
      );
      failGenerationTask(
        taskId,
        `Generated content did not match the knowledge-point schema: ${candidateResult.error.message}`,
      );
      return;
    }
    const publishedConceptIds = new Set(
      listPublishedKnowledgeConcepts().map((concept) => concept.id),
    );
    const cleanedCandidate = removeUnknownTaxonomyCandidates(
      candidateResult.data,
      publishedConceptIds,
    );

    const result = knowledgePointSchema.safeParse(cleanedCandidate);
    if (!result.success) {
      log.warn(
        "Cleaned knowledge point failed schema validation",
        result.error.message,
      );
      failGenerationTask(
        taskId,
        `Generated content did not match the knowledge-point schema: ${result.error.message}`,
      );
      return;
    }

    if (isCancelled(taskId)) return;
    // Staged persistence: the explanation/conceptCheck/exercise are already
    // real content at this point, before the slower lecture-deck stage even
    // starts — a failure or cancel after this doesn't lose them.
    savePartialResult(taskId, result.data);
    markRunning(taskId, "lecture-decks");

    // Second pipeline stage: turn the explanation/teacherNotes kp-author just
    // produced into two independent lecture decks (real PPT scenes + 课堂动作
    // scripts). Degrades to empty decks internally on failure — never blocks
    // publishing the rest of the knowledge point.
    const { studentLecture, teacherLecture } = await generateLectureDecks({
      model,
      title: result.data.title,
      module: result.data.module,
      explanationText: flattenExplanation(result.data.explanation),
      misconceptions: flattenMisconceptions(
        result.data.teacherNotes.misconceptions,
      ),
      suggestions: flattenSuggestions(result.data.teacherNotes.suggestions),
      stageId: result.data.id,
      abortSignal: controller.signal,
    });

    if (isCancelled(taskId)) return;

    const withLecture = knowledgePointSchema.safeParse({
      ...result.data,
      studentLecture,
      teacherLecture,
    });

    if (!withLecture.success) {
      // Assembly bug, not a model problem (the LLM output already passed its
      // own schema inside generateLectureDecks) — ship the knowledge point
      // without decks rather than failing generation outright.
      log.error(
        "Assembled lecture decks failed schema validation, shipping without them",
        withLecture.error.message,
      );
      completeGenerationTask(taskId, {
        knowledgePoint: result.data,
        idRenamed: renamed,
        baseId,
      });
      return;
    }

    completeGenerationTask(taskId, {
      knowledgePoint: withLecture.data,
      idRenamed: renamed,
      baseId,
    });
  } catch (error) {
    // A deliberate cancel aborts the in-flight call, which throws here too —
    // requestCancel() already set the row to 'cancelled', so don't overwrite
    // that with 'failed'.
    if (!isCancelled(taskId)) {
      log.error("Knowledge point generation task failed:", error);
      failGenerationTask(
        taskId,
        error instanceof Error ? error.message : String(error),
      );
    }
  } finally {
    clearTaskAbortController(taskId);
  }
}
